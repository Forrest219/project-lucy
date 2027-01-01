import { createHash } from "node:crypto";
import Database from "better-sqlite3";
import { withAuditWriter } from "../audit/write-admission.js";
import { createReadStream, mkdirSync, readFileSync } from "node:fs";
import { unlink } from "node:fs/promises";
import { Readable } from "node:stream";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import {
  CONFIG_AUDIT_CSV_HEADERS,
  actorLabel,
  assetKindLabel,
  changeTypeLabel,
  formatConfigAuditExportFilenameStamp,
  formatConfigAuditTs,
  sourceLabel,
  targetLabel
} from "../../src/lib/configAuditLabels.js";
import { resolveProjectRoot } from "../project.js";
import { readAuditWriteHealth, recordProjectionStatus } from "../proxy/audit-write-health.js";
import { getSecurityStore } from "../security/instance.js";
import { projectionStatus, runProjection, triggerAuditProjection, type ProjectionStatus } from "../security/projector.js";
import { inferredRebuildStatus } from "./inferred-turn-maintainer.js";
import { iterateInquiryPackCallRowsBatches } from "./audit-inquiry-pack-rows.js";
import { ensureAuditTraceIndexes } from "./audit-index-maintenance.js";
import {
  handleTraceCallsList,
  handleTraceFacets,
  handleTraceTurnDetail,
  handleTraceTurnsList,
  prepareTraceExportReadScope,
  traceSchemaMode,
  traceSchemaUnsupportedResult,
  traceSubjectHashOf,
  verifyTraceExportScopeState,
  type TraceExportReadScope
} from "./audit-inquiry-trace-read.js";
import {
  buildTraceCallsExportQuery,
  runTraceTurnsQueryCore,
  traceWindowMaxRows,
  type CanonicalFilters,
  type ReadonlySecurityReader
} from "./audit-inquiry-trace-query-core.js";
import {
  MONITOR_SNAPSHOT_PAGE_LOAD_CHUNK_SIZE,
  MonitorSnapshotExpiredError,
  isMonitorSnapshotExpiredError,
  scanMonitorSnapshotPageYielding,
  type MonitorSnapshotSelection
} from "../ops/monitor-snapshot-core.js";
import {
  applyToolEchoHeaders,
  applyToolEchoHeadersFromBinding,
  decodeBoundExportCursor,
  encodeBoundExportCursor,
  exportFilterHash,
  isBoundExportCursor,
  toolEchoBinding,
  toolEchoBindingFromFilters,
  verifyBoundExportCursor,
  type BoundExportCursorPayload,
  type ToolEchoBinding
} from "./audit-export-binding.js";
import {
  shouldIncludeAuthFailures,
  type AuthFailureWhereFilter
} from "./audit-auth-failure-filter.js";
export { shouldIncludeAuthFailures } from "./audit-auth-failure-filter.js";
import { mapSlicesYielding, yieldToEventLoop } from "./yield-slices.js";
import { formatAuditLocalTimestamp as formatAuditLocalTimestampIn } from "./audit-local-timestamp.js";
import { ActorUnresolvedError, trustedActorFromRequest } from "../security/request-actor.js";
import { hashSessionJti } from "../security/store.js";
import { submitHeavyWork, withHeavyWorkPermit, WorkloadCapacityBusyError } from "../runtime/heavy-work-capacity.js";
import { tryReserveBackgroundHelper } from "./reconciliation-memory-budget.js";
import { runAuditSummaryInWorker, AuditSummaryTimeoutError, type AuditSummaryWorkerResult } from "./audit-summary-worker-client.js";
import { spawnGovernanceAuditWorker } from "./governance-audit-worker-client.js";
import { runAuditSourcesCore, type AuditSourcesCoreResult } from "./audit-sources-core.js";
import {
  AuditSourcesOverloadedError,
  AuditSourcesTimeoutError,
  spawnAuditSourcesWorker
} from "./audit-sources-worker-client.js";
import { redactAuditDiff, redactAuditDiffAsync, redactAuditSummary, redactAuditText } from "../security/redaction.js";
import { getAuditSqliteStatus, rebuildInferredTurns, purgeExpiredConversationTurns, scrubAccessLogArgsSummaries, ensureInquiryCaptureSchema, INFERRED_TURN_REBUILD_LOOKBACK_HOURS, sessionVisitSummary, SESSION_VISIT_SUMMARY_PREFIX, ACCESS_LOG_COLUMNS as AUDIT_ACCESS_LOG_COLUMNS } from "../proxy/audit.js";
import { ensureModelUsageFactsSchema } from "../proxy/model-usage-facts.js";
import { redactGeneratedSqlForAudit, redactRowPolicyAuditSummary } from "../proxy/audit-privacy.js";
import { hydrateTimeoutDiagnostics } from "../proxy/timeout-diagnostics.js";
import {
  inquiryKindLabelZh,
  inquiryKindMatches,
  inquiryKindOfTurn,
  parseInquiryKindFilter,
  type InquiryKind
} from "./audit-inquiry-kind.js";
import { buildCallStoryLine } from "../../src/lib/audit-call-storyline.js";
import {
  ensureBackfillBeforeAllocate,
  ensureInquirySerialSchema,
  ensureMembershipGeneration,
  lookupInquiryNo,
  readMembershipGeneration,
  resolveTurnCorrelationKey
} from "./audit-inquiry-serial.js";
import { presentStoredClient, type ResolvedClientIdentity } from "../proxy/request-client-meta.js";
import {
  createStreamingStoredZip,
  newAuditExportTempZipPath,
  sha256Hex,
  ZipSizeLimitExceededError
} from "../proxy/zip-store.js";
import { MCP_PLAYGROUND_PLATFORM } from "./mcp-playground.js";
import { resolveLucyVersion } from "../lucy-version.js";
import {
  checkAgentAuditRateLimit,
  extractIpForRateLimit
} from "./agent-audit-rate-limit.js";
import {
  ensureTraceEvidenceSchema,
  listTraceEvents,
  prepareTraceDatabase,
  type ListTraceEventsFilter,
  type LucySpanStatus,
  type LucySpanType,
  type TraceEventRow,
  type EvidenceEventRow
} from "../trace/evidence.js";
import { readQueryArtifact } from "../audit/query-artifact-store.js";
import { accessGrade, accessGradeSql, protocolConditionSql, type AccessGrade } from "../proxy/usage-classification.js";
import {
  MCP_TOOL_MAPPING_VERSION,
  SUPPORTED_TOOL_SEARCH_MODES,
  projectAuditToolDisplay
} from "../mcp/tool-name-projection.js";
import {
  buildMcpChannelSql,
  buildToolFilterSql,
  buildToolQueryMeta,
  detectAccessLogToolColumns,
  parseToolModeQuery,
  type ParsedToolModeQuery
} from "./audit-tool-filter-sql.js";
import {
  appendClientObservations,
  resolveAdapterFromToken,
  validateAgentAuditBody,
  bodySizeError as agentAuditBodySizeError,
  isEventCountError as agentAuditIsEventCountError
} from "./agent-audit-events.js";
import {
  buildExportPackV2ToFile,
  performExportV2,
  DEFAULT_CATCH_UP_DEADLINE_MS
} from "./audit-export-v2.js";
import {
  CLASSIFICATION_VERSION_V2P5,
  DIGEST_VERSION_V2P5
} from "../proxy/audit-classification.js";
import {
  countPrimaryStatuses,
  countPrimaryStatusesFromAggregates,
  readAssociationStatus,
  readAuthorizationStatus,
  readDeliveryStatus,
  readExecutionStatus,
  readNullReason,
  readPrimaryStatus
} from "../proxy/audit-reconcile.js";
import {
  emptyPrimaryStatusCounts,
  type PrimaryStatus
} from "../proxy/audit-derivation.js";
import { notePublicEntryHeavyWork } from "../public-entry-surface.js";

// Per-user lazy-rebuild debounce: GET /turns can be polled frequently (UI refresh, multiple
// users in one window); skip re-running the full delete+reinsert rebuild if we just did it.
const lastRebuildAt = new Map<string, number>();
const REBUILD_DEBOUNCE_MS = Number(process.env.LUCY_TURN_INFER_REBUILD_DEBOUNCE_MS ?? 30_000);

async function rebuildInferredTurnsDebounced(userId: string): Promise<void> {
  // Spec 172: one fixed horizon. A shorter page window must not rebuild and renumber IDs.
  const key = userId;
  const now = Date.now();
  const last = lastRebuildAt.get(key);
  if (last !== undefined && now - last < REBUILD_DEBOUNCE_MS) return;
  lastRebuildAt.set(key, now);
  await rebuildInferredTurns(userId, { lookbackHours: INFERRED_TURN_REBUILD_LOOKBACK_HOURS });
}

let db: Database.Database | null = null;
// E-10 (B26): `ACCESS_LOG_COLUMNS` 曾有两份重复常量（此处 + `proxy/audit.ts`），
// 新增列须两处同步否则导出元数据与写入漂移。现在只有**单一导出常量**。
const ACCESS_LOG_COLUMNS = AUDIT_ACCESS_LOG_COLUMNS;
const PERMISSION_SNAPSHOT_COLUMNS = [
  ["capability_digest", "TEXT"],
  ["tool_classification_version", "TEXT"]
] as const;
/**
 * Spec 189 §4.2 — one shared protocol condition for every audit read path.
 * The previous local `tool NOT IN (...)` list could not express the
 * `server/*` prefix rule, so the audit default view and the audit summary
 * disagreed with the TypeScript classifier.
 */
const PROTOCOL_CONDITION = protocolConditionSql().sql;
/** The same condition, qualified for the `access_log al` alias. */
const PROTOCOL_CONDITION_AL = protocolConditionSql("al").sql;

/**
 * REQ-0314 PR2 ASPG-10: indexed linked-handshake lookups (chunked by turn id).
 * Keeping these as two plain indexed queries — no `IFNULL`, no `OR` — lets
 * SQLite use `idx_al_lucy_turn_id` and the `inferred_turn_access_logs` PK
 * instead of a full `SCAN access_log`.
 */
export const LINKED_HANDSHAKE_TURN_QUERY_SQL =
  `SELECT * FROM access_log WHERE lucy_turn_id IN (SELECT value FROM json_each(?)) AND ${PROTOCOL_CONDITION}`;
export const LINKED_HANDSHAKE_INFERRED_QUERY_SQL =
  `SELECT al.* FROM inferred_turn_access_logs ital JOIN access_log al ON al.id = ital.access_log_id WHERE ital.inferred_turn_id IN (SELECT value FROM json_each(?)) AND ${PROTOCOL_CONDITION_AL}`;

type AccessLogFilterQuery = {
  user?: string;
  tokenHashPrefix?: string;
  tool?: string;
  /** REQ-0378 F05 — capability | request | record; omitted = legacy exact record. */
  toolMode?: string;
  /** REQ-0378 R2-04 — explicit tool modes conflict with includeAuthFailures=1. */
  includeAuthFailures?: string;
  /** REQ-0378 S5 — optional channel narrowing (`mcp` | `all`). */
  channel?: string;
  outcome?: string;
  /** B27：汇总主状态八桶筛选（`succeeded` / `failed` / `denied` / `budget_stopped` / `cancelled` / `timeout` / `indeterminate` / `unknown`）。 */
  primaryStatus?: string;
  since?: string;
  until?: string;
  tableSearch?: string;
  sessionId?: string;
  turnId?: string;
  /** Spec 106: fuzzy match on access_log.id (CAST AS TEXT). */
  eventId?: string;
  /** Spec 106: shared key box — matches event id OR lucy_turn_id. Pure digits are an inquiry serial, not an event id. */
  key?: string;
  platform?: string;
  callSource?: string;
  includeProtocol?: string;
  /** Spec 20261102: exclusive access grade. Default and illegal values are exclude_connect. */
  accessGrade?: string;
  clientIp?: string;
  deviceName?: string;
};

const ACCESS_GRADE_FILTERS = new Set([
  "all",
  "exclude_connect",
  "connect",
  "browse",
  "prepare",
  "ask",
  "query",
  "control",
  "unclassified"
]);

/** Missing or illegal values follow the management default: hide connect-grade rows. */
export function parseAccessGradeFilter(raw: string | null | undefined): string {
  const value = raw?.trim() ?? "";
  if (ACCESS_GRADE_FILTERS.has(value)) return value;
  return "exclude_connect";
}

function accessGradeLabelZh(grade: AccessGrade): string {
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
    default:
      return "未分级";
  }
}

/** A pure serial that does not resolve must not be sent through as a numeric fragment. */
const MISSING_INQUIRY_SERIAL = "\u0000missing-inquiry-serial";

function correlationKeyForAdminTurn(database: Database.Database, raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (!/^\d+$/.test(value)) return value;
  return resolveTurnCorrelationKey(database, value);
}

/**
 * Call-list identity filters. A pure number is an inquiry serial: resolve it to
 * the correlation key and do not OR it with access_log.id. `eventId` stays a
 * separate exact event lookup.
 */
function resolveCallIdentityQuery(database: Database.Database, q: AccessLogFilterQuery): AccessLogFilterQuery {
  const next: AccessLogFilterQuery = { ...q };
  if (next.turnId && /^\d+$/.test(next.turnId.trim())) {
    next.turnId = correlationKeyForAdminTurn(database, next.turnId) ?? MISSING_INQUIRY_SERIAL;
  }
  if (next.key) {
    const raw = next.key.trim();
    if (/^\d+$/.test(raw) || raw.startsWith("lucy_") || raw.startsWith("inf_")) {
      next.turnId = /^\d+$/.test(raw)
        ? (correlationKeyForAdminTurn(database, raw) ?? MISSING_INQUIRY_SERIAL)
        : raw;
      next.key = undefined;
    }
  }
  return next;
}

function auditExportMaxRows(): number {
  const configured = Number(process.env.LUCY_AUDIT_EXPORT_MAX_ROWS ?? 10_000);
  return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : 10_000;
}

function auditExportMaxBytes(): number {
  const configured = Number(process.env.LUCY_AUDIT_EXPORT_MAX_BYTES ?? 64 * 1024 * 1024);
  return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : 64 * 1024 * 1024;
}

/**
 * Spec 162 §8 / SC-18 — cursor paging for the call export.
 *
 * A row past the page size is never silently dropped: the page carries a
 * `nextCursor` that resumes strictly after the last row of this page, so the
 * second page can reach row 10,001. The cursor encodes the (ts, id) key of
 * the final row; ordering stays `ts DESC, id DESC`.
 */
export type AuditExportCursor = { ts: string; id: number };

const CURSOR_SEPARATOR = "::";

export function encodeAuditExportCursor(cursor: AuditExportCursor): string {
  return Buffer.from(`${cursor.ts}${CURSOR_SEPARATOR}${cursor.id}`, "utf8").toString("base64url");
}

export function decodeAuditExportCursor(raw: string | undefined): AuditExportCursor | null {
  if (!raw || !raw.trim()) return null;
  try {
    const decoded = Buffer.from(raw, "base64url").toString("utf8");
    // The separator is two characters; the id starts after both.
    const separator = decoded.lastIndexOf(CURSOR_SEPARATOR);
    if (separator <= 0) return null;
    const ts = decoded.slice(0, separator);
    const id = Number(decoded.slice(separator + CURSOR_SEPARATOR.length));
    if (!ts || !Number.isInteger(id)) return null;
    return { ts, id };
  } catch {
    return null;
  }
}

/**
 * Applies a resume cursor to an existing WHERE clause. Ordering is
 * `ts DESC, id DESC`, so "strictly after" is `(ts < ?) OR (ts = ? AND id < ?)`.
 */
export function applyAuditExportCursor(
  conditions: string[],
  params: Record<string, string | number | null>,
  cursor: AuditExportCursor | null,
): { conditions: string[]; params: Record<string, string | number | null> } {
  if (!cursor) return { conditions, params };
  const next: Record<string, string | number | null> = { ...params, cursorTs: cursor.ts, cursorId: cursor.id };
  return {
    conditions: [...conditions, "(ts < @cursorTs OR (ts = @cursorTs AND id < @cursorId))"],
    params: next
  };
}

function chunksOf<T>(items: T[], size = 400): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) chunks.push(items.slice(index, index + size));
  return chunks;
}

function toolFilterErrorResponse(
  reply: { code: (status: number) => unknown; header: (name: string, value: string) => unknown },
  reason: string
) {
  reply.code(400);
  reply.header("Cache-Control", "private, no-store");
  return {
    ok: false,
    error: {
      code: "AUDIT_QUERY_INVALID",
      message: "工具筛选参数无效，请检查 tool、toolMode 与 channel 后重试。",
      detail: { reason }
    }
  };
}

function toolFilterResponseFields(parsed: ParsedToolModeQuery): {
  toolQueryMeta: ReturnType<typeof buildToolQueryMeta>;
  supportedToolModes: string[];
  mappingVersion: string;
} {
  const active = parsed.ok && parsed.active ? parsed : null;
  return {
    toolQueryMeta: buildToolQueryMeta(
      active ? active.resolved : null,
      Boolean(active && active.explicitMode),
      parsed.ok ? parsed.channel : null
    ),
    supportedToolModes: [...SUPPORTED_TOOL_SEARCH_MODES],
    mappingVersion: MCP_TOOL_MAPPING_VERSION
  };
}

const EXPORT_ERROR_MESSAGES: Record<string, string> = {
  AUDIT_READ_TOKEN_INVALID: "读取凭证无效或与筛选不符，请刷新后重试",
  AUDIT_READ_TOKEN_SUBJECT_MISMATCH: "读取凭证与当前登录主体不符",
  AUDIT_READ_VIEW_EXPIRED: "访问日志已更新，请刷新后继续",
  AUDIT_READ_VIEW_INVALIDATED: "访问日志已更新，请刷新后继续",
  AUDIT_TRACE_QUERY_INVALID: "请求参数无效，请检查筛选条件后重试",
  AUDIT_TRACE_SCHEMA_UNSUPPORTED: "增强记录暂不可用，请使用原访问日志列表",
  AUDIT_TRACE_READ_UNAVAILABLE: "增强记录暂不可用，请使用原访问日志列表",
  MONITOR_SNAPSHOT_EXPIRED: "调用监控快照已失效，请返回调用监控重新查询"
};

function exportErrorResponse(
  reply: { code: (status: number) => unknown; header: (name: string, value: string) => unknown },
  status: number,
  code: string
): { ok: false; error: { code: string; message: string; retryable: boolean } } {
  reply.code(status);
  reply.header("Cache-Control", "private, no-store");
  return {
    ok: false,
    error: {
      code,
      message: EXPORT_ERROR_MESSAGES[code] ?? "请求未完成",
      retryable: code === "AUDIT_READ_TOKEN_INVALID" || code === "AUDIT_READ_VIEW_EXPIRED" || code === "AUDIT_READ_VIEW_INVALIDATED" || code === "MONITOR_SNAPSHOT_EXPIRED"
    }
  };
}

type ResolvedExportCursor =
  | { ok: true; kind: "none" }
  | { ok: true; kind: "legacy"; cursor: AuditExportCursor }
  | { ok: true; kind: "bound"; payload: BoundExportCursorPayload }
  | { ok: false; status: number; code: string };

function resolveExportCursor(raw: unknown): ResolvedExportCursor {
  if (raw === undefined || raw === null) return { ok: true, kind: "none" };
  const text = typeof raw === "string" ? raw : String(raw);
  if (text.length === 0) return { ok: true, kind: "none" };
  if (isBoundExportCursor(text)) {
    const payload = decodeBoundExportCursor(text);
    if (!payload) return { ok: false, status: 400, code: "AUDIT_READ_TOKEN_INVALID" };
    return { ok: true, kind: "bound", payload };
  }
  const legacy = decodeAuditExportCursor(text);
  if (!legacy) return { ok: false, status: 400, code: "AUDIT_READ_TOKEN_INVALID" };
  return { ok: true, kind: "legacy", cursor: legacy };
}

function parseExportMaxId(raw: string | undefined): { ok: true; value: number | null } | { ok: false } {
  if (raw === undefined || raw === "") return { ok: true, value: null };
  const trimmed = String(raw).trim();
  if (!/^(0|[1-9]\d*)$/.test(trimmed)) return { ok: false };
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value)) return { ok: false };
  return { ok: true, value };
}

const LEGACY_EXPORT_FILTER_KEYS = [
  "user",
  "tokenHashPrefix",
  "tool",
  "toolMode",
  "channel",
  "outcome",
  "primaryStatus",
  "tableSearch",
  "sessionId",
  "turnId",
  "eventId",
  "key",
  "platform",
  "callSource",
  "includeProtocol",
  "accessGrade",
  "clientIp",
  "deviceName"
] as const;

function legacyExportFiltersForBinding(
  q: AccessLogFilterQuery & { includeProtocol?: string },
  window: { since: string; until: string }
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    since: window.since,
    until: window.until
  };
  for (const key of LEGACY_EXPORT_FILTER_KEYS) {
    const value = (q as Record<string, unknown>)[key];
    if (value === undefined || value === null || String(value) === "") continue;
    out[key] = String(value);
  }
  return out;
}

function buildAccessLogFilter(
  q: AccessLogFilterQuery,
  options: {
    applyAccessGrade?: boolean;
    database?: Database.Database;
    parsedTool?: ParsedToolModeQuery;
  } = {}
): {
  conditions: string[];
  baseConditions: string[];
  params: Record<string, string | null>;
  includeProtocol: boolean;
} {
  const parsedTool =
    options.parsedTool ?? parseToolModeQuery(q.tool, q.toolMode, q.includeAuthFailures, q.channel);
  if (!parsedTool.ok) throw new Error(`invalid_tool_filter:${parsedTool.reason}`);
  const params: Record<string, string | null> = {
    user: q.user ?? null,
    tokenHashPrefix: q.tokenHashPrefix ?? null,
    tool: q.tool ?? null,
    outcome: q.outcome ?? null,
    // B27：筛选接受 `primaryStatus`（八桶）。历史行的 `primary_status` 为 NULL，
    // 归入 `unknown` 桶 —— 与读路径的桶映射同源。
    primaryStatus: q.primaryStatus ?? null,
    since: q.since ?? null,
    until: q.until ?? null,
    tableSearch: q.tableSearch ? `%${q.tableSearch}%` : null,
    sessionId: q.sessionId ?? null,
    turnId: q.turnId && !/^(lucy_|inf_)/.test(q.turnId) && q.turnId !== MISSING_INQUIRY_SERIAL ? `%${q.turnId}%` : null,
    turnIdExact: null,
    eventId: q.eventId && !/^\d+$/.test(q.eventId.trim()) ? `%${q.eventId.trim()}%` : null,
    eventIdExact: null,
    key: q.key ? `%${q.key}%` : null,
    platform: q.platform ?? null,
    playgroundPlatform: MCP_PLAYGROUND_PLATFORM,
    clientIp: q.clientIp ? `%${q.clientIp}%` : null,
    deviceName: q.deviceName ? `%${q.deviceName}%` : null
  };

  const baseConditions: string[] = [];
  if (params.user) baseConditions.push("user_id = @user");
  if (params.tokenHashPrefix) baseConditions.push("token_hash_prefix = @tokenHashPrefix");
  if (parsedTool.active) {
    const cols = options.database
      ? detectAccessLogToolColumns(options.database)
      : { hasMcpRequested: false, hasMcpCapability: false, hasEndpoint: false, hasChannel: false };
    const built = buildToolFilterSql({ resolved: parsedTool.resolved, cols });
    baseConditions.push(...built.conditions);
    for (const [key, value] of Object.entries(built.params)) {
      params[key] = typeof value === "string" ? value : value == null ? null : String(value);
    }
    // The legacy `@tool` placeholder is replaced by the mode-aware predicate.
    params.tool = null;
  } else {
    params.tool = null;
  }
  // REQ-0378 S5 — optional channel narrowing. MCP tool modes already embed the
  // channel predicate; record/no-tool paths add it as an outer narrowing.
  if (
    parsedTool.channelScope === "mcp"
    && (!parsedTool.active || parsedTool.mode === "record")
  ) {
    const cols = options.database
      ? detectAccessLogToolColumns(options.database)
      : { hasMcpRequested: false, hasMcpCapability: false, hasEndpoint: false, hasChannel: false };
    baseConditions.push(buildMcpChannelSql("", cols));
  }
  if (params.outcome) baseConditions.push("outcome = @outcome");
  if (params.primaryStatus) {
    baseConditions.push(
      params.primaryStatus === "unknown"
        ? "(primary_status IS NULL OR primary_status = 'unknown')"
        : "primary_status = @primaryStatus"
    );
  }
  if (params.since) baseConditions.push("ts >= @since");
  if (params.until) baseConditions.push("ts <= @until");
  if (params.tableSearch) baseConditions.push("tables LIKE @tableSearch");
  if (params.sessionId) baseConditions.push("lucy_session_id = @sessionId");
  if (params.clientIp) baseConditions.push("IFNULL(client_ip, '') LIKE @clientIp");
  if (params.deviceName) baseConditions.push("IFNULL(device_name, '') LIKE @deviceName");
  if (params.key) {
    baseConditions.push(
      `(CAST(id AS TEXT) LIKE @key OR IFNULL(lucy_turn_id, '') LIKE @key OR EXISTS (
        SELECT 1 FROM inferred_turn_access_logs ital
        WHERE ital.access_log_id = access_log.id AND ital.inferred_turn_id LIKE @key
      ))`
    );
  }
  const turnRaw = q.turnId?.trim() ?? "";
  if (turnRaw && (turnRaw.startsWith("lucy_") || turnRaw.startsWith("inf_") || turnRaw === MISSING_INQUIRY_SERIAL)) {
    params.turnIdExact = turnRaw;
    baseConditions.push(
      `(IFNULL(lucy_turn_id, '') = @turnIdExact OR EXISTS (
        SELECT 1 FROM inferred_turn_access_logs ital
        WHERE ital.access_log_id = access_log.id AND ital.inferred_turn_id = @turnIdExact
      ))`
    );
  } else if (params.turnId) {
    baseConditions.push(
      `(IFNULL(lucy_turn_id, '') LIKE @turnId OR EXISTS (
        SELECT 1 FROM inferred_turn_access_logs ital
        WHERE ital.access_log_id = access_log.id AND ital.inferred_turn_id LIKE @turnId
      ))`
    );
  }
  const eventRaw = q.eventId?.trim() ?? "";
  if (/^\d+$/.test(eventRaw)) {
    params.eventIdExact = eventRaw;
    baseConditions.push("id = @eventIdExact");
  } else if (params.eventId) {
    baseConditions.push("CAST(id AS TEXT) LIKE @eventId");
  }

  const callSource = q.callSource?.trim() ?? "";
  if (callSource === "playground") {
    params.platform = MCP_PLAYGROUND_PLATFORM;
    baseConditions.push("lucy_platform = @platform");
  } else if (callSource === "agent") {
    baseConditions.push("(lucy_platform IS NULL OR lucy_platform != @playgroundPlatform)");
    if (params.platform) baseConditions.push("lucy_platform = @platform");
  } else if (params.platform) {
    baseConditions.push("lucy_platform = @platform");
  }

  const includeProtocol =
    q.includeProtocol === "true" || q.includeProtocol === "1" || callSource === "playground";
  const turnScoped = Boolean((q.turnId && q.turnId.trim()) || (q.key && q.key.trim()));
  const conditions = [...baseConditions];
  // Spec 172: a turn-id search must return that visit's handshake. The unfiltered list stays quiet.
  if (!includeProtocol && !turnScoped) conditions.push(`NOT ${PROTOCOL_CONDITION}`);
  // Access grade runs after the protocol gate. Packs opt out so linked handshakes stay.
  if (options.applyAccessGrade !== false) {
    const grade = parseAccessGradeFilter(q.accessGrade);
    const expr = accessGradeSql().sql;
    if (grade === "exclude_connect") conditions.push(`(${expr}) <> 'connect'`);
    else if (grade !== "all") conditions.push(`(${expr}) = '${grade}'`);
  }

  return { conditions, baseConditions, params, includeProtocol };
}

const CSV_FORMULA_RE = /^[=+\-@]/;
const CONFIG_AUDIT_DIFF_MAX_BYTES = 256 * 1024;
const AUDIT_EXPORT_TIMEZONE = "Asia/Shanghai";
let auditExportSequence = 0;

export type ConfigAuditAssetKind = "governance" | "semantic" | "wiki" | "eval" | "publish" | "skill";
/**
 * `mcp_control_plane` — L25-16 控制面工具（`lucy_ops_*`）的执行主体。
 * 与 `ui_admin` 分开：控制面写入由 MCP 会话发起，审计归因需要区分「人操作 UI」
 * 与「Agent 调用控制面工具」。
 */
export type ConfigAuditActorType =
  | "ui_admin"
  | "batch_job"
  | "system"
  | "anonymous"
  | "mcp_control_plane";
export type ConfigAuditWriteStatus = "pending" | "committed" | "failed" | "rolled_back";

// ─── Audit time-window helpers ────────────────────────────────────────────────

const AUDIT_MAX_WINDOW_DAYS = 31;
const AUDIT_DEFAULT_WINDOW_HOURS = 24;

/** All valid values for the `writeStatus` query param on config-audit routes. */
export const CONFIG_AUDIT_WRITE_STATUS_VALUES = ["committed", "failed", "pending", "rolled_back", "all"] as const;
export type ConfigAuditWriteStatusFilter = (typeof CONFIG_AUDIT_WRITE_STATUS_VALUES)[number];

export type AuditEffectiveWindow = {
  since: string;
  until: string;
  /** true when `since` was missing and the server narrowed the window to the default length. */
  defaulted: boolean;
};

/** Resolve the effective [since, until] window; a missing `until` is an open end (now), a missing `since` is narrowed to the default length before `until`. */
export function resolveAuditWindow(
  rawSince?: string | null,
  rawUntil?: string | null
): AuditEffectiveWindow | { invalid: true; param: "since" | "until"; value: string } {
  let resolvedUntil = new Date();
  if (rawUntil) {
    const d = new Date(rawUntil);
    if (Number.isNaN(d.getTime())) return { invalid: true, param: "until", value: rawUntil };
    resolvedUntil = d;
  }

  let resolvedSince: Date;
  let defaulted = false;
  if (rawSince) {
    const d = new Date(rawSince);
    if (Number.isNaN(d.getTime())) return { invalid: true, param: "since", value: rawSince };
    resolvedSince = d;
  } else {
    defaulted = true;
    resolvedSince = new Date(resolvedUntil.getTime() - AUDIT_DEFAULT_WINDOW_HOURS * 3_600_000);
  }

  return {
    since: resolvedSince.toISOString(),
    until: resolvedUntil.toISOString(),
    defaulted
  };
}

function windowSpanDays(since: string, until: string): number {
  return (new Date(until).getTime() - new Date(since).getTime()) / 86_400_000;
}

// ─── Audit summary in-memory TTL cache ───────────────────────────────────────

type AuditSummaryCache = {
  data: AuditSummaryWorkerResult;
  expiresAt: number;
};

/** (since|until|filterHash) → cached summary. Module-level singleton. */
const auditSummaryCache = new Map<string, AuditSummaryCache>();

function getSummaryTtlMs(): number {
  const env = process.env.LUCY_AUDIT_SUMMARY_CACHE_TTL_MS;
  return env ? (parseInt(env, 10) || 30_000) : 30_000;
}

function getSummaryTimeoutMs(): number {
  const raw = Number(process.env.LUCY_AUDIT_SUMMARY_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : 5000;
}

function makeSummaryCacheKey(since: string, until: string, filterHash: string): string {
  return `${since}|${until}|${filterHash}`;
}

function getSummaryFromCache(key: string): AuditSummaryWorkerResult | null {
  const slot = auditSummaryCache.get(key);
  if (!slot) return null;
  if (Date.now() > slot.expiresAt) {
    auditSummaryCache.delete(key);
    return null;
  }
  return slot.data;
}

function setSummaryInCache(key: string, data: AuditSummaryWorkerResult): void {
  // Evict oldest entries to cap memory usage.
  while (auditSummaryCache.size >= 64) {
    const oldest = auditSummaryCache.keys().next().value;
    if (oldest !== undefined) auditSummaryCache.delete(oldest);
  }
  auditSummaryCache.set(key, { data, expiresAt: Date.now() + getSummaryTtlMs() });
}

// ─── REQ-0314 T7: /api/admin/audit/sources window + TTL cache ────────────────

const AUDIT_SOURCES_DEFAULT_WINDOW_HOURS = 720;

export type AuditSourcesWindowParseResult =
  | { ok: true; window: AuditEffectiveWindow }
  | {
      ok: false;
      code: string;
      message: string;
      detail: Record<string, unknown>;
    };

/**
 * Resolve the bounded window for `/api/admin/audit/sources`:
 * default 30 days (720h), hard max 31 days (AUDIT_MAX_WINDOW_DAYS).
 */
export function resolveAuditSourcesWindow(raw: {
  since?: string | null;
  until?: string | null;
  hours?: string | null;
}): AuditSourcesWindowParseResult {
  const untilRaw = typeof raw.until === "string" ? raw.until.trim() : "";
  const sinceRaw = typeof raw.since === "string" ? raw.since.trim() : "";
  const hoursRaw = typeof raw.hours === "string" ? raw.hours.trim() : "";

  let resolvedUntil = new Date();
  if (untilRaw) {
    const d = new Date(untilRaw);
    if (Number.isNaN(d.getTime())) {
      return {
        ok: false,
        code: "AUDIT_INVALID_TIMESTAMP",
        message: "until 参数不是合法的 ISO 8601 时间戳。",
        detail: { param: "until", value: untilRaw }
      };
    }
    resolvedUntil = d;
  }

  let resolvedSince: Date;
  let defaulted = false;
  if (sinceRaw) {
    const d = new Date(sinceRaw);
    if (Number.isNaN(d.getTime())) {
      return {
        ok: false,
        code: "AUDIT_INVALID_TIMESTAMP",
        message: "since 参数不是合法的 ISO 8601 时间戳。",
        detail: { param: "since", value: sinceRaw }
      };
    }
    resolvedSince = d;
  } else if (hoursRaw) {
    const hours = Number(hoursRaw);
    if (!Number.isFinite(hours) || hours <= 0) {
      return {
        ok: false,
        code: "AUDIT_INVALID_TIME_RANGE",
        message: "hours 参数必须是正数。",
        detail: { param: "hours", value: hoursRaw }
      };
    }
    resolvedSince = new Date(resolvedUntil.getTime() - hours * 3_600_000);
  } else {
    defaulted = true;
    resolvedSince = new Date(
      resolvedUntil.getTime() - AUDIT_SOURCES_DEFAULT_WINDOW_HOURS * 3_600_000
    );
  }

  const since = resolvedSince.toISOString();
  const until = resolvedUntil.toISOString();
  const spanDays = windowSpanDays(since, until);
  if (spanDays < 0) {
    return {
      ok: false,
      code: "AUDIT_INVALID_TIME_RANGE",
      message: "since 不能晚于 until，请检查时间范围。",
      detail: {}
    };
  }
  if (spanDays > AUDIT_MAX_WINDOW_DAYS) {
    const requestedDays = Math.ceil(spanDays * 10) / 10;
    return {
      ok: false,
      code: "AUDIT_TIME_RANGE_EXCEEDED",
      message: "单次审计查询时间窗不能超过 31 天，请缩小时间范围后重试。",
      detail: { maxDays: AUDIT_MAX_WINDOW_DAYS, requestedDays }
    };
  }
  return { ok: true, window: { since, until, defaulted } };
}

type AuditSourcesCacheEntry = {
  data: AuditSourcesCoreResult;
  expiresAt: number;
};

const auditSourcesCache = new Map<string, AuditSourcesCacheEntry>();

function getAuditSourcesTtlMs(): number {
  const env = process.env.LUCY_AUDIT_SOURCES_CACHE_TTL_MS;
  const parsed = env ? parseInt(env, 10) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 30_000;
}

function getAuditSourcesFromCache(key: string): AuditSourcesCoreResult | null {
  const slot = auditSourcesCache.get(key);
  if (!slot) return null;
  if (Date.now() > slot.expiresAt) {
    auditSourcesCache.delete(key);
    return null;
  }
  return slot.data;
}

function setAuditSourcesInCache(key: string, data: AuditSourcesCoreResult): void {
  while (auditSourcesCache.size >= 64) {
    const oldest = auditSourcesCache.keys().next().value;
    if (oldest !== undefined) auditSourcesCache.delete(oldest);
  }
  auditSourcesCache.set(key, { data, expiresAt: Date.now() + getAuditSourcesTtlMs() });
}

/** Test-only cache reset for `/api/admin/audit/sources`. */
export function resetAuditSourcesCacheForTests(): void {
  auditSourcesCache.clear();
}

let auditSourcesPrewarmPromise: Promise<void> | null = null;

/**
 * REQ-0314 PR2 ASPG-09: warm the `audit-sources` read-only worker and the
 * default 30-day cache after `listen()` so the first admin request does not pay
 * the cold Worker spawn (~3.5 s). Fire-and-forget; failures are swallowed and
 * never block startup or `/api/readyz`.
 */
export function prewarmAuditSourcesDefaultCache(): Promise<void> {
  if (auditSourcesPrewarmPromise) return auditSourcesPrewarmPromise;
  const startedAt = Date.now();
  auditSourcesPrewarmPromise = (async () => {
    try {
      const database = await getAuditDb();
      const dbPath =
        (database as unknown as { name?: string }).name ?? process.env.LUCY_AUDIT_DB ?? "";
      const isMemoryDb =
        !dbPath ||
        dbPath === ":memory:" ||
        Boolean((database as unknown as { memory?: unknown }).memory);
      if (isMemoryDb) return;
      const parsed = resolveAuditSourcesWindow({});
      if (!parsed.ok) return;
      const defaultDays = AUDIT_SOURCES_DEFAULT_WINDOW_HOURS / 24;
      const cacheKey = `${dbPath}|default|${defaultDays}d`;
      if (getAuditSourcesFromCache(cacheKey)) return;
      const handle = spawnAuditSourcesWorker({
        dbPath,
        input: { since: parsed.window.since, until: parsed.window.until }
      });
      const result = await handle.result;
      setAuditSourcesInCache(cacheKey, result);
      console.info(`[audit-sources] startup prewarm ready in ${Date.now() - startedAt}ms`);
    } catch {
      /* prewarm is best-effort */
    }
  })().finally(() => {
    auditSourcesPrewarmPromise = null;
  });
  return auditSourcesPrewarmPromise;
}

// ─── Config-audit helpers (exported for incident bundle integration) ──────────

/** Validate and normalise the writeStatus param. Returns null on invalid input. */
export function parseConfigAuditWriteStatus(
  raw: string | undefined
): ConfigAuditWriteStatusFilter | null {
  if (!raw) return "committed";
  if ((CONFIG_AUDIT_WRITE_STATUS_VALUES as readonly string[]).includes(raw)) {
    return raw as ConfigAuditWriteStatusFilter;
  }
  return null;
}

/**
 * Build the SQL fragment and bound value for the writeStatus filter.
 * When writeStatus is "all" no condition is added.
 */
export function buildConfigAuditWriteStatusCondition(
  writeStatus: ConfigAuditWriteStatusFilter
): { sql: string; value: string | null } {
  if (writeStatus === "all") return { sql: "", value: null };
  return { sql: "write_status = @wsFilter", value: writeStatus };
}

/** Row shape returned by queryConfigAuditSummary. */
export type ConfigAuditSummaryRow = {
  write_status: ConfigAuditWriteStatus;
  cnt: number;
  latest_ts: string | null;
};

/**
 * Run a lightweight aggregate over config_change_log bounded by the time window
 * and writeStatus.  Used by the incident bundle.
 */
export function queryConfigAuditSummary(
  database: Database.Database,
  options: { since?: string | null; until?: string | null; writeStatus: ConfigAuditWriteStatusFilter }
): ConfigAuditSummaryRow[] {
  const conditions: string[] = [];
  const params: Record<string, string | null> = {
    since: options.since ?? null,
    until: options.until ?? null,
    wsFilter: null
  };
  if (params.since) conditions.push("ts >= @since");
  if (params.until) conditions.push("ts <= @until");
  const wsCond = buildConfigAuditWriteStatusCondition(options.writeStatus);
  if (wsCond.sql) {
    conditions.push(wsCond.sql);
    params.wsFilter = wsCond.value;
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  return database
    .prepare(
      `SELECT write_status, COUNT(*) AS cnt, MAX(ts) AS latest_ts
       FROM config_change_log ${where}
       GROUP BY write_status
       ORDER BY write_status`
    )
    .all(params) as ConfigAuditSummaryRow[];
}

/** Redact and truncate an error_reason value from config_change_log. */
function redactConfigAuditErrorReason(raw: string | null): string | null {
  if (!raw) return null;
  const redacted = redactAuditText(raw);
  return redacted.length > 500 ? `${redacted.slice(0, 500)}…` : redacted;
}

// CSV headers for config-audit exports (server-side, extends the shared frontend constant).
const CONFIG_AUDIT_CSV_HEADERS_FULL = [
  ...CONFIG_AUDIT_CSV_HEADERS,
  "写入状态",
  "失败原因"
] as const;

function ensureColumn(database: Database.Database, table: string, column: string, definition: string): void {
  const rows = database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (rows.some((row) => row.name === column)) return;
  database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

function formatAuditLocalTimestamp(iso: string | null | undefined): string {
  return formatAuditLocalTimestampIn(iso, AUDIT_EXPORT_TIMEZONE);
}

function auditExportFilename(kind: string, ext: "csv" | "json", now = new Date()): string {
  auditExportSequence = (auditExportSequence % 999_999) + 1;
  const seq = String(auditExportSequence).padStart(6, "0");
  return `audit-${kind}-${formatConfigAuditExportFilenameStamp(now)}-${seq}.${ext}`;
}

function csvCell(value: unknown): string {
  if (value === undefined || value === null) return "";
  const raw = String(value);
  const escaped = (CSV_FORMULA_RE.test(raw) ? `'${raw}` : raw).replace(/"/g, '""');
  return `"${escaped}"`;
}

// T10 — defensive redaction at the audit export boundary. The diff/summary/text
// rows are already masked at write time by `redactAuditDiff` /
// `redactAuditSummary` in `security/redaction.ts`, but old rows predating that
// path could still hold raw secrets. Re-apply the canonical primitives so CSV
// and JSON exports stay safe even when the write path is bypassed.
function redactText(value: string): string {
  return redactAuditText(value);
}

function redactSensitive(value: unknown): unknown {
  // `redactAuditSummary` walks the structure with the canonical
  // `SECRET_KEY_RE` allowlist (covers `password_hash`, `client_secret`,
  // `set-cookie`, etc.) and runs `redactAuditText` on every leaf string,
  // so scrypt-shaped values and bearer tokens never leak either.
  const redacted = redactAuditSummary("audit_export", value);
  if (redacted && typeof redacted === "object" && !Array.isArray(redacted)) {
    return redactRowPolicyAuditSummary(redacted as Record<string, unknown>);
  }
  return redacted;
}

function redactJsonString(value: string | null): string | null {
  if (!value) return null;
  try {
    return JSON.stringify(redactSensitive(JSON.parse(value)));
  } catch {
    return redactText(value);
  }
}

export async function getAuditDb(): Promise<Database.Database> {
  if (db) return db;
  const envDbPath = process.env.LUCY_AUDIT_DB;
  let dbPath: string;
  if (envDbPath && envDbPath.trim().length > 0) {
    // Tests and alternate audit stores can point at an explicit sqlite file
    // without requiring a resolvable ktx.yaml project root.
    dbPath = path.resolve(envDbPath);
    mkdirSync(path.dirname(dbPath), { recursive: true });
  } else {
    const projectRoot = await resolveProjectRoot();
    const dir = path.join(projectRoot, ".ktx-ui");
    mkdirSync(dir, { recursive: true });
    dbPath = path.join(dir, "audit.sqlite");
  }
  db = new Database(dbPath);
  prepareTraceDatabase(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS access_log (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      ts           TEXT    NOT NULL,
      user_id      TEXT    NOT NULL,
      token_label  TEXT,
      token_hash_prefix TEXT,
      lucy_session_id TEXT,
      lucy_turn_id TEXT,
      lucy_platform TEXT,
      client       TEXT,
      tool         TEXT    NOT NULL,
      tables       TEXT,
      args_summary TEXT,
      query_hash   TEXT,
      query_length INTEGER,
      query_operation TEXT,
      query_preview TEXT,
      outcome      TEXT    NOT NULL,
      error_detail TEXT,
      duration_ms  INTEGER NOT NULL,
      response_bytes INTEGER,
      response_row_count INTEGER,
      response_column_count INTEGER,
      response_truncated INTEGER,
      request_id   TEXT    NOT NULL,
      trace_id     TEXT,
      role_ids     TEXT,
      permission_snapshot_hash TEXT,
      effective_tables_count INTEGER,
      decision_reason TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_al_user_ts ON access_log(user_id, ts);
    CREATE INDEX IF NOT EXISTS idx_al_tool_ts ON access_log(tool, ts);
    CREATE TABLE IF NOT EXISTS revoked_tokens (
      token_hash TEXT PRIMARY KEY,
      revoked_at TEXT NOT NULL,
      reason     TEXT
    );
    CREATE TABLE IF NOT EXISTS permission_snapshots (
      hash          TEXT PRIMARY KEY,
      created_at    TEXT NOT NULL,
      roles_json    TEXT NOT NULL,
      resolved_json TEXT NOT NULL,
      capability_digest TEXT,
      tool_classification_version TEXT
    );
    CREATE TABLE IF NOT EXISTS config_change_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      actor TEXT NOT NULL,
      session_id TEXT,
      file_path TEXT NOT NULL,
      change_type TEXT NOT NULL,
      target_id TEXT,
      old_summary TEXT,
      new_summary TEXT,
      diff TEXT,
      request_id TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_ccl_ts ON config_change_log(ts);
    CREATE INDEX IF NOT EXISTS idx_ccl_file_ts ON config_change_log(file_path, ts);
    CREATE INDEX IF NOT EXISTS idx_ccl_target_ts ON config_change_log(target_id, ts);
    CREATE TABLE IF NOT EXISTS access_log_sources (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      access_log_id     INTEGER NOT NULL,
      ts                TEXT NOT NULL,
      user_id           TEXT NOT NULL,
      tool              TEXT NOT NULL,
      connection_id     TEXT,
      schema_name       TEXT,
      source_name       TEXT,
      physical_table    TEXT NOT NULL,
      extraction_method TEXT NOT NULL,
      confidence        TEXT NOT NULL,
      created_at        TEXT NOT NULL,
      FOREIGN KEY(access_log_id) REFERENCES access_log(id)
    );
    CREATE INDEX IF NOT EXISTS idx_als_log ON access_log_sources(access_log_id);
    CREATE INDEX IF NOT EXISTS idx_als_user_ts ON access_log_sources(user_id, ts);
    CREATE INDEX IF NOT EXISTS idx_als_source ON access_log_sources(connection_id, schema_name, source_name);
    CREATE INDEX IF NOT EXISTS idx_als_table ON access_log_sources(physical_table);
    CREATE TABLE IF NOT EXISTS conversation_turns (
      turn_id               TEXT PRIMARY KEY,
      session_id            TEXT,
      user_id               TEXT NOT NULL,
      token_hash_prefix     TEXT,
      platform              TEXT,
      client                TEXT,
      question_hash         TEXT,
      question_preview      TEXT,
      question_summary      TEXT,
      question_source       TEXT NOT NULL,
      redaction_version     TEXT,
      created_at            TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ct_user_created ON conversation_turns(user_id, created_at);
    CREATE TABLE IF NOT EXISTS inferred_turns (
      inferred_turn_id     TEXT PRIMARY KEY,
      user_id              TEXT NOT NULL,
      started_at           TEXT NOT NULL,
      ended_at             TEXT NOT NULL,
      call_count           INTEGER NOT NULL,
      business_call_count  INTEGER NOT NULL,
      tool_summary         TEXT NOT NULL,
      source_summary       TEXT NOT NULL,
      question_summary     TEXT,
      confidence           TEXT NOT NULL,
      evidence_json        TEXT NOT NULL,
      created_at           TEXT NOT NULL,
      updated_at           TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS inferred_turn_access_logs (
      inferred_turn_id TEXT NOT NULL,
      access_log_id    INTEGER NOT NULL,
      PRIMARY KEY(inferred_turn_id, access_log_id)
    );
    CREATE INDEX IF NOT EXISTS idx_it_user_time ON inferred_turns(user_id, started_at, ended_at);
    CREATE TABLE IF NOT EXISTS auth_failure_log (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      ts                 TEXT    NOT NULL,
      reason             TEXT    NOT NULL,
      client_ip          TEXT,
      user_agent         TEXT,
      token_hash_prefix  TEXT,
      user_id            TEXT,
      token_label        TEXT,
      request_id         TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_afl_ts ON auth_failure_log(ts);
    CREATE INDEX IF NOT EXISTS idx_afl_reason_ts ON auth_failure_log(reason, ts);
    CREATE TABLE IF NOT EXISTS audit_maintenance_log (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      ts                 TEXT    NOT NULL,
      event_type         TEXT    NOT NULL,
      actor              TEXT    NOT NULL,
      reason             TEXT    NOT NULL,
      request_id         TEXT,
      algorithm_version  TEXT    NOT NULL,
      scanned            INTEGER NOT NULL,
      matched            INTEGER NOT NULL,
      updated            INTEGER NOT NULL,
      before_digest      TEXT    NOT NULL,
      after_digest       TEXT    NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_aml_ts ON audit_maintenance_log(ts);
  `);
  for (const [column, definition] of ACCESS_LOG_COLUMNS) {
    ensureColumn(db, "access_log", column, definition);
  }
  for (const [column, definition] of PERMISSION_SNAPSHOT_COLUMNS) {
    ensureColumn(db, "permission_snapshots", column, definition);
  }
  ensureColumn(db, "conversation_turns", "session_id", "TEXT");
  ensureInquiryCaptureSchema(db);
  ensureColumn(db, "inferred_turns", "client", "TEXT");
  ensureColumn(db, "inferred_turns", "session_id", "TEXT");
  ensureInquirySerialSchema(db);
  ensureMembershipGeneration(db);
  ensureModelUsageFactsSchema(db);
  db.exec(`
    -- 存量库可能没有 session_id 列 —— 索引必须在 ensureColumn 之后建。
    CREATE INDEX IF NOT EXISTS idx_ct_session ON conversation_turns(session_id);
    CREATE INDEX IF NOT EXISTS idx_al_user_token_ts ON access_log(user_id, token_hash_prefix, ts);
    CREATE INDEX IF NOT EXISTS idx_al_session_ts ON access_log(lucy_session_id, ts);
    CREATE INDEX IF NOT EXISTS idx_al_client_ip_ts ON access_log(client_ip, ts);
    CREATE INDEX IF NOT EXISTS idx_al_ts ON access_log(ts);
    -- P1-58 D7: covering reads avoid random table lookups across large windows.
    -- Built by the existing audit warmup before HTTP listening, never on first UI read.
    CREATE INDEX IF NOT EXISTS idx_al_agent_window_cover
      ON access_log(user_id, ts, token_hash_prefix, tool, outcome, eval_mark, args_summary, tables, client_ip);
    CREATE INDEX IF NOT EXISTS idx_al_ts_token ON access_log(ts, token_hash_prefix);
    CREATE INDEX IF NOT EXISTS idx_al_lucy_turn_id ON access_log(lucy_turn_id);
    CREATE INDEX IF NOT EXISTS idx_ital_access_log ON inferred_turn_access_logs(access_log_id);
    -- REQ-0314 T3: turns SQL pagination needs time-column indexes on both turn tables.
    CREATE INDEX IF NOT EXISTS idx_it_started ON inferred_turns(started_at);
    CREATE INDEX IF NOT EXISTS idx_ct_created ON conversation_turns(created_at);
  `);
  // REQ-0314 T3 (OQ-2 option A): small DBs build idx_al_access_class_ts in place;
  // large DBs schedule an unref'd background worker so startup/readyz never block.
  ensureAuditTraceIndexes(db, dbPath);
  ensureColumn(db, "config_change_log", "asset_kind", "TEXT NOT NULL DEFAULT 'governance'");
  ensureColumn(db, "config_change_log", "operation", "TEXT");
  ensureColumn(db, "config_change_log", "actor_type", "TEXT NOT NULL DEFAULT 'ui_admin'");
  ensureColumn(db, "config_change_log", "source", "TEXT");
  ensureColumn(db, "config_change_log", "idempotency_key", "TEXT");
  ensureColumn(db, "config_change_log", "write_status", "TEXT NOT NULL DEFAULT 'committed'");
  ensureColumn(db, "config_change_log", "error_reason", "TEXT");
  ensureColumn(db, "config_change_log", "actor_ip", "TEXT");
  // L25-16 — 控制面委托归因：记录本次调用的委托人（`users[].delegated_from`）。
  ensureColumn(db, "config_change_log", "delegated_from", "TEXT");
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_ccl_asset_kind_ts ON config_change_log(asset_kind, ts);
    CREATE UNIQUE INDEX IF NOT EXISTS uq_ccl_idempotency ON config_change_log(idempotency_key);
  `);
  // 202608-01 Trace / Evidence Kernel — append-only event store for MCP trace,
  // policy decisions, and reviewer evidence refs. Schema is idempotent so
  // first-touch and existing databases both end up with the same shape.
  ensureTraceEvidenceSchema(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS query_artifact_access_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      actor TEXT NOT NULL,
      artifact_ref TEXT NOT NULL,
      request_id TEXT,
      query_hash TEXT,
      access_log_id INTEGER,
      outcome TEXT NOT NULL,
      error_detail TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_qaal_ts ON query_artifact_access_log(ts);
    CREATE INDEX IF NOT EXISTS idx_qaal_ref ON query_artifact_access_log(artifact_ref, ts);
  `);
  // Spec 190 §7.8 — live table queries get their own event type. They are
  // read-only probes, so they never travel through the write audit channel,
  // but the background poll is treated exactly like a manual read.
  db.exec(`
    CREATE TABLE IF NOT EXISTS discovery_audit_log (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      ts          TEXT    NOT NULL,
      actor       TEXT    NOT NULL,
      connection_id TEXT   NOT NULL,
      schema_name TEXT    NOT NULL,
      action      TEXT    NOT NULL,
      outcome     TEXT    NOT NULL,
      reason      TEXT,
      latency_ms  INTEGER NOT NULL,
      table_count INTEGER NOT NULL,
      request_id  TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_dal_ts ON discovery_audit_log(ts);
    CREATE INDEX IF NOT EXISTS idx_dal_conn_ts ON discovery_audit_log(connection_id, ts);
  `);
  return db;
}

export function resetAuditDbForTests(): void {
  if (db) {
    db.close();
    db = null;
  }
  auditSourcesCache.clear();
  auditSummaryCache.clear();
}

// ─── T06b: POST /api/agent-audit/events (受控客户端 observation) ───────────
//
// Contract §2.5.2 / §6.2. Registered separately so the route lives outside the
// admin audit routes (no `lucyAdmin` session dependency; this is the
// controlled-client endpoint). Caller is `webui/server/index.ts`.

export function registerAgentAuditRoutes(app: FastifyInstance): void {
  app.post<{
    Body: { events?: unknown };
  }>("/api/agent-audit/events", async (request, reply) => {
    // 1. Credential: server-resolved from `X-Agent-Audit-Token`. Body never
    //    reads / uses / falls back to admin context. Per EA-11 closure.
    const token = request.headers["x-agent-audit-token"];
    const adapter = resolveAdapterFromToken(typeof token === "string" ? token : undefined);
    if (!adapter) {
      reply.code(401);
      return {
        ok: false,
        error: { code: "CREDENTIAL_INVALID", message: "X-Agent-Audit-Token missing or invalid" }
      };
    }

    // 2. Body size: 1 MiB hard cap (envelope 413).
    const bodyBytes = Number((request.headers["content-length"] ?? "0")) || JSON.stringify(request.body ?? {}).length;
    const sizeErr = agentAuditBodySizeError(bodyBytes);
    if (sizeErr) {
      reply.code(413);
      return { ok: false, error: { code: "PAYLOAD_TOO_LARGE", message: sizeErr } };
    }

    // 3. Schema validation (envelope 400).
    const schemaErrors = validateAgentAuditBody(request.body);
    if (schemaErrors.length > 0) {
      reply.code(400);
      return {
        ok: false,
        error: { code: "SCHEMA_INVALID", details: schemaErrors }
      };
    }
    const events = (request.body as { events: Parameters<typeof appendClientObservations>[2] }).events;

    // 4. Event count (envelope 413 — keep distinct from body size).
    const countErr = agentAuditIsEventCountError(events.length);
    if (countErr) {
      reply.code(413);
      return { ok: false, error: { code: "EVENTS_TOO_MANY", message: countErr } };
    }

    // 5. Security store: fail-closed (envelope 503) before any persistence.
    const securityPrecheck = await getSecurityStore();
    if (!securityPrecheck.ok) {
      reply.code(503);
      return {
        ok: false,
        error: {
          code: "STORE_UNAVAILABLE",
          message: "security store unavailable; refusing to record controlled-client observations"
        }
      };
    }

    // Note: per-IP rate limiting (T08a.1) — applied here as step 6 after
    //    auth + body + schema pass (so 401/400/413 do NOT count against the
    //    bucket; this avoids a credential harvester exhausting the bucket
    //    for legitimate clients). Implementation lives in
    //    ./agent-audit-rate-limit.ts and is single-instance / module-private
    //    (matches product config of single-instance Lucy).
    const rateIp = extractIpForRateLimit(request);
    const rateVerdict = checkAgentAuditRateLimit(rateIp);
    if (!rateVerdict.allowed) {
      reply.code(429);
      reply.header("Retry-After", String(rateVerdict.retryAfterSeconds));
      return {
        ok: false,
        error: {
          code: "RATE_LIMITED",
          message: "per-ip rate limit exceeded on observation endpoint",
          retryAfter: rateVerdict.retryAfterSeconds
        }
      };
    }

    // 7. Append. Use the security store's own Database handle (T06b added
    //    `database` getter for this purpose) so the idempotency table writes
    //    run in the same WAL session as `appendEvent`, avoiding SQLITE_BUSY.
    let results: ReturnType<typeof appendClientObservations>;
    try {
      const secDb = securityPrecheck.value.database;
      results = appendClientObservations(
        secDb,
        adapter,
        events,
        "audit-trust-2026-10-19-r1.v1",
        (input) => {
          const r = securityPrecheck.value.appendEvent({
            eventId: input.eventId,
            operationId: input.operationId,
            phase: input.phase as "commit",
            actor: input.actor,
            actorType: input.actorType,
            auditEventKind: input.auditEventKind,
            objectHash: input.objectHash,
            resultSummary: `${input.resultSummary} sub_kind=client_observed`
          });
          if (!r.ok) throw new Error(`ledger_append_failed: ${r.reason ?? "unknown"}`);
          return { seq: (r.value as { seq: number }).seq, eventId: input.eventId };
        }
      );

      // Surface id_conflict and parent_not_visible as 409 in the partial case.
      const hasIdConflict = results.some((r) => r.status === "id_conflict");
      const allConflict = results.every((r) => r.status === "id_conflict");
      const hasParentNotVisible = results.some((r) => r.status === "parent_not_visible");

      if (allConflict) {
        reply.code(409);
        return {
          ok: false,
          error: { code: "ID_CONFLICT", results: results.map(serializeAgentAuditResult) }
        };
      }
      if (hasIdConflict || hasParentNotVisible) {
        // Partial: 207 with per-event results.
        reply.code(207);
        return { ok: true, partial: true, results: results.map(serializeAgentAuditResult) };
      }

      reply.code(200);
      return { ok: true, results: results.map(serializeAgentAuditResult) };
    } catch (err) {
      reply.code(500);
      return { ok: false, error: { code: "INTERNAL", message: String(err) } };
    }
  });
}

function serializeAgentAuditResult(r: ReturnType<typeof appendClientObservations>[number]) {
  if (r.status === "accepted" || r.status === "idempotent_replay") {
    return { status: r.status, ...r.persisted };
  }
  if (r.status === "id_conflict") {
    return { status: r.status, existing: r.existing };
  }
  return { status: r.status };
}

// T13 (Spec 185) — snapshot the audit DB to a fresh file using SQLite's online
// backup API. The destination file is closed/flushed by the time the promise
// resolves, so a follow-up insert into `source` after this returns cannot be
// observed by readers who reopen the destination. The sha256 matches the bytes
// of the destination file, so a verifier can compare it against the on-disk
// file after the call.
export async function snapshotAuditDatabase(
  source: Database.Database,
  destination: string
): Promise<string> {
  await source.backup(destination);
  const buf = readFileSync(destination);
  return sha256Hex(buf);
}

function serializeAuditSummary(changeType: string, value: unknown): string | null {
  return value === undefined ? null : JSON.stringify(redactAuditSummary(changeType, value));
}

export type ConfigChangeInput = {
  filePath: string;
  changeType: string;
  actor?: string;
  actorType?: ConfigAuditActorType;
  actorIp?: string;
  source?: string;
  assetKind?: ConfigAuditAssetKind;
  operation?: string;
  writeStatus?: ConfigAuditWriteStatus;
  errorReason?: string;
  idempotencyKey?: string;
  targetId?: string;
  oldSummary?: unknown;
  newSummary?: unknown;
  diff?: string;
  requestId?: string;
  sessionId?: string | null;
  /** L25-16 — 控制面委托的委托人（`users[].delegated_from`）。 */
  delegatedFrom?: string | null;
};

/**
 * L25-16 / G34 — `config_change_log` 的**同步**写入核心。
 *
 * 暴露为同步函数，是为了让「本 attempt 的幂等认领 + 审计插入」能落在
 * `audit.sqlite` 的**同一次** `db.transaction()` 里（better-sqlite3 的 transaction
 * 回调必须是同步函数）。
 */
export function insertConfigChangeRow(
  database: Database.Database,
  input: ConfigChangeInput,
  options: { diffAlreadyRedacted?: boolean } = {}
): number | undefined {
  const oldSummaryJson = serializeAuditSummary(input.changeType, input.oldSummary);
  const newSummaryJson = serializeAuditSummary(input.changeType, input.newSummary);
  const redactedDiff = input.diff
    ? (options.diffAlreadyRedacted ? input.diff : redactAuditDiff(input.diff))
    : undefined;
  const safeDiff = redactedDiff
    ? Buffer.byteLength(redactedDiff, "utf8") > CONFIG_AUDIT_DIFF_MAX_BYTES
      ? `${redactedDiff.slice(0, CONFIG_AUDIT_DIFF_MAX_BYTES)}\n...[TRUNCATED]`
      : redactedDiff
    : null;
  const stableIdempotencyKey = input.idempotencyKey ?? createHash("sha256").update(
    JSON.stringify({
      requestId: input.requestId ?? null,
      filePath: input.filePath,
      changeType: input.changeType,
      targetId: input.targetId ?? null,
      actor: input.actor ?? "local-admin",
      actorType: input.actorType ?? "ui_admin",
      actorIp: input.actorIp ?? null,
      source: input.source ?? null,
      assetKind: input.assetKind ?? "governance",
      operation: input.operation ?? null,
      writeStatus: input.writeStatus ?? "committed",
      sessionId: input.sessionId ?? null,
      oldSummary: oldSummaryJson,
      newSummary: newSummaryJson,
      diff: safeDiff
    })
  ).digest("hex");

  const result = database.prepare(`
    INSERT INTO config_change_log
      (ts, actor, actor_type, actor_ip, source, session_id, file_path, change_type, asset_kind, operation, target_id, old_summary, new_summary, diff, request_id, idempotency_key, write_status, error_reason, delegated_from)
    VALUES
      (@ts, @actor, @actor_type, @actor_ip, @source, @session_id, @file_path, @change_type, @asset_kind, @operation, @target_id, @old_summary, @new_summary, @diff, @request_id, @idempotency_key, @write_status, @error_reason, @delegated_from)
    ON CONFLICT(idempotency_key) DO NOTHING
  `).run({
    ts: new Date().toISOString(),
    actor: input.actor ?? "local-admin",
    actor_type: input.actorType ?? "ui_admin",
    actor_ip: input.actorIp ?? null,
    source: input.source ?? null,
    session_id: input.sessionId ?? null,
    file_path: input.filePath,
    change_type: input.changeType,
    asset_kind: input.assetKind ?? "governance",
    operation: input.operation ?? null,
    target_id: input.targetId ?? null,
    old_summary: oldSummaryJson,
    new_summary: newSummaryJson,
    diff: safeDiff,
    request_id: input.requestId ?? null,
    idempotency_key: stableIdempotencyKey,
    write_status: input.writeStatus ?? "committed",
    error_reason: input.errorReason ? redactAuditText(input.errorReason) : null,
    delegated_from: input.delegatedFrom ?? null
  });
  // ON CONFLICT DO NOTHING leaves the previous insert's rowid on this connection.
  if (result.changes && typeof result.lastInsertRowid === "number" && result.lastInsertRowid > 0) {
    return result.lastInsertRowid;
  }
  const existing = database.prepare(
    "SELECT id FROM config_change_log WHERE idempotency_key = ? LIMIT 1"
  ).get(stableIdempotencyKey) as { id: number } | undefined;
  return existing?.id;
}

export async function recordConfigChange(input: ConfigChangeInput): Promise<number | undefined> {
  const database = await getAuditDb();
  // Large diffs redact and hash on the main thread. A cached audit DB resolves
  // `getAuditDb()` as a microtask, so the preceding diff redaction and this
  // insert would otherwise share one synchronous stretch.
  if ((input.diff?.length ?? 0) >= 64 * 1024) {
    const diff = await redactAuditDiffAsync(input.diff!);
    await yieldToEventLoop();
    return withAuditWriter(database, () => insertConfigChangeRow(database, { ...input, diff }, { diffAlreadyRedacted: true }));
  }
  return withAuditWriter(database, () => insertConfigChangeRow(database, input));
}

export type ConfigChangeStatusInput = {
  id: number;
  writeStatus: ConfigAuditWriteStatus;
  errorReason?: string;
  diff?: string | null;
  oldSummary?: unknown;
  newSummary?: unknown;
};

/**
 * L25-16 / G34 — `config_change_log` 的**同步**终态更新核心（按 `auditId` 更新既有行，
 * 不重插——同键重插会被 `ON CONFLICT(idempotency_key) DO NOTHING` 静默丢弃）。
 */
export function updateConfigChangeRow(
  database: Database.Database,
  input: ConfigChangeStatusInput,
  options: { diffAlreadyRedacted?: boolean } = {}
): void {
  const row = database.prepare("SELECT change_type FROM config_change_log WHERE id = ?").get(input.id) as
    | { change_type: string }
    | undefined;
  if (!row) throw new Error("config_audit_intent_missing");
  const changeType = row.change_type;
  const redactedDiff = input.diff
    ? (options.diffAlreadyRedacted ? input.diff : redactAuditDiff(input.diff))
    : input.diff;
  const safeDiff = redactedDiff
    ? Buffer.byteLength(redactedDiff, "utf8") > CONFIG_AUDIT_DIFF_MAX_BYTES
      ? `${redactedDiff.slice(0, CONFIG_AUDIT_DIFF_MAX_BYTES)}\n...[TRUNCATED]`
      : redactedDiff
    : redactedDiff ?? null;
  const result = database.prepare(`
    UPDATE config_change_log
    SET write_status = @write_status,
        error_reason = @error_reason,
        diff = COALESCE(@diff, diff),
        old_summary = COALESCE(@old_summary, old_summary),
        new_summary = COALESCE(@new_summary, new_summary)
    WHERE id = @id
  `).run({
    id: input.id,
    write_status: input.writeStatus,
    error_reason: input.errorReason ? redactAuditText(input.errorReason) : null,
    diff: safeDiff,
    old_summary: serializeAuditSummary(changeType, input.oldSummary),
    new_summary: serializeAuditSummary(changeType, input.newSummary)
  });
  if (result.changes !== 1) throw new Error("config_audit_intent_missing");
}

export async function updateConfigChangeStatus(input: ConfigChangeStatusInput): Promise<void> {
  const database = await getAuditDb();
  if ((input.diff?.length ?? 0) >= 64 * 1024) {
    const diff = await redactAuditDiffAsync(input.diff!);
    await yieldToEventLoop();
    return withAuditWriter(database, () => updateConfigChangeRow(database, { ...input, diff }, { diffAlreadyRedacted: true }));
  }
  return withAuditWriter(database, () => updateConfigChangeRow(database, input));
}

/**
 * Count the row-policy audit intents that were persisted but never terminated.
 *
 * Spec §14.3.1 — a `pending` row-policy intent means a configuration write may
 * have reached the disk without a terminal record. The on-disk state is then not
 * provable, and the recovery gate must stay closed.
 *
 * The counter that the recovery gate uses lives in
 * {@link file://./config-audit-intents.ts}: it has to exclude the intents this
 * process currently has in flight, and the configuration-audit module is
 * replaced wholesale in several test suites.
 */
export async function countUnterminatedRowPolicyIntents(): Promise<number> {
  const database = await getAuditDb();
  const row = database
    .prepare(
      `SELECT COUNT(*) AS count
       FROM config_change_log
       WHERE write_status = 'pending'
         AND (change_type = 'row_policy_update' OR operation = 'row_policy.update')`
    )
    .get() as { count?: number } | undefined;
  return Number(row?.count ?? 0);
}

interface QueryRow {
  id: number;
  ts: string;
  user_id: string;
  token_label: string | null;
  token_hash_prefix: string | null;
  lucy_session_id: string | null;
  lucy_turn_id: string | null;
  turn_attribution_mode: string | null;
  turn_attribution_confidence: string | null;
  turn_attribution_reason: string | null;
  lucy_platform: string | null;
  client: string | null;
  client_version: string | null;
  client_ip: string | null;
  user_agent: string | null;
  device_name: string | null;
  tool: string;
  tables: string | null;
  args_summary: string | null;
  query_hash: string | null;
  query_length: number | null;
  query_operation: string | null;
  query_preview: string | null;
  query_artifact_ref: string | null;
  generated_sql: string | null;
  outcome: string;
  error_detail: string | null;
  duration_ms: number;
  response_bytes: number | null;
  response_row_count: number | null;
  response_column_count: number | null;
  response_truncated: number | null;
  request_id: string;
  trace_id: string | null;
  role_ids: string | null;
  permission_snapshot_hash: string | null;
  effective_tables_count: number | null;
  decision_reason: string | null;
  policy_version: string | null;
  capability_digest: string | null;
  skill_uri: string | null;
  skill_version: string | null;
  skill_file_version: string | null;
  skill_action: "discover" | "read" | null;
  skill_roles_allowed: string | null;
  matched_role_id: string | null;
  reported_client?: string | null;
  reported_client_version?: string | null;
  /** Spec 162 SC-20 stored mark. Distinct from the P95 drill-down flag. */
  is_slow_call?: number | null;
  /** Joined at read time; only set when lucy_turn_id is empty. */
  inferred_turn_id?: string | null;
  /** Resolved at read time from the inquiry serial map. Not an access_log column. */
  inquiry_no?: number | null;
  // ─── Lucy v0.25 / L25-09 additive 列（历史行 NULL / 缺省）─────────────────
  primary_status?: string | null;
  derivation_version?: string | null;
  delivery_status?: string | null;
  null_reason?: string | null;
  legacy_outcome?: string | null;
  timeout_diagnostics_json?: string | null;
  digest_kind?: string | null;
  preview_version?: string | null;
  ingress_event_id?: string | null;
  endpoint_id?: string | null;
  ledger_seq?: number | null;
  error_category?: string | null;
  // ─── 三条独立判断轴（20261019 §5）────────────────────────────────────
  execution_status?: string | null;
  authorization_status?: string | null;
  association_status?: string | null;
  effective_association_status?: string | null;
  usability_status?: string | null;
  client_event_id?: string | null;
  credential_principal_id?: string | null;
}

/** REQ-030-035：预算复盘扁平列；不得进入 calls-v2 数据列／v2 metadata。 */
const BUDGET_RETROSPECTIVE_CSV_HEADERS = [
  "budget_event_kind",
  "budget_exhausted_by",
  "budget_calls",
  "budget_busy_ms",
  "budget_elapsed_ms",
  "budget_attempts",
  "budget_max_calls",
  "budget_max_busy_ms",
  "budget_max_wall_ms",
  "budget_wall_mode",
  "budget_window_id",
  "budget_continuations"
] as const;

type BudgetRetrospectiveCsvHeader = (typeof BUDGET_RETROSPECTIVE_CSV_HEADERS)[number];
const BUDGET_RETROSPECTIVE_HEADER_SET: ReadonlySet<string> = new Set(BUDGET_RETROSPECTIVE_CSV_HEADERS);

const ACCESS_LOG_CSV_HEADERS = [
  "id",
  "ts",
  "ts_local",
  "user_id",
  "token_label",
  "token_hash_prefix",
  "lucy_session_id",
  "inquiry_no",
  "lucy_turn_id",
  "inferred_turn_id",
  "turn_attribution_mode",
  "turn_attribution_confidence",
  "turn_attribution_reason",
  "lucy_platform",
  "client",
  "client_version",
  "client_ip",
  "user_agent",
  "device_name",
  "访问等级",
  "tool",
  "call_action",
  "call_intent",
  "call_result_summary",
  "tables",
  "args_summary",
  "query_hash",
  "query_length",
  "query_operation",
  "query_preview",
  "generated_sql",
  "outcome",
  "error_detail",
  "duration_ms",
  "response_bytes",
  "response_row_count",
  "response_column_count",
  "response_truncated",
  "request_id",
  "trace_id",
  "role_ids",
  "permission_snapshot_hash",
  "effective_tables_count",
  "decision_reason",
  "policy_version",
  "capability_digest",
  "skill_uri",
  "skill_version",
  "skill_file_version",
  "skill_action",
  "skill_roles_allowed",
  "matched_role_id",
  "reported_client",
  "reported_client_version",
  // ─── Lucy v0.25 / L25-09（B27）：八桶主状态 + 规则版本 ────────────────────
  // 与 API 汇总、v2 导出**同源同函数**。
  "primary_status",
  "derivation_version",
  "delivery_status",
  "null_reason",
  "legacy_outcome",
  "digest_kind",
  "preview_version",
  "ingress_event_id",
  "endpoint_id",
  "ledger_seq",
  "error_category",
  // REQ-030-035／P1-14：问询预算复盘扁平列（仅 calls.csv v1 表尾；v2 显式排除）
  ...BUDGET_RETROSPECTIVE_CSV_HEADERS
] as const;

type CsvFieldMetadata = {
  name: string;
  label: string;
  format: string;
  description: string;
  trigger: string;
};

const ACCESS_LOG_FIELD_METADATA: Record<(typeof ACCESS_LOG_CSV_HEADERS)[number], Omit<CsvFieldMetadata, "name">> = {
  id: {
    label: "事件 ID",
    format: "integer",
    description: "调用流水事件的自增 ID。",
    trigger: "每条 access_log 行均输出。"
  },
  ts: {
    label: "UTC 时间",
    format: "ISO 8601 UTC",
    description: "访问事件写入时的原始 UTC 时间，用于机器对账和跨时区复核。",
    trigger: "每条 access_log 行均输出。"
  },
  ts_local: {
    label: "本地时间",
    format: "YYYY-MM-DD HH:mm:ss",
    description: "按 Asia/Shanghai 转换后的访问事件时间，便于人工阅读和 Excel 解析。",
    trigger: "每条 access_log 行均输出。"
  },
  user_id: {
    label: "Agent",
    format: "string",
    description: "触发调用的 Agent 用户 ID。",
    trigger: "每条 access_log 行均输出。"
  },
  token_label: {
    label: "Token 标签",
    format: "string|null",
    description: "发起调用的 Token 标签。",
    trigger: "请求鉴权成功且 Token 配置含 label 时输出。"
  },
  token_hash_prefix: {
    label: "Token 哈希前缀",
    format: "string|null",
    description: "Token 哈希的安全前缀，用于定位凭证但不暴露明文。",
    trigger: "请求携带 Bearer Token 且鉴权链路可识别时输出。"
  },
  lucy_session_id: {
    label: "会话 ID",
    format: "string|null",
    description: "客户端上报或服务端归因的 Lucy 会话 ID。",
    trigger: "客户端上报会话或服务端从上下文推断到会话时输出。"
  },
  inquiry_no: {
    label: "问询 ID",
    format: "integer|null",
    description: "本实例问询流水号。与问询记录 CSV 的「问询 ID」是同一个数字，不含 Agent 或平台。",
    trigger: "调用已挂到已上报或推断问询时输出；未挂接留空。"
  },
  lucy_turn_id: {
    label: "关联键",
    format: "string|null",
    description: "已上报问询的关联键，用于从调用流水回溯到问询记录。不是列表上的问询 ID。",
    trigger: "客户端上报问询或服务端完成问询归因时输出。"
  },
  inferred_turn_id: {
    label: "关联键",
    format: "string|null",
    description: "当已上报关联键为空时，由当前推断问询关联表回填的关联键，用于从调用流水跳回问询记录。",
    trigger: "lucy_turn_id 为空且 inferred_turn_access_logs 存在关联时输出；不回写 access_log。"
  },
  turn_attribution_mode: {
    label: "问询归因方式",
    format: "string|null",
    description: "说明调用流水如何关联到问询 ID。",
    trigger: "服务端写入或修复问询归因时输出。"
  },
  turn_attribution_confidence: {
    label: "问询归因可信度",
    format: "high|medium|low|null",
    description: "问询归因结果的可信度。",
    trigger: "服务端写入或修复问询归因时输出。"
  },
  turn_attribution_reason: {
    label: "问询归因原因",
    format: "string|null",
    description: "问询归因方式的补充原因。",
    trigger: "归因逻辑需要记录解释时输出。"
  },
  // ─── Lucy v0.25 / L25-09（B27）────────────────────────────────────────────
  primary_status: {
    label: "汇总主状态",
    format: "enum {succeeded, failed, denied, budget_stopped, cancelled, timeout, indeterminate, unknown}",
    description: "S01 派生的唯一汇总状态（八桶）。历史行未核验 → unknown；旧 outcome 单列在 legacy_outcome，不重解释历史数据。",
    trigger: "v2p5-1 后写入；历史行为空。"
  },
  derivation_version: {
    label: "主状态派生规则版本",
    format: "string",
    description: "汇总主状态的派生规则版本（v2p5-1）。",
    trigger: "v2p5-1 后写入。"
  },
  delivery_status: {
    label: "送达状态",
    format: "enum {prepared, sent, acknowledged, unknown}",
    description: "送达维度。unacknowledged 仅保留值域、本期不写入；无回执时接收观察为 unknown。",
    trigger: "v2p5-1 后写入。"
  },
  null_reason: {
    label: "空值原因",
    format: "enum {not_applicable, not_collected, redacted, parse_failed, unknown, not_supported}",
    description: "缺值原因（六值枚举）。",
    trigger: "v2p5-1 后写入。"
  },
  legacy_outcome: {
    label: "旧结果值",
    format: "enum {ok, error, denied, budget_stop}",
    description: "旧 outcome 原样保留，单列，不作为新执行状态的充分证据。",
    trigger: "v2p5-1 后写入。"
  },
  digest_kind: {
    label: "摘要类型",
    format: "enum {search_text, sql, result}",
    description: "摘要的来源类型。",
    trigger: "有摘要时输出。"
  },
  preview_version: {
    label: "预览版本",
    format: "string",
    description: "query_preview 的规则版本（v2p5-1 = 500 码点上限）；历史行保持 180 码点原值。",
    trigger: "v2p5-1 后写入。"
  },
  ingress_event_id: {
    label: "入口事件 ID",
    format: "string|null",
    description: "已提交 received 事件的 event_id；响应头 X-Gateway-Event-Id（兼容旧名 x-lucy-event-id）回传同一值。",
    trigger: "v2p5-1 后写入。"
  },
  endpoint_id: {
    label: "入口标识",
    format: "enum {mcp-http, admin-http, agent-audit-ingest}",
    description: "逻辑入口；端口是登记属性，不是入口身份。",
    trigger: "v2p5-1 后写入。"
  },
  ledger_seq: {
    label: "账本序号",
    format: "integer|null",
    description: "该行在 canonical ledger 的提交序号，用于 as-of S 视图。",
    trigger: "v2p5-1 后写入。"
  },
  error_category: {
    label: "错误分类",
    format: "enum {client_schema_failure, validation_failed, policy_denied, upstream_failed, cancelled, timeout, budget_stopped}",
    description: "S07 统一错误七分类，与 162 四维并行披露。",
    trigger: "v2p5-1 后写入。"
  },
  lucy_platform: {
    label: "调用平台",
    format: "string|null",
    description: "客户端平台或 MCP 调试台标记。",
    trigger: "客户端上报平台或调用来自 MCP 调试台时输出。"
  },
  client: {
    label: "客户端",
    format: "string|null",
    description: "发起调用的客户端名称。",
    trigger: "客户端上报 client 时输出。"
  },
  client_version: {
    label: "客户端版本",
    format: "string|null",
    description: "发起调用的客户端版本。",
    trigger: "客户端上报版本时输出。"
  },
  client_ip: {
    label: "客户端 IP",
    format: "string|null",
    description: "服务端看到的客户端 IP。",
    trigger: "HTTP 请求可解析客户端地址时输出。"
  },
  user_agent: {
    label: "User-Agent",
    format: "string|null",
    description: "HTTP User-Agent 原文。",
    trigger: "请求携带 User-Agent 时输出。"
  },
  device_name: {
    label: "设备名",
    format: "string|null",
    description: "客户端上报的设备名。",
    trigger: "客户端上报设备名时输出。"
  },
  "访问等级": {
    label: "访问等级",
    format: "连接|浏览|准备|问询动作|查数|运维操作|未分级",
    description: "这一行工具调用的访问等级，与 accessGrade(tool) 一致。",
    trigger: "每条 access_log 行均输出。"
  },
  tool: {
    label: "工具",
    format: "string",
    description: "本次访问调用的 MCP 工具名或协议工具名。",
    trigger: "每条 access_log 行均输出。"
  },
  call_action: {
    label: "动作",
    format: "string",
    description: "由工具名与访问等级派生的中文短标签（如问询登记、查数、连接握手）。",
    trigger: "每条 access_log 行均输出。"
  },
  call_intent: {
    label: "意图",
    format: "string",
    description: "由参数摘要与表名派生的一行意图（维度、指标、实体等）。",
    trigger: "每条 access_log 行均输出；缺参数时可能为 —。"
  },
  call_result_summary: {
    label: "结果摘要",
    format: "string",
    description: "成功带行数、失败带人话错误、拒绝带裁决原因的短摘要。",
    trigger: "每条 access_log 行均输出。"
  },
  tables: {
    label: "数据表",
    format: "JSON string|null",
    description: "本次调用触达或声明的物理表列表。",
    trigger: "调用触达数据表或参数中可识别表名时输出。"
  },
  args_summary: {
    label: "参数摘要",
    format: "JSON string|null",
    description: "脱敏后的调用参数摘要。",
    trigger: "调用参数存在且可安全摘要时输出。"
  },
  query_hash: {
    label: "查询哈希",
    format: "sha256|null",
    description: "查询文本或问题文本的哈希。",
    trigger: "调用含查询类参数时输出。"
  },
  query_length: {
    label: "查询长度",
    format: "integer|null",
    description: "查询文本或问题文本长度。",
    trigger: "调用含查询类参数时输出。"
  },
  query_operation: {
    label: "查询操作",
    format: "select|unknown|null",
    description: "查询操作类型摘要。",
    trigger: "查询类工具可识别操作类型时输出。"
  },
  query_preview: {
    label: "查询预览",
    format: "string|null",
    description: "脱敏后的查询预览，不作为完整 SQL 证据。",
    trigger: "查询类工具可生成安全预览时输出。"
  },
  generated_sql: {
    label: "生成 SQL",
    format: "string|null",
    description: "lucy_query 经语义层编译后的 SQL。",
    trigger: "lucy_query 成功编译出 SQL 时输出。"
  },
  outcome: {
    label: "结果",
    format: "ok|denied|error",
    description: "本次工具调用的执行结果。",
    trigger: "每条 access_log 行均输出。"
  },
  error_detail: {
    label: "错误详情",
    format: "JSON string|string|null",
    description: "脱敏后的错误详情。",
    trigger: "调用失败或被拒且存在错误上下文时输出。"
  },
  duration_ms: {
    label: "耗时",
    format: "integer milliseconds",
    description: "本次调用服务端记录的耗时。",
    trigger: "每条 access_log 行均输出。"
  },
  response_bytes: {
    label: "响应字节数",
    format: "integer|null",
    description: "响应体大小。",
    trigger: "调用返回响应且服务端可统计大小时输出。"
  },
  response_row_count: {
    label: "响应行数",
    format: "integer|null",
    description: "数据查询响应行数。",
    trigger: "数据查询工具返回结构化行结果时输出。"
  },
  response_column_count: {
    label: "响应列数",
    format: "integer|null",
    description: "数据查询响应列数。",
    trigger: "数据查询工具返回结构化列结果时输出。"
  },
  response_truncated: {
    label: "响应是否截断",
    format: "0|1|null",
    description: "响应是否被服务端截断。",
    trigger: "响应截断状态可判定时输出。"
  },
  request_id: {
    label: "请求 ID",
    format: "string",
    description: "服务端请求 ID，用于日志串联。",
    trigger: "每条 access_log 行均输出。"
  },
  trace_id: {
    label: "Trace ID",
    format: "string|null",
    description: "跨组件追踪 ID。",
    trigger: "请求上下文存在 trace_id 时输出。"
  },
  role_ids: {
    label: "Role",
    format: "JSON string|null",
    description: "本次调用生效的 Role ID 列表。",
    trigger: "鉴权成功并完成 Role 解析时输出。"
  },
  permission_snapshot_hash: {
    label: "权限快照哈希",
    format: "sha256|null",
    description: "本次调用使用的权限快照哈希。",
    trigger: "权限裁决保存快照时输出。"
  },
  effective_tables_count: {
    label: "生效表数",
    format: "integer|null",
    description: "本次权限边界中生效的数据表数量。",
    trigger: "权限裁决可计算表范围时输出。"
  },
  decision_reason: {
    label: "裁决原因",
    format: "string|null",
    description: "访问允许、拒绝或过滤的机器原因码。",
    trigger: "权限裁决链路产出原因码时输出。"
  },
  policy_version: {
    label: "策略版本",
    format: "string|null",
    description: "参与本次裁决的策略版本。",
    trigger: "权限策略编译结果可提供版本时输出。"
  },
  capability_digest: {
    label: "能力摘要",
    format: "sha256|null",
    description: "Agent 可用能力边界的摘要。",
    trigger: "权限策略编译结果可提供能力摘要时输出。"
  },
  skill_uri: {
    label: "Skill URI",
    format: "string|null",
    description: "当前裁决对应的完整 Skill URI。",
    trigger: "访问单个 Skill 或记录 Skill 裁决证据时输出。"
  },
  skill_version: {
    label: "Skill 语义版本",
    format: "string|null",
    description: "访问时 frontmatter 声明的 Skill 版本。",
    trigger: "访问单个 Skill 时输出。"
  },
  skill_file_version: {
    label: "Skill 文件版本",
    format: "sha256|null",
    description: "访问时 Skill 入口文件的 SHA-256 摘要。",
    trigger: "访问单个 Skill 时输出。"
  },
  skill_action: {
    label: "Skill 动作",
    format: "discover|read|null",
    description: "Skill 裁决的发现或读取动作。",
    trigger: "Skill 目录、检索或正文读取链路输出。"
  },
  skill_roles_allowed: {
    label: "可访问角色快照",
    format: "JSON string|null",
    description: "访问时 Skill 的 roles_allowed 集合。",
    trigger: "访问单个 Skill 时输出。"
  },
  matched_role_id: {
    label: "命中 Role ID",
    format: "string|null",
    description: "同时满足对象授权与通道能力的 Role ID。",
    trigger: "Skill 裁决允许且存在闭合 Role 时输出。"
  },
  reported_client: {
    label: "自报客户端",
    format: "string|null",
    description: "MCP initialize 的 clientInfo.name。客户端列改用已知产品名时，这里保留原来的自报名。",
    trigger: "握手带了 clientInfo.name 时输出。"
  },
  reported_client_version: {
    label: "自报客户端版本",
    format: "string|null",
    description: "MCP initialize 的 clientInfo.version。与自报客户端成对。",
    trigger: "握手带了 clientInfo.version 时输出。"
  },
  // REQ-030-035／P1-14 — 预算复盘扁平列（从 args_summary.budgetSnapshot 抽取）
  budget_event_kind: {
    label: "预算事件种类",
    format: "enum {budget_stop, continuation_rollover}|空",
    description: "budget_stop＝预算终止停机行；continuation_rollover＝续查换窗生效行（快照为换窗前读数）。",
    trigger: "args_summary 含 budgetSnapshot 时输出；非事件行为空。"
  },
  budget_exhausted_by: {
    label: "预算耗尽维度",
    format: "enum {calls, busy, wall, both}|空",
    description: "与运行时 classifyExhaustion 同源：次数／忙时／墙钟／同时。",
    trigger: "预算复盘事件行输出。"
  },
  budget_calls: {
    label: "预算窗口调用数",
    format: "integer|空",
    description: "该事件所涉窗口内的数据工具调用次数。",
    trigger: "预算复盘事件行输出。"
  },
  budget_busy_ms: {
    label: "预算窗口忙时毫秒",
    format: "integer|空",
    description: "该事件所涉窗口已结算忙时（settled）。",
    trigger: "预算复盘事件行输出。"
  },
  budget_elapsed_ms: {
    label: "预算窗口墙钟毫秒",
    format: "integer|空",
    description: "elapsed 模式下该窗口墙钟流逝；settled 下为空。",
    trigger: "wallMode=elapsed 的预算复盘事件行输出。"
  },
  budget_attempts: {
    label: "问询累计尝试次数",
    format: "integer|空",
    description: "问询级累计准入次数（跨窗）。",
    trigger: "预算复盘事件行输出。"
  },
  budget_max_calls: {
    label: "预算次数上限",
    format: "integer|空",
    description: "写入时的 QUESTION_BUDGET_MAX_CALLS 常量。",
    trigger: "预算复盘事件行输出。"
  },
  budget_max_busy_ms: {
    label: "预算忙时上限毫秒",
    format: "integer|空",
    description: "写入时的 QUESTION_BUDGET_MAX_BUSY_MS 常量。",
    trigger: "预算复盘事件行输出。"
  },
  budget_max_wall_ms: {
    label: "预算墙钟上限毫秒",
    format: "integer|空",
    description: "写入时的 QUESTION_BUDGET_MAX_WALL_MS 常量。",
    trigger: "预算复盘事件行输出。"
  },
  budget_wall_mode: {
    label: "预算墙钟模式",
    format: "enum {settled, elapsed}|空",
    description: "写入时的墙钟判定模式。",
    trigger: "预算复盘事件行输出。"
  },
  budget_window_id: {
    label: "预算窗口 ID",
    format: "integer|空",
    description: "该事件所涉窗口编号。",
    trigger: "预算复盘事件行输出。"
  },
  budget_continuations: {
    label: "已用续查次数",
    format: "integer|空",
    description: "快照瞬间已消耗的续查次数（换窗前为旧窗读数）。",
    trigger: "预算复盘事件行输出。"
  }
};

function budgetRetrospectiveCsvCells(argsSummaryRaw: string | null): string[] {
  let snap: Record<string, unknown> | undefined;
  if (argsSummaryRaw) {
    try {
      const args = JSON.parse(argsSummaryRaw) as Record<string, unknown>;
      if (args.budgetSnapshot && typeof args.budgetSnapshot === "object" && args.budgetSnapshot !== null) {
        snap = args.budgetSnapshot as Record<string, unknown>;
      }
    } catch {
      snap = undefined;
    }
  }
  if (!snap) return BUDGET_RETROSPECTIVE_CSV_HEADERS.map(() => "");
  return [
    csvCell(typeof snap.eventKind === "string" ? snap.eventKind : null),
    csvCell(typeof snap.exhaustedBy === "string" ? snap.exhaustedBy : null),
    snap.calls == null ? "" : String(snap.calls),
    snap.busyMs == null ? "" : String(snap.busyMs),
    snap.elapsedMs == null ? "" : String(snap.elapsedMs),
    snap.attempts == null ? "" : String(snap.attempts),
    snap.maxCalls == null ? "" : String(snap.maxCalls),
    snap.maxBusyMs == null ? "" : String(snap.maxBusyMs),
    snap.maxWallMs == null ? "" : String(snap.maxWallMs),
    csvCell(typeof snap.wallMode === "string" ? snap.wallMode : null),
    snap.windowId == null ? "" : String(snap.windowId),
    snap.continuations == null ? "" : String(snap.continuations)
  ];
}

export function renderAccessLogCsv(rows: QueryRow[]): string {
  const lines = [
    ACCESS_LOG_CSV_HEADERS.join(","),
    ...rows.map((row) => {
      const shown = presentStoredClient(row);
      return [
        row.id,
        csvCell(row.ts),
        csvCell(formatAuditLocalTimestamp(row.ts)),
        csvCell(row.user_id),
        csvCell(row.token_label),
        csvCell(row.token_hash_prefix),
        csvCell(row.lucy_session_id),
        row.inquiry_no ?? "",
        csvCell(row.lucy_turn_id),
        csvCell(row.inferred_turn_id ?? null),
        csvCell(row.turn_attribution_mode),
        csvCell(row.turn_attribution_confidence),
        csvCell(row.turn_attribution_reason),
        csvCell(row.lucy_platform),
        csvCell(shown.client ?? ""),
        csvCell(shown.clientVersion ?? ""),
        csvCell(row.client_ip),
        csvCell(row.user_agent),
        csvCell(row.device_name),
        csvCell(accessGradeLabelZh(accessGrade(row.tool))),
        csvCell(row.tool),
        ...(() => {
          let args: Record<string, unknown> | undefined;
          if (row.args_summary) {
            try {
              args = redactSensitive(JSON.parse(row.args_summary)) as Record<string, unknown>;
            } catch {
              args = undefined;
            }
          }
          const tables = row.tables ? (JSON.parse(row.tables) as string[]) : undefined;
          const story = buildCallStoryLine({
            tool: row.tool,
            accessGrade: accessGrade(row.tool),
            tables,
            argsSummary: args,
            outcome: row.outcome,
            decisionReason: row.decision_reason,
            errorDetail: row.error_detail ? redactJsonString(row.error_detail) : undefined,
            responseRowCount: row.response_row_count
          });
          return [csvCell(story.action), csvCell(story.intent), csvCell(story.resultSummary)];
        })(),
        csvCell(row.tables),
        csvCell(redactJsonString(row.args_summary)),
        csvCell(row.query_hash),
        row.query_length ?? "",
        csvCell(row.query_operation),
        csvCell(redactGeneratedSqlForAudit(row.query_preview, (() => {
          try { return row.args_summary ? JSON.parse(row.args_summary) : undefined; } catch { return undefined; }
        })()) ?? null),
        csvCell(redactGeneratedSqlForAudit(row.generated_sql, (() => {
          try { return row.args_summary ? JSON.parse(row.args_summary) : undefined; } catch { return undefined; }
        })()) ?? null),
        csvCell(row.outcome),
        csvCell(redactJsonString(row.error_detail)),
        row.duration_ms,
        row.response_bytes ?? "",
        row.response_row_count ?? "",
        row.response_column_count ?? "",
        row.response_truncated === null ? "" : row.response_truncated,
        csvCell(row.request_id),
        csvCell(row.trace_id),
        csvCell(row.role_ids),
        csvCell(row.permission_snapshot_hash),
        row.effective_tables_count ?? "",
        csvCell(row.decision_reason),
        csvCell(row.policy_version),
        csvCell(row.capability_digest),
        csvCell(row.skill_uri),
        csvCell(row.skill_version),
        csvCell(row.skill_file_version),
        csvCell(row.skill_action),
        csvCell(row.skill_roles_allowed),
        csvCell(row.matched_role_id),
        csvCell(shown.reportedClient ?? ""),
        csvCell(shown.reportedClientVersion ?? ""),
        // ─── Lucy v0.25 / L25-09（B27）：八桶主状态与规则版本 ─────────────────
        // 与 API 汇总、v2 导出**同源同函数**（`readPrimaryStatus`）。
        csvCell(readPrimaryStatus(row as { primary_status?: string | null; outcome?: string | null })),
        csvCell(row.derivation_version),
        csvCell(row.delivery_status),
        csvCell(row.null_reason),
        csvCell(row.legacy_outcome),
        csvCell(row.digest_kind),
        csvCell(row.preview_version),
        csvCell(row.ingress_event_id),
        csvCell(row.endpoint_id),
        row.ledger_seq ?? "",
        csvCell(row.error_category),
        ...budgetRetrospectiveCsvCells(row.args_summary)
      ].join(",")
    })
  ];
  return lines.join("\n");
}

/** Same text as `renderAccessLogCsv`, rendered in slices that yield to the event loop. */
export async function renderAccessLogCsvYielding(rows: QueryRow[]): Promise<string> {
  const header = ACCESS_LOG_CSV_HEADERS.join(",");
  const bodies = await mapSlicesYielding(rows, (slice) => [renderAccessLogCsv(slice).slice(header.length + 1)]);
  return [header, ...bodies].join("\n");
}

function filterSnapshotForManifest(
  q: AccessLogFilterQuery & { includeProtocol?: string },
  includeProtocol: boolean
): Record<string, unknown> {
  return {
    user: q.user ?? null,
    tokenHashPrefix: q.tokenHashPrefix ?? null,
    tool: q.tool ?? null,
    toolMode: q.toolMode ?? null,
    outcome: q.outcome ?? null,
    since: q.since ?? null,
    until: q.until ?? null,
    tableSearch: q.tableSearch ?? null,
    sessionId: q.sessionId ?? null,
    turnId: q.turnId ?? null,
    eventId: q.eventId ?? null,
    key: q.key ?? null,
    platform: q.platform ?? null,
    callSource: q.callSource ?? null,
    clientIp: q.clientIp ?? null,
    deviceName: q.deviceName ?? null,
    includeProtocol,
    accessGrade: q.accessGrade ?? null
  };
}

function packFilenameStamp(now = new Date()): string {
  const iso = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const hex = createHash("sha256").update(`${iso}:${Math.random()}`).digest("hex").slice(0, 8);
  return `audit-pack-${iso}-${hex}.zip`;
}

/**
 * B27 / E-12 — 汇总主状态八桶。
 *
 * 旧 `outcomeSummary` 只有 3 桶（ok / denied / error），`budget_stop` 被**完全
 * 丢弃**（F01 的根因）。现在：
 *   - `outcomeSummary` 保留为**旧直方图**（前端在用，不改形状）；
 *   - `primaryStatusSummary` 是八桶主状态汇总（`budget_stopped` 不再丢失）。
 *
 * 八桶互斥且闭合：各桶之和 == 集合总数。
 */
interface TurnOutcomeSummary {
  ok: number;
  denied: number;
  error: number;
  budgetStop: number;
}

/** 八桶主状态汇总（读路径与 API / CSV / v2 导出同源）。 */
type PrimaryStatusSummary = Record<PrimaryStatus, number>;

interface TurnEntry {
  id: string;
  source: "inferred" | "reported";
  inquiryNo?: number;
  correlationKey?: string;
  inquiryKind?: InquiryKind;
  questionSource?: string;
  userId: string;
  client?: string;
  reportedClient?: string;
  reportedClientVersion?: string;
  sessionId?: string;
  startedAt: string;
  endedAt: string;
  /** Calls that touched a physical table or were denied with table_forbidden. */
  businessCallCount: number;
  /** All non-protocol calls linked to this turn (ok + denied + error). */
  linkedCallCount: number;
  questionSummary?: string;
  questionPreview?: string;
  /** REQ-0218 D1/D9/D12/D15 — persisted inquiry capture metadata (legacy rows absent). */
  capturePath?: "begin" | "param";
  questionTruncated?: boolean;
  questionOriginalLength?: number;
  questionScrubHits?: number;
  questionTextSuppressed?: boolean;
  prevInquiryId?: string;
  prevInquiryNo?: number;
  relation?: string;
  followUpOf?: string;
  inquiryAccessClass?: string;
  /** REQ-0218 D15 / v1.4 — immutable creation-time class snapshot. */
  inquiryBaseAccessClass?: string;
  confidence: string;
  tools: string[];
  sources: Array<{ connectionId?: string; schema?: string; sourceName?: string; physicalTable: string }>;
  turnSpanMs?: number;
  totalCallDurationMs?: number;
  maxCallDurationMs?: number;
  slowCallCount?: number;
  outcomeSummary?: TurnOutcomeSummary;
  /** B27：八桶主状态汇总（`budget_stopped` 不再被丢弃）。 */
  primaryStatusSummary?: PrimaryStatusSummary;
}

type TurnFilterQuery = {
  user?: string;
  since?: string;
  until?: string;
  source?: string;
  turnId?: string;
  tableSearch?: string;
  outcome?: string;
  /** REQ-0378 F05 — turn tool filter (matched calls) + mode. */
  tool?: string;
  toolMode?: string;
  /** REQ-0378 R2-04 — explicit tool modes conflict with includeAuthFailures=1. */
  includeAuthFailures?: string;
  /** REQ-0378 S5 — optional channel narrowing (`mcp` | `all`). */
  channel?: string;
  q?: string;
  inquiryKind?: string;
  lookbackHours?: string;
  hours?: string;
  bom?: string;
};

type TurnListResult = {
  total: number;
  entries: TurnEntry[];
  /** REQ-0153: page-sized fact-enrich count; the route strips it before serializing (probe header only). */
  enrichedTurnCount?: number;
  kindCounts: {
    real: number;
    unreportedQuery: number;
    sessionVisit: number;
  };
  summary: {
    reportedCount: number;
    inferredCount: number;
    reportedShare: number;
  };
  referenceLatency: {
    windowHours: 1 | 24 | 168 | 720;
    p95Ms: number;
    totalCallsInWindow: number;
    slowCallsInFilter: number;
  };
};

function sinceIsoFromHours(hours: number): string {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
}

function parseWindowHours(raw: string | undefined): 1 | 24 | 168 | 720 {
  if (raw === "1") return 1;
  if (raw === "24") return 24;
  if (raw === "720") return 720;
  return 168;
}

/** True p95 over all window rows — same algorithm as governance-observability. */
function queryP95LatencyMs(database: Database.Database, hours: number): number {
  const since = sinceIsoFromHours(hours);
  const countRow = database.prepare(`SELECT COUNT(*) AS count FROM access_log WHERE ts >= ?`).get(since) as { count: number };
  const count = countRow?.count ?? 0;
  if (count <= 0) return 0;
  const offset = Math.min(count - 1, Math.ceil(count * 0.95) - 1);
  const row = database
    .prepare(`SELECT duration_ms FROM access_log WHERE ts >= ? ORDER BY duration_ms ASC LIMIT 1 OFFSET ?`)
    .get(since, offset) as { duration_ms: number } | undefined;
  return row?.duration_ms ?? 0;
}

function turnSpanMs(startedAt: string, endedAt: string): number {
  return Math.max(0, new Date(endedAt).getTime() - new Date(startedAt).getTime());
}

type AccessFact = {
  id: number;
  ts: string;
  tool: string;
  outcome: string;
  primary_status: string | null;
  duration_ms: number;
  tables: string | null;
  decision_reason: string | null;
  client: string | null;
  client_version: string | null;
  user_agent: string | null;
  reported_client: string | null;
  reported_client_version: string | null;
};

function emptyTurnMetrics(): {
  totalCallDurationMs: number;
  maxCallDurationMs: number;
  slowCallCount: number;
  outcomeSummary: TurnOutcomeSummary;
  primaryStatusSummary: PrimaryStatusSummary;
} {
  return {
    totalCallDurationMs: 0,
    maxCallDurationMs: 0,
    slowCallCount: 0,
    outcomeSummary: { ok: 0, denied: 0, error: 0, budgetStop: 0 },
    primaryStatusSummary: emptyPrimaryStatusCounts() as PrimaryStatusSummary
  };
}

function metricsFromRows(
  rows: Array<{ outcome: string; primary_status: string | null; duration_ms: number }>,
  p95Ms: number
): ReturnType<typeof emptyTurnMetrics> {
  if (rows.length === 0) return emptyTurnMetrics();
  let totalCallDurationMs = 0;
  let maxCallDurationMs = 0;
  let slowCallCount = 0;
  const outcomeSummary: TurnOutcomeSummary = { ok: 0, denied: 0, error: 0, budgetStop: 0 };
  for (const row of rows) {
    totalCallDurationMs += row.duration_ms;
    maxCallDurationMs = Math.max(maxCallDurationMs, row.duration_ms);
    if (p95Ms > 0 && row.duration_ms > p95Ms) slowCallCount += 1;
    if (row.outcome === "ok") outcomeSummary.ok += 1;
    else if (row.outcome === "denied") outcomeSummary.denied += 1;
    else if (row.outcome === "error") outcomeSummary.error += 1;
    else if (row.outcome === "budget_stop") outcomeSummary.budgetStop += 1;
  }
  // B27：八桶计数与列表 / CSV / v2 导出**同源同函数**。
  const primaryStatusSummary = countPrimaryStatuses(rows).counts as PrimaryStatusSummary;
  return { totalCallDurationMs, maxCallDurationMs, slowCallCount, outcomeSummary, primaryStatusSummary };
}

function loadAccessLogMetrics(
  database: Database.Database,
  accessLogIds: number[],
  p95Ms: number
): ReturnType<typeof emptyTurnMetrics> {
  if (accessLogIds.length === 0) return emptyTurnMetrics();
  const placeholders = accessLogIds.map(() => "?").join(",");
  const rows = database
    .prepare(
      `SELECT outcome, primary_status, duration_ms FROM access_log WHERE id IN (${placeholders})`
    )
    .all(...accessLogIds) as Array<{
    outcome: string;
    primary_status: string | null;
    duration_ms: number;
  }>;
  return metricsFromRows(rows, p95Ms);
}

const TABLE_FORBIDDEN_PREFIX = "table_forbidden:";

function parseTableForbiddenPhysicalTable(decisionReason: string | null | undefined): string | null {
  if (!decisionReason || !decisionReason.startsWith(TABLE_FORBIDDEN_PREFIX)) return null;
  const rest = decisionReason.slice(TABLE_FORBIDDEN_PREFIX.length).trim();
  if (!rest) return null;
  return rest.split(";")[0]?.trim() || null;
}

/** Tool-call count + denied tables from table_forbidden reasons. */
function toolStatsFromRows(
  rows: Array<{ tables: string | null; decision_reason: string | null }>
): { toolCallCount: number; forbiddenTables: string[] } {
  if (rows.length === 0) return { toolCallCount: 0, forbiddenTables: [] };
  let toolCallCount = 0;
  const forbiddenTables: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const forbidden = parseTableForbiddenPhysicalTable(row.decision_reason);
    const hasTables = Boolean(row.tables && row.tables.trim() && row.tables !== "null" && row.tables !== "[]");
    if (hasTables || forbidden) toolCallCount += 1;
    if (forbidden && !seen.has(forbidden)) {
      seen.add(forbidden);
      forbiddenTables.push(forbidden);
    }
  }
  return { toolCallCount, forbiddenTables };
}

function loadTurnToolCallStats(
  database: Database.Database,
  accessLogIds: number[]
): { toolCallCount: number; forbiddenTables: string[] } {
  if (accessLogIds.length === 0) return { toolCallCount: 0, forbiddenTables: [] };
  const placeholders = accessLogIds.map(() => "?").join(",");
  const rows = database
    .prepare(`SELECT tables, decision_reason FROM access_log WHERE id IN (${placeholders})`)
    .all(...accessLogIds) as Array<{ tables: string | null; decision_reason: string | null }>;
  return toolStatsFromRows(rows);
}

/**
 * Lucy v0.25 / P0-4 §3.4 (E5): a source is identified by the full
 * connection / schema / table triple. Two connections may legitimately expose
 * the same `schema.table`, so deduplicating on `physicalTable` alone merged
 * two distinct tables into one row and hid the difference from the reader.
 * The fallback triple uses `unknown` for the parts a row cannot supply, which
 * keeps the key unambiguous without inventing a connection.
 */
function sourceIdentityKey(source: {
  connectionId?: string;
  schema?: string;
  sourceName?: string;
  physicalTable: string;
}): string {
  const connection = source.connectionId ?? "unknown";
  const schema = source.schema ?? "unknown";
  const table = source.sourceName ?? source.physicalTable;
  return `${connection}.${schema}.${table}`;
}

function mergeTurnSources(
  existing: TurnEntry["sources"],
  forbiddenTables: string[]
): TurnEntry["sources"] {
  if (forbiddenTables.length === 0) return existing;
  const seen = new Set(existing.map(sourceIdentityKey));
  const merged = [...existing];
  for (const physicalTable of forbiddenTables) {
    const key = sourceIdentityKey({ physicalTable });
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push({ physicalTable });
  }
  return merged;
}

/** Fill inferred_turn_id only when lucy_turn_id is empty (read-time join; never rewrite access_log). */
function attachInferredTurnIds(database: Database.Database, rows: QueryRow[]): QueryRow[] {
  const needIds = rows.filter((row) => !row.lucy_turn_id).map((row) => row.id);
  if (needIds.length === 0) {
    return rows.map((row) => ({ ...row, inferred_turn_id: null }));
  }
  const map = new Map<number, string>();
  for (const chunk of chunksOf(needIds)) {
    const placeholders = chunk.map(() => "?").join(",");
    const links = database
      .prepare(
        `SELECT access_log_id, inferred_turn_id FROM inferred_turn_access_logs
         WHERE access_log_id IN (${placeholders})`
      )
      .all(...chunk) as Array<{ access_log_id: number; inferred_turn_id: string }>;
    for (const link of links) {
      if (!map.has(link.access_log_id)) map.set(link.access_log_id, link.inferred_turn_id);
    }
  }
  return rows.map((row) => ({
    ...row,
    inferred_turn_id: row.lucy_turn_id ? null : (map.get(row.id) ?? null)
  }));
}

/** Read-time inquiry serial. Does not write access_log. Unlinked calls stay empty. */
function attachInquiryNumbers(database: Database.Database, rows: QueryRow[]): QueryRow[] {
  ensureInquirySerialSchema(database);
  const keys = new Set<string>();
  for (const row of rows) {
    const key = row.lucy_turn_id || row.inferred_turn_id;
    if (key) keys.add(key);
  }
  const serials = new Map<string, number>();
  for (const chunk of chunksOf([...keys])) {
    if (chunk.length === 0) continue;
    const placeholders = chunk.map(() => "?").join(",");
    const found = database.prepare(`
      SELECT correlation_key, inquiry_no FROM inquiry_correlation_serial
      WHERE correlation_key IN (${placeholders})
    `).all(...chunk) as Array<{ correlation_key: string; inquiry_no: number }>;
    for (const row of found) serials.set(row.correlation_key, row.inquiry_no);
  }
  return rows.map((row) => {
    const key = row.lucy_turn_id || row.inferred_turn_id || "";
    return { ...row, inquiry_no: key ? (serials.get(key) ?? null) : null };
  });
}

export function presentCallRows(database: Database.Database, rows: QueryRow[]): QueryRow[] {
  return attachInquiryNumbers(database, attachInferredTurnIds(database, rows)).map((row) => {
    if (!row || typeof row !== "object" || !("cost_capture_json" in row)) return row;
    const { cost_capture_json: _costCaptureJson, ...rest } = row as QueryRow & { cost_capture_json?: unknown };
    return rest as QueryRow;
  });
}

/** Same rows as `presentCallRows`, built in slices that yield to the event loop (P1-32 / P1-33). */
export function presentCallRowsYielding(database: Database.Database, rows: QueryRow[]): Promise<QueryRow[]> {
  return mapSlicesYielding(rows, (slice) => presentCallRows(database, slice));
}

/** Spec 173: evidence packs include handshake rows already linked to the exported inquiries. */
async function linkedHandshakeRows(
  database: Database.Database,
  rows: QueryRow[]
): Promise<QueryRow[]> {
  const present = new Set(rows.map((row) => row.id));
  const turnIds = new Set<string>();
  for (const row of rows) {
    if (row.lucy_turn_id) turnIds.add(row.lucy_turn_id);
    if (row.inferred_turn_id) turnIds.add(row.inferred_turn_id);
  }
  return loadLinkedHandshakeRowsByTurnIds(database, turnIds, present);
}

/**
 * REQ-0314 T8/PR2: chunked, yielding, indexed linked-handshake lookup for
 * streaming exports. Chunk size 200 with a macrotask yield keeps each
 * synchronous slice well under the liveness budget; both queries are plain
 * indexed lookups (never `SCAN access_log`).
 */
async function loadLinkedHandshakeRowsByTurnIds(
  database: Database.Database,
  turnIds: Iterable<string>,
  present: ReadonlySet<number>
): Promise<QueryRow[]> {
  const ids = [...turnIds];
  if (ids.length === 0) return [];
  const seen = new Set<number>();
  const extra: QueryRow[] = [];
  const directStmt = database.prepare(LINKED_HANDSHAKE_TURN_QUERY_SQL);
  const inferredStmt = database.prepare(LINKED_HANDSHAKE_INFERRED_QUERY_SQL);
  for (const chunk of chunksOf(ids, 200)) {
    const payload = JSON.stringify(chunk);
    const direct = directStmt.all(payload) as QueryRow[];
    for (const row of direct) {
      if (present.has(row.id) || seen.has(row.id)) continue;
      seen.add(row.id);
      extra.push(row);
    }
    await yieldToEventLoop();
    const inferred = inferredStmt.all(payload) as QueryRow[];
    for (const row of inferred) {
      if (present.has(row.id) || seen.has(row.id)) continue;
      seen.add(row.id);
      extra.push(row);
    }
    await yieldToEventLoop();
  }
  return extra;
}

/**
 * REQ-0314 T8: stream a finalized temp ZIP file to the HTTP response and
 * guarantee temp-file cleanup on end/close/error/client abort.
 */
function sendTempZipStream(
  reply: {
    send: (payload: unknown) => unknown;
    raw?: { once?: (event: string, listener: () => void) => unknown; destroyed?: boolean };
  },
  tmpPath: string
): unknown {
  let cleaned = false;
  const cleanup = (): void => {
    if (cleaned) return;
    cleaned = true;
    void unlink(tmpPath).catch(() => undefined);
  };
  const stream = createReadStream(tmpPath);
  stream.once("end", cleanup);
  stream.once("close", cleanup);
  stream.once("error", cleanup);
  reply.raw?.once?.("close", cleanup);
  // Client already disconnected while the pack was being built: drop it now.
  if (reply.raw?.destroyed) {
    stream.destroy();
    cleanup();
    return undefined;
  }
  try {
    return reply.send(stream);
  } catch (error) {
    stream.destroy();
    cleanup();
    throw error;
  }
}

function listTurnAccessLogIds(database: Database.Database, entry: TurnEntry): number[] {
  if (entry.source === "inferred") {
    const links = database
      .prepare(`SELECT access_log_id FROM inferred_turn_access_logs WHERE inferred_turn_id = ?`)
      .all(entry.id) as Array<{ access_log_id: number }>;
    return links.map((link) => link.access_log_id);
  }
  const rows = database
    .prepare(`SELECT id FROM access_log WHERE lucy_turn_id = ? ORDER BY ts ASC`)
    .all(entry.id) as Array<{ id: number }>;
  return rows.map((row) => row.id);
}

function displayedTurnIdentity(
  database: Database.Database,
  accessLogIds: number[],
  fallback: { client?: string; questionSummary?: string }
): Pick<TurnEntry, "client" | "reportedClient" | "reportedClientVersion" | "questionSummary"> {
  let source: Parameters<typeof presentStoredClient>[0] = { client: fallback.client };
  if (accessLogIds.length > 0) {
    const row = database.prepare(`
      SELECT client, client_version, user_agent, reported_client, reported_client_version
      FROM access_log
      WHERE id IN (${accessLogIds.map(() => "?").join(",")})
      ORDER BY CASE WHEN tool = 'initialize' THEN 0 ELSE 1 END, ts ASC
      LIMIT 1
    `).get(...accessLogIds) as {
      client: string | null;
      client_version: string | null;
      user_agent: string | null;
      reported_client: string | null;
      reported_client_version: string | null;
    } | undefined;
    if (row) source = row;
  }
  const shown: ResolvedClientIdentity = presentStoredClient(source);
  const client = shown.client ?? fallback.client;
  const questionSummary = fallback.questionSummary?.startsWith(SESSION_VISIT_SUMMARY_PREFIX)
    ? sessionVisitSummary(client)
    : fallback.questionSummary;
  return {
    client,
    reportedClient: shown.reportedClient,
    reportedClientVersion: shown.reportedClientVersion,
    questionSummary
  };
}

function identityFromFacts(
  rows: AccessFact[],
  fallback: { client?: string; questionSummary?: string }
): Pick<TurnEntry, "client" | "reportedClient" | "reportedClientVersion" | "questionSummary"> {
  const sorted = [...rows].sort((a, b) => {
    const rank = (tool: string) => (tool === "initialize" ? 0 : 1);
    const byTool = rank(a.tool) - rank(b.tool);
    if (byTool !== 0) return byTool;
    if (a.ts < b.ts) return -1;
    if (a.ts > b.ts) return 1;
    return a.id - b.id;
  });
  const row = sorted[0];
  const shown: ResolvedClientIdentity = presentStoredClient(row ?? { client: fallback.client });
  const client = shown.client ?? fallback.client;
  const questionSummary = fallback.questionSummary?.startsWith(SESSION_VISIT_SUMMARY_PREFIX)
    ? sessionVisitSummary(client)
    : fallback.questionSummary;
  return {
    client,
    reportedClient: shown.reportedClient,
    reportedClientVersion: shown.reportedClientVersion,
    questionSummary
  };
}

function enrichTurnEntry(
  database: Database.Database,
  entry: TurnEntry,
  p95Ms: number,
  facts?: AccessFact[]
): TurnEntry {
  if (!facts) {
    const accessLogIds = listTurnAccessLogIds(database, entry);
    const metrics = loadAccessLogMetrics(database, accessLogIds, p95Ms);
    const { toolCallCount, forbiddenTables } = loadTurnToolCallStats(database, accessLogIds);
    const linkedCallCount = accessLogIds.length;
    const businessCallCount = entry.source === "reported" ? linkedCallCount : toolCallCount;
    const identity = displayedTurnIdentity(database, accessLogIds, entry);
    return {
      ...entry,
      ...identity,
      businessCallCount,
      linkedCallCount,
      sources: mergeTurnSources(entry.sources, forbiddenTables),
      turnSpanMs: turnSpanMs(entry.startedAt, entry.endedAt),
      ...metrics
    };
  }
  const metrics = metricsFromRows(facts, p95Ms);
  const { toolCallCount, forbiddenTables } = toolStatsFromRows(facts);
  const linkedCallCount = facts.length;
  // Reported turns already count every linked non-protocol call as a tool call.
  // Inferred turns: tool call = touched table OR table_forbidden deny.
  const businessCallCount = entry.source === "reported" ? linkedCallCount : toolCallCount;
  const identity = identityFromFacts(facts, entry);
  return {
    ...entry,
    ...identity,
    businessCallCount,
    linkedCallCount,
    sources: mergeTurnSources(entry.sources, forbiddenTables),
    turnSpanMs: turnSpanMs(entry.startedAt, entry.endedAt),
    ...metrics
  };
}

function countSlowCallsForFilter(
  database: Database.Database,
  since: string | null,
  p95Ms: number,
  user: string | null
): number {
  if (p95Ms <= 0) return 0;
  const conditions = ["ts >= ?", "duration_ms > ?"];
  const params: Array<string | number> = [since ?? sinceIsoFromHours(168), p95Ms];
  if (user) {
    conditions.push("user_id = ?");
    params.push(user);
  }
  const row = database
    .prepare(`SELECT COUNT(*) AS cnt FROM access_log WHERE ${conditions.join(" AND ")}`)
    .get(...params) as { cnt: number };
  return row?.cnt ?? 0;
}

function matchesTurnIdFilter(entry: { id: string; inquiryNo?: number | null }, raw: string): boolean {
  if (!raw) return true;
  if (/^\d+$/.test(raw)) return entry.inquiryNo === Number(raw);
  if (raw.includes("lucy_") || raw.includes("inf_")) return entry.id === raw;
  return entry.id.toLowerCase().includes(raw.toLowerCase());
}

/**
 * Shared list ordering: started_at DESC with a deterministic id tie-breaker.
 * REQ-0153 review: index-backed SQL may return equal-timestamp rows in varying
 * order across runs, which would duplicate/skip rows across offset pages.
 */
function compareTurnsByStartedDesc(
  a: { startedAt: string; id: string },
  b: { startedAt: string; id: string }
): number {
  if (a.startedAt < b.startedAt) return 1;
  if (a.startedAt > b.startedAt) return -1;
  if (a.id < b.id) return 1;
  if (a.id > b.id) return -1;
  return 0;
}

/** REQ-0153: p95 needs a full window duration sort per call; cache it briefly within one request burst. */
const TURN_P95_CACHE_TTL_MS = 30_000;
// WeakMap keyed by the db instance: a db switch (or per-test db) starts a fresh cache without a reset hook.
const turnP95Cache = new WeakMap<Database.Database, Map<string, { value: number; at: number }>>();
function queryP95LatencyMsCached(database: Database.Database, windowHours: 1 | 24 | 168 | 720): number {
  let perDb = turnP95Cache.get(database);
  if (!perDb) {
    perDb = new Map();
    turnP95Cache.set(database, perDb);
  }
  const key = String(windowHours);
  const cached = perDb.get(key);
  const now = Date.now();
  if (cached && now - cached.at < TURN_P95_CACHE_TTL_MS) return cached.value;
  const value = queryP95LatencyMs(database, windowHours);
  perDb.set(key, { value, at: now });
  return value;
}

const TURN_P95_WORKER_KIND = "turn-latency-p95" as const;

/**
 * REQ-0314 PR2 R5 — async p95 for file-backed audit DBs.
 *
 * `queryP95LatencyMs` sorts the whole window's `duration_ms` (250k rows for
 * `hours=720`), which blocked the event loop for ~4.7 s during turns CSV /
 * inquiry-pack exports (ASPG-10 livez P99 459.8 ms). File-backed DBs run the
 * identical nearest-rank query inside the warm read-only governance worker
 * (same 30 s cache); `:memory:` fixtures and worker failures use the
 * in-process query.
 */
async function queryP95LatencyMsAsync(
  database: Database.Database,
  windowHours: 1 | 24 | 168 | 720
): Promise<number> {
  let perDb = turnP95Cache.get(database);
  if (!perDb) {
    perDb = new Map();
    turnP95Cache.set(database, perDb);
  }
  const key = String(windowHours);
  const cached = perDb.get(key);
  if (cached && Date.now() - cached.at < TURN_P95_CACHE_TTL_MS) return cached.value;
  const rawPath = (database as unknown as { name?: unknown }).name;
  const dbPath = typeof rawPath === "string" ? rawPath : "";
  const isMemoryDb =
    !dbPath || dbPath === ":memory:" || Boolean((database as unknown as { memory?: unknown }).memory);
  if (!isMemoryDb) {
    try {
      const nowIso = new Date().toISOString();
      const output = await withHeavyWorkPermit({
        class: "audit_summary",
        identity: "audit-turn-p95",
        deadlineMs: 5_000,
        run: () =>
          spawnGovernanceAuditWorker({
            dbPath,
            input: { kinds: [TURN_P95_WORKER_KIND], hours: windowHours, nowIso }
          }).result
      });
      const value = output.results[TURN_P95_WORKER_KIND];
      if (
        output.cacheableKinds.includes(TURN_P95_WORKER_KIND) &&
        typeof value === "number" &&
        Number.isFinite(value)
      ) {
        perDb.set(key, { value, at: Date.now() });
        return value;
      }
    } catch {
      // Worker unavailable / timed out / capacity busy: fall back to in-process.
    }
  }
  return queryP95LatencyMsCached(database, windowHours);
}

/** One window scan for both the total call count and the slow-call count.
 * totalCallsInWindow counts the default window start; slowCallsInFilter counts the
 * request's since — merge into one scan only when the two predicates coincide. */
function loadWindowCallCounts(
  database: Database.Database,
  totalSince: string,
  slowSince: string,
  p95Ms: number,
  user: string | null
): { totalCallsInWindow: number; slowCallsInFilter: number } {
  if (p95Ms > 0 && !user && totalSince === slowSince) {
    const row = database
      .prepare(`SELECT COUNT(*) AS cnt, SUM(CASE WHEN duration_ms > ? THEN 1 ELSE 0 END) AS slow FROM access_log WHERE ts >= ?`)
      .get(p95Ms, totalSince) as { cnt: number; slow: number | null };
    return { totalCallsInWindow: row?.cnt ?? 0, slowCallsInFilter: row?.slow ?? 0 };
  }
  const totalCallsRow = database
    .prepare(`SELECT COUNT(*) AS cnt FROM access_log WHERE ts >= ?`)
    .get(totalSince) as { cnt: number };
  const slowCallsInFilter = countSlowCallsForFilter(database, slowSince, p95Ms, user);
  return { totalCallsInWindow: totalCallsRow?.cnt ?? 0, slowCallsInFilter };
}

const TURN_FACT_COLUMNS = `id, ts, tool, outcome, primary_status, duration_ms, tables, decision_reason, client, client_version, user_agent, reported_client, reported_client_version`;

function rowsByJsonEach<T>(database: Database.Database, sql: string, ids: Array<string | number>): T[] {
  if (ids.length === 0) return [];
  return database.prepare(sql).all(JSON.stringify(ids)) as T[];
}

function sourcesForLogIds(
  ids: number[],
  sources: Map<number, TurnEntry["sources"]>
): TurnEntry["sources"] {
  const seen = new Set<string>();
  const out: TurnEntry["sources"] = [];
  for (const id of ids) {
    for (const source of sources.get(id) ?? []) {
      const key = sourceIdentityKey(source);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(source);
    }
  }
  return out;
}

function loadTurnFactBundle(database: Database.Database, inferredIds: string[], reportedIds: string[]): {
  inferred: Map<string, AccessFact[]>;
  reportedByTurn: Map<string, AccessFact[]>;
  sources: Map<number, TurnEntry["sources"]>;
} {
  const links = rowsByJsonEach<{ inferred_turn_id: string; access_log_id: number }>(
    database,
    `SELECT inferred_turn_id, access_log_id FROM inferred_turn_access_logs
     WHERE inferred_turn_id IN (SELECT value FROM json_each(?))`,
    inferredIds
  );
  const reported = rowsByJsonEach<AccessFact & { lucy_turn_id: string }>(
    database,
    `SELECT ${TURN_FACT_COLUMNS}, lucy_turn_id FROM access_log
     WHERE lucy_turn_id IN (SELECT value FROM json_each(?))
     ORDER BY ts ASC, id ASC`,
    reportedIds
  );
  const inferredLogIds = links.map((link) => link.access_log_id);
  const inferredFacts = rowsByJsonEach<AccessFact>(
    database,
    `SELECT ${TURN_FACT_COLUMNS} FROM access_log WHERE id IN (SELECT value FROM json_each(?))`,
    inferredLogIds
  );
  const byId = new Map(inferredFacts.map((row) => [row.id, row]));
  const inferred = new Map<string, AccessFact[]>();
  for (const link of links) {
    const fact = byId.get(link.access_log_id);
    if (!fact) continue;
    const list = inferred.get(link.inferred_turn_id) ?? [];
    list.push(fact);
    inferred.set(link.inferred_turn_id, list);
  }
  for (const list of inferred.values()) {
    list.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.id - b.id));
  }
  const reportedByTurn = new Map<string, AccessFact[]>();
  for (const row of reported) {
    const list = reportedByTurn.get(row.lucy_turn_id) ?? [];
    list.push(row);
    reportedByTurn.set(row.lucy_turn_id, list);
  }
  const allIds = [...new Set([...inferredLogIds, ...reported.map((row) => row.id)])];
  const sourceRows = rowsByJsonEach<{
    access_log_id: number;
    connection_id: string | null;
    schema_name: string | null;
    source_name: string | null;
    physical_table: string;
  }>(
    database,
    `SELECT access_log_id, connection_id, schema_name, source_name, physical_table
     FROM access_log_sources WHERE access_log_id IN (SELECT value FROM json_each(?))`,
    allIds
  );
  const sources = new Map<number, TurnEntry["sources"]>();
  for (const row of sourceRows) {
    const list = sources.get(row.access_log_id) ?? [];
    list.push({
      connectionId: row.connection_id ?? undefined,
      schema: row.schema_name ?? undefined,
      sourceName: row.source_name ?? undefined,
      physicalTable: row.physical_table
    });
    sources.set(row.access_log_id, list);
  }
  return { inferred, reportedByTurn, sources };
}

function attachPresentedInquiries(database: Database.Database, entries: TurnEntry[]): TurnEntry[] {
  const missing = entries.filter((entry) => entry.inquiryNo == null).map((entry) => entry.id);
  const found = new Map<string, number>();
  if (missing.length > 0) {
    const rows = rowsByJsonEach<{ correlation_key: string; inquiry_no: number }>(
      database,
      `SELECT correlation_key, inquiry_no FROM inquiry_correlation_serial
       WHERE correlation_key IN (SELECT value FROM json_each(?))`,
      missing
    );
    for (const row of rows) found.set(row.correlation_key, row.inquiry_no);
  }
  return entries.map((entry) => {
    const inquiryNo = entry.inquiryNo ?? found.get(entry.id);
    return {
      ...entry,
      inquiryNo,
      correlationKey: entry.id,
      inquiryKind: inquiryKindOfTurn({
        source: entry.source,
        questionSource: entry.questionSource,
        questionSummary: entry.questionSummary
      })
    };
  });
}

/**
 * REQ-0153 probe: size of the fact-enrich set on the paginated list route.
 * UAT AAT-02 asserts this stays page-sized (≤ limit) instead of window-wide.
 */
export const turnListProbe = { lastEnrichedTurnCount: null as number | null };

type InferredTurnRow = {
  inferred_turn_id: string;
  user_id: string;
  client: string | null;
  session_id: string | null;
  started_at: string;
  ended_at: string;
  business_call_count: number;
  tool_summary: string;
  source_summary: string;
  question_summary: string | null;
  confidence: string;
  inquiry_no: number | null;
};

type ReportedTurnRow = {
  turn_id: string;
  session_id: string | null;
  user_id: string;
  client: string | null;
  created_at: string;
  question_summary: string | null;
  question_preview: string | null;
  question_source: string | null;
  inquiry_no: number | null;
  capture_path: string | null;
  question_text: string | null;
  question_truncated: number | null;
  question_original_length: number | null;
  question_scrub_hits: number | null;
  question_text_suppressed: number | null;
  compare_key: string | null;
  prev_inquiry_id: string | null;
  prev_inquiry_no: number | null;
  relation: string | null;
  follow_up_of: string | null;
  inquiry_access_class: string | null;
  inquiry_base_access_class: string | null;
};

const REPORTED_TURN_CAPTURE_COLUMNS_SQL = `
  capture_path, question_text, question_truncated, question_original_length,
  question_scrub_hits, question_text_suppressed, compare_key, prev_inquiry_id,
  prev_inquiry_no, relation, follow_up_of, inquiry_access_class,
  inquiry_base_access_class
`;

function reportedTurnCaptureFields(row: ReportedTurnRow): Partial<TurnEntry> {
  return {
    ...(row.capture_path ? { capturePath: row.capture_path as "begin" | "param" } : {}),
    ...(row.question_truncated == null ? {} : { questionTruncated: row.question_truncated === 1 }),
    ...(row.question_original_length == null ? {} : { questionOriginalLength: row.question_original_length }),
    ...(row.question_scrub_hits == null ? {} : { questionScrubHits: row.question_scrub_hits }),
    ...(row.question_text_suppressed == null ? {} : { questionTextSuppressed: row.question_text_suppressed === 1 }),
    ...(row.prev_inquiry_id ? { prevInquiryId: row.prev_inquiry_id } : {}),
    ...(row.prev_inquiry_no == null ? {} : { prevInquiryNo: row.prev_inquiry_no }),
    ...(row.relation ? { relation: row.relation } : {}),
    ...(row.follow_up_of ? { followUpOf: row.follow_up_of } : {}),
    ...(row.inquiry_access_class ? { inquiryAccessClass: row.inquiry_access_class } : {}),
    ...(row.inquiry_base_access_class ? { inquiryBaseAccessClass: row.inquiry_base_access_class } : {})
  };
}

type TurnListWindow = {
  source: "all" | "inferred" | "reported";
  windowHours: 1 | 24 | 168 | 720;
  p95Ms: number;
  sinceDefault: string;
};

/** Filter-relevant view of a window turn — built without fact enrichment (REQ-0153). */
type LightTurnCandidate = {
  id: string;
  source: "inferred" | "reported";
  inquiryNo: number | null;
  userId: string;
  startedAt: string;
  kind: InquiryKind;
  questionSummary: string | null;
  questionPreview: string | null;
  hayTables: string;
  haySummary: string;
  deniedCount: number;
  errorCount: number;
};

function loadWindowInferredRows(
  database: Database.Database,
  source: "all" | "inferred" | "reported",
  windowParams: { user: string | null; since: string | null; until: string | null }
): InferredTurnRow[] {
  if (source === "reported") return [];
  // REQ-0153: light columns only — evidence_json and other large columns stay off the list path.
  return database.prepare(
    `SELECT inferred_turn_id, user_id, client, session_id, started_at, ended_at,
            business_call_count, tool_summary, source_summary, question_summary, confidence, inquiry_no
     FROM inferred_turns ${[
      windowParams.user ? "user_id = @user" : "",
      windowParams.since ? "started_at >= @since" : "",
      windowParams.until ? "started_at <= @until" : ""
    ].filter(Boolean).join(" AND ").replace(/^(.+)$/, "WHERE $1")} ORDER BY started_at DESC`
  ).all(windowParams) as InferredTurnRow[];
}

function loadWindowReportedRows(
  database: Database.Database,
  source: "all" | "inferred" | "reported",
  windowParams: { user: string | null; since: string | null; until: string | null }
): ReportedTurnRow[] {
  if (source === "inferred") return [];
  return database.prepare(
    `SELECT turn_id, user_id, client, session_id, created_at, question_summary,
            question_preview, question_source, inquiry_no, ${REPORTED_TURN_CAPTURE_COLUMNS_SQL}
     FROM conversation_turns ${[
      windowParams.user ? "user_id = @user" : "",
      windowParams.since ? "created_at >= @since" : "",
      windowParams.until ? "created_at <= @until" : ""
    ].filter(Boolean).join(" AND ").replace(/^(.+)$/, "WHERE $1")} ORDER BY created_at DESC`
  ).all(windowParams) as ReportedTurnRow[];
}

/** Turn-window predicate shared by the filter aggregate subqueries (avoids serializing window ids into json_each). */
function turnWindowSqlSubquery(
  table: "inferred_turns" | "conversation_turns",
  windowParams: { user: string | null; since: string | null; until: string | null },
  idColumn: string,
  timeColumn: string
): string {
  const conditions = [
    windowParams.since ? `${timeColumn} >= @since` : "",
    windowParams.until ? `${timeColumn} <= @until` : "",
    windowParams.user ? `user_id = @user` : ""
  ].filter(Boolean);
  return `SELECT ${idColumn} FROM ${table}${conditions.length > 0 ? ` WHERE ${conditions.join(" AND ")}` : ""}`;
}

/** Distinct physical tables per window turn: access_log_sources rows + table_forbidden decision reasons. */
function loadWindowTurnTables(
  database: Database.Database,
  windowParams: { user: string | null; since: string | null; until: string | null },
  source: "all" | "inferred" | "reported"
): Map<string, Set<string>> {
  const tables = new Map<string, Set<string>>();
  const add = (tid: string, tbl: string | null, dr: string | null) => {
    const forbidden = parseTableForbiddenPhysicalTable(dr);
    if (!tbl && !forbidden) return;
    const set = tables.get(tid) ?? new Set<string>();
    if (tbl) set.add(tbl);
    if (forbidden) set.add(forbidden);
    tables.set(tid, set);
  };
  const inferredHalf = source === "reported"
    ? []
    : (database.prepare(
      `SELECT l.inferred_turn_id AS tid, als.physical_table AS tbl, al.decision_reason AS dr
       FROM inferred_turn_access_logs l
       JOIN access_log al ON al.id = l.access_log_id
       LEFT JOIN access_log_sources als ON als.access_log_id = al.id
       WHERE l.inferred_turn_id IN (${turnWindowSqlSubquery("inferred_turns", windowParams, "inferred_turn_id", "started_at")})`
    ).all(windowParams) as Array<{ tid: string; tbl: string | null; dr: string | null }>);
  const reportedHalf = source === "inferred"
    ? []
    : (database.prepare(
      `SELECT al.lucy_turn_id AS tid, als.physical_table AS tbl, al.decision_reason AS dr
       FROM access_log al
       LEFT JOIN access_log_sources als ON als.access_log_id = al.id
       WHERE al.lucy_turn_id IN (${turnWindowSqlSubquery("conversation_turns", windowParams, "turn_id", "created_at")})`
    ).all(windowParams) as Array<{ tid: string; tbl: string | null; dr: string | null }>);
  const rows = [...inferredHalf, ...reportedHalf];
  for (const row of rows) add(row.tid, row.tbl, row.dr);
  return tables;
}

/** Per-turn denied / error call counts for the outcome filter (SQL aggregate, no enrich). */
function loadWindowTurnOutcomeCounts(
  database: Database.Database,
  windowParams: { user: string | null; since: string | null; until: string | null },
  source: "all" | "inferred" | "reported"
): Map<string, { denied: number; error: number }> {
  const counts = new Map<string, { denied: number; error: number }>();
  const add = (tid: string, outcome: string, cnt: number) => {
    if (outcome !== "denied" && outcome !== "error") return;
    const entry = counts.get(tid) ?? { denied: 0, error: 0 };
    if (outcome === "denied") entry.denied += cnt;
    else entry.error += cnt;
    counts.set(tid, entry);
  };
  const inferredHalf = source === "reported"
    ? []
    : (database.prepare(
      `SELECT l.inferred_turn_id AS tid, al.outcome AS outcome, COUNT(*) AS cnt
       FROM inferred_turn_access_logs l
       JOIN access_log al ON al.id = l.access_log_id
       WHERE l.inferred_turn_id IN (${turnWindowSqlSubquery("inferred_turns", windowParams, "inferred_turn_id", "started_at")})
       GROUP BY tid, outcome`
    ).all(windowParams) as Array<{ tid: string; outcome: string; cnt: number }>);
  const reportedHalf = source === "inferred"
    ? []
    : (database.prepare(
      `SELECT al.lucy_turn_id AS tid, al.outcome AS outcome, COUNT(*) AS cnt
       FROM access_log al
       WHERE al.lucy_turn_id IN (${turnWindowSqlSubquery("conversation_turns", windowParams, "turn_id", "created_at")})
       GROUP BY tid, outcome`
    ).all(windowParams) as Array<{ tid: string; outcome: string; cnt: number }>);
  const rows = [...inferredHalf, ...reportedHalf];
  for (const row of rows) add(row.tid, row.outcome, row.cnt);
  return counts;
}

/**
 * REQ-0378 F05 — window turn ids linked to at least one call matching the tool
 * filter. Uses the exact same shared predicate as calls/exports.
 */
function loadWindowTurnToolMatches(
  database: Database.Database,
  windowParams: { user: string | null; since: string | null; until: string | null },
  source: "all" | "inferred" | "reported",
  parsedTool: ParsedToolModeQuery
): Set<string> | null {
  if (!parsedTool.ok) return null;
  const needsChannel = parsedTool.channelScope === "mcp"
    && (!parsedTool.active ? true : parsedTool.mode === "record");
  if (!parsedTool.active && !needsChannel) return null;
  const cols = detectAccessLogToolColumns(database);
  const conditions: string[] = [];
  const params: Record<string, unknown> = { ...windowParams };
  if (parsedTool.active) {
    const built = buildToolFilterSql({
      alias: "al",
      resolved: parsedTool.resolved,
      cols,
      paramPrefix: "turnTool"
    });
    conditions.push(...built.conditions);
    Object.assign(params, built.params);
  }
  if (needsChannel) {
    conditions.push(buildMcpChannelSql("al", cols));
  }
  const where = conditions.join(" AND ");
  const matched = new Set<string>();
  if (source !== "reported") {
    const rows = database
      .prepare(
        `SELECT DISTINCT l.inferred_turn_id AS tid
           FROM inferred_turn_access_logs l
           JOIN access_log al ON al.id = l.access_log_id
          WHERE l.inferred_turn_id IN (${turnWindowSqlSubquery("inferred_turns", windowParams, "inferred_turn_id", "started_at")})
            AND ${where}`
      )
      .all(params) as Array<{ tid: string }>;
    for (const row of rows) matched.add(String(row.tid));
  }
  if (source !== "inferred") {
    const rows = database
      .prepare(
        `SELECT DISTINCT al.lucy_turn_id AS tid
           FROM access_log al
          WHERE al.lucy_turn_id IN (${turnWindowSqlSubquery("conversation_turns", windowParams, "turn_id", "created_at")})
            AND ${where}`
      )
      .all(params) as Array<{ tid: string }>;
    for (const row of rows) matched.add(String(row.tid));
  }
  return matched;
}

/** inquiry_no serials for window turns whose stored column is still null (turnId numeric search). */
function loadMissingInquiryNos(
  database: Database.Database,
  windowParams: { user: string | null; since: string | null; until: string | null }
): Map<string, number> {
  const rows = database.prepare(
    `SELECT correlation_key, inquiry_no FROM inquiry_correlation_serial
     WHERE correlation_key IN (${turnWindowSqlSubquery("inferred_turns", windowParams, "inferred_turn_id", "started_at")})
        OR correlation_key IN (${turnWindowSqlSubquery("conversation_turns", windowParams, "turn_id", "created_at")})`
  ).all(windowParams) as Array<{ correlation_key: string; inquiry_no: number }>;
  return new Map(rows.map((row) => [row.correlation_key, row.inquiry_no]));
}

/**
 * REQ-0153: build the filter/sort/count view of the whole window without fact
 * enrichment — filter inputs come from stored turn columns plus two SQL
 * aggregates (tables, outcome counts). Fact bundles are loaded only for the
 * selected page in `listAuditTurnEntriesPaged`.
 */
function buildLightTurnCandidates(
  database: Database.Database,
  q: TurnFilterQuery,
  ctx: TurnListWindow,
  inferredRows: InferredTurnRow[],
  reportedRows: ReportedTurnRow[]
): LightTurnCandidate[] {
  const tableNeedle = (q.tableSearch ?? "").trim().toLowerCase();
  const summaryNeedle = (q.q ?? "").trim().toLowerCase();
  const turnIdRaw = (q.turnId ?? "").trim();
  const outcomeFilter = q.outcome === "ok" || q.outcome === "error" || q.outcome === "denied" ? q.outcome : "";
  const needsHay = Boolean(tableNeedle || summaryNeedle);
  const needsSerials = /^\d+$/.test(turnIdRaw);

  const windowParams = {
    user: q.user ?? null,
    since: q.since ?? ctx.sinceDefault,
    until: q.until ?? null
  };
  const tablesByTurn = needsHay ? loadWindowTurnTables(database, windowParams, ctx.source) : new Map<string, Set<string>>();
  const outcomeCounts = outcomeFilter
    ? loadWindowTurnOutcomeCounts(database, windowParams, ctx.source)
    : new Map<string, { denied: number; error: number }>();
  const serials = needsSerials ? loadMissingInquiryNos(database, windowParams) : new Map<string, number>();
  const parsedTool = parseToolModeQuery(q.tool, q.toolMode, q.includeAuthFailures, q.channel);
  if (!parsedTool.ok) return [];
  const toolMatches = loadWindowTurnToolMatches(database, windowParams, ctx.source, parsedTool);

  const candidates: LightTurnCandidate[] = [];
  const emptyTables = new Set<string>();
  const buildHay = (summary: string | null, preview: string | null, userId: string, tables: Set<string>): { hayTables: string; haySummary: string } => {
    const hayTables = [...tables].join(" ").toLowerCase();
    const haySummary = [summary, preview, userId, [...tables].join(" ")]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return { hayTables, haySummary };
  };

  for (const row of inferredRows) {
    let hay = { hayTables: "", haySummary: "" };
    if (needsHay) {
      const storedTables = new Set<string>();
      for (const source of JSON.parse(row.source_summary) as TurnEntry["sources"]) {
        storedTables.add(source.physicalTable);
      }
      const factsTables = tablesByTurn.get(row.inferred_turn_id);
      if (factsTables) for (const tbl of factsTables) storedTables.add(tbl);
      // Session-visit rows display `sessionVisitSummary(client)`; approximate with the
      // stored turn client so summary search behaves like the enriched path.
      const summary = row.question_summary?.startsWith(SESSION_VISIT_SUMMARY_PREFIX)
        ? sessionVisitSummary(row.client)
        : row.question_summary;
      hay = buildHay(summary, null, row.user_id, storedTables);
    }
    if (toolMatches && !toolMatches.has(row.inferred_turn_id)) continue;
    candidates.push({
      id: row.inferred_turn_id,
      source: "inferred",
      inquiryNo: row.inquiry_no ?? serials.get(row.inferred_turn_id) ?? null,
      userId: row.user_id,
      startedAt: row.started_at,
      kind: inquiryKindOfTurn({ source: "inferred", questionSummary: row.question_summary }),
      questionSummary: row.question_summary,
      questionPreview: null,
      hayTables: hay.hayTables,
      haySummary: hay.haySummary,
      deniedCount: outcomeCounts.get(row.inferred_turn_id)?.denied ?? 0,
      errorCount: outcomeCounts.get(row.inferred_turn_id)?.error ?? 0
    });
  }
  for (const row of reportedRows) {
    let hay = { hayTables: "", haySummary: "" };
    if (needsHay) {
      const tables = tablesByTurn.get(row.turn_id) ?? emptyTables;
      const summary = row.question_summary?.startsWith(SESSION_VISIT_SUMMARY_PREFIX)
        ? sessionVisitSummary(row.client)
        : row.question_summary;
      hay = buildHay(summary, row.question_preview, row.user_id, tables);
    }
    if (toolMatches && !toolMatches.has(row.turn_id)) continue;
    candidates.push({
      id: row.turn_id,
      source: "reported",
      inquiryNo: row.inquiry_no ?? serials.get(row.turn_id) ?? null,
      userId: row.user_id,
      startedAt: row.created_at,
      kind: inquiryKindOfTurn({ source: "reported", questionSource: row.question_source, questionSummary: row.question_summary }),
      questionSummary: row.question_summary,
      questionPreview: row.question_preview,
      hayTables: hay.hayTables,
      haySummary: hay.haySummary,
      deniedCount: outcomeCounts.get(row.turn_id)?.denied ?? 0,
      errorCount: outcomeCounts.get(row.turn_id)?.error ?? 0
    });
  }
  return candidates;
}

/** Default open path (no search / outcome / user): SQL page cut — Spec SC-02. */
function canUseSqlTurnPage(q: TurnFilterQuery): boolean {
  const turnIdRaw = (q.turnId ?? "").trim();
  const tableNeedle = (q.tableSearch ?? "").trim();
  const summaryNeedle = (q.q ?? "").trim();
  const outcomeFilter = q.outcome === "ok" || q.outcome === "error" || q.outcome === "denied" ? q.outcome : "";
  const user = (q.user ?? "").trim();
  const tool = (q.tool ?? "").trim();
  const channel = (q.channel ?? "").trim();
  return !turnIdRaw && !tableNeedle && !summaryNeedle && !outcomeFilter && !user && !tool && !channel;
}

function sqlSessionVisitPredicate(column: string): string {
  // Bind @sessionVisitPrefix as `${SESSION_VISIT_SUMMARY_PREFIX}%`.
  return `${column} LIKE @sessionVisitPrefix`;
}

function loadInferredRowsByIds(database: Database.Database, ids: string[]): InferredTurnRow[] {
  if (ids.length === 0) return [];
  return database
    .prepare(
      `SELECT inferred_turn_id, user_id, client, session_id, started_at, ended_at,
              business_call_count, tool_summary, source_summary, question_summary, confidence, inquiry_no
       FROM inferred_turns
       WHERE inferred_turn_id IN (SELECT value FROM json_each(?))`
    )
    .all(JSON.stringify(ids)) as InferredTurnRow[];
}

function loadReportedRowsByIds(database: Database.Database, ids: string[]): ReportedTurnRow[] {
  if (ids.length === 0) return [];
  return database
    .prepare(
      `SELECT turn_id, user_id, client, session_id, created_at, question_summary,
              question_preview, question_source, inquiry_no, ${REPORTED_TURN_CAPTURE_COLUMNS_SQL}
       FROM conversation_turns
       WHERE turn_id IN (SELECT value FROM json_each(?))`
    )
    .all(JSON.stringify(ids)) as ReportedTurnRow[];
}

/**
 * REQ-0153 Spec 核心流程：total／kindCounts 走聚合；当前页 id 由 SQL LIMIT／OFFSET 切出，
 * 再只 enrich 本页。搜索／outcome／user 等仍走全窗 light 候选路径。
 */
function listAuditTurnEntriesPagedSql(
  database: Database.Database,
  q: TurnFilterQuery,
  options: { limit?: number; offset?: number },
  ctx: TurnListWindow
): TurnListResult {
  const since = q.since ?? ctx.sinceDefault;
  const until = q.until ?? null;
  const kindFilter = parseInquiryKindFilter(q.inquiryKind);
  const offset = options.offset ?? 0;
  const limit = options.limit ?? 50;
  const bindBase: Record<string, string | number | null> = {
    since,
    until,
    sessionVisitPrefix: `${SESSION_VISIT_SUMMARY_PREFIX}%`
  };

  const inferredTime = "started_at";
  const reportedTime = "created_at";
  const timeClause = (col: string) =>
    [`${col} >= @since`, until ? `${col} <= @until` : ""].filter(Boolean).join(" AND ");

  // kindCounts：筛选前全集口径（无 turnId／table／outcome／user 时即整窗）。
  let real = 0;
  let unreportedQuery = 0;
  let sessionVisit = 0;
  if (ctx.source !== "inferred") {
    const row = database
      .prepare(`SELECT COUNT(*) AS cnt FROM conversation_turns WHERE ${timeClause(reportedTime)}`)
      .get(bindBase) as { cnt: number };
    real = row?.cnt ?? 0;
  }
  if (ctx.source !== "reported") {
    const row = database
      .prepare(
        `SELECT
           SUM(CASE WHEN ${sqlSessionVisitPredicate("question_summary")} THEN 1 ELSE 0 END) AS sessionVisit,
           SUM(CASE WHEN ${sqlSessionVisitPredicate("question_summary")} THEN 0 ELSE 1 END) AS unreportedQuery
         FROM inferred_turns WHERE ${timeClause(inferredTime)}`
      )
      .get(bindBase) as { sessionVisit: number | null; unreportedQuery: number | null };
    sessionVisit = row?.sessionVisit ?? 0;
    unreportedQuery = row?.unreportedQuery ?? 0;
  }
  const kindCounts = { real, unreportedQuery, sessionVisit };

  const inferredVisible =
    ctx.source === "reported"
      ? "0"
      : kindFilter === "real"
        ? "0"
        : kindFilter === "session_visit"
          ? `SELECT inferred_turn_id AS id, 'inferred' AS source, ${inferredTime} AS started_at
             FROM inferred_turns
             WHERE ${timeClause(inferredTime)} AND ${sqlSessionVisitPredicate("question_summary")}`
          : kindFilter === "unreported_query" || kindFilter === "management"
            ? `SELECT inferred_turn_id AS id, 'inferred' AS source, ${inferredTime} AS started_at
               FROM inferred_turns
               WHERE ${timeClause(inferredTime)} AND NOT (${sqlSessionVisitPredicate("question_summary")})`
            : `SELECT inferred_turn_id AS id, 'inferred' AS source, ${inferredTime} AS started_at
               FROM inferred_turns
               WHERE ${timeClause(inferredTime)}`;

  const reportedVisible =
    ctx.source === "inferred"
      ? "0"
      : kindFilter === "unreported_query" || kindFilter === "session_visit"
        ? "0"
        : `SELECT turn_id AS id, 'reported' AS source, ${reportedTime} AS started_at
           FROM conversation_turns
           WHERE ${timeClause(reportedTime)}`;

  const unionParts = [inferredVisible, reportedVisible].filter((part) => part !== "0");
  if (unionParts.length === 0) {
    turnListProbe.lastEnrichedTurnCount = 0;
    const callCounts = loadWindowCallCounts(database, ctx.sinceDefault, since, ctx.p95Ms, null);
    return {
      total: 0,
      entries: [],
      enrichedTurnCount: 0,
      kindCounts,
      summary: { reportedCount: 0, inferredCount: 0, reportedShare: 0 },
      referenceLatency: {
        windowHours: ctx.windowHours,
        p95Ms: ctx.p95Ms,
        totalCallsInWindow: callCounts.totalCallsInWindow,
        slowCallsInFilter: callCounts.slowCallsInFilter
      }
    };
  }

  const unionSql = unionParts.join(" UNION ALL ");
  const totalRow = database.prepare(`SELECT COUNT(*) AS cnt FROM (${unionSql})`).get(bindBase) as { cnt: number };
  const total = totalRow?.cnt ?? 0;

  const pageRows = database
    .prepare(
      `SELECT id, source, started_at AS startedAt FROM (${unionSql})
       ORDER BY started_at DESC, id DESC
       LIMIT @limit OFFSET @offset`
    )
    .all({ ...bindBase, limit, offset }) as Array<{ id: string; source: "inferred" | "reported"; startedAt: string }>;

  turnListProbe.lastEnrichedTurnCount = pageRows.length;
  const inferredIds = pageRows.filter((row) => row.source === "inferred").map((row) => row.id);
  const reportedIds = pageRows.filter((row) => row.source === "reported").map((row) => row.id);
  const inferredRows = loadInferredRowsByIds(database, inferredIds);
  const reportedRows = loadReportedRowsByIds(database, reportedIds);
  const inferredRowById = new Map(inferredRows.map((row) => [row.inferred_turn_id, row]));
  const reportedRowById = new Map(reportedRows.map((row) => [row.turn_id, row]));
  const bundle = loadTurnFactBundle(database, inferredIds, reportedIds);

  const built: TurnEntry[] = [];
  for (const page of pageRows) {
    if (page.source === "inferred") {
      const row = inferredRowById.get(page.id);
      if (!row) continue;
      built.push(inferredTurnEntryFromRow(database, row, bundle.inferred.get(page.id) ?? [], ctx.p95Ms));
    } else {
      const row = reportedRowById.get(page.id);
      if (!row) continue;
      built.push(reportedTurnEntryFromRow(database, row, bundle.reportedByTurn.get(page.id) ?? [], bundle.sources, ctx.p95Ms));
    }
  }
  const entries = attachPresentedInquiries(database, built);

  // summary.reportedCount / inferredCount = 筛选可见全集（非本页）。
  let visibleReported = 0;
  let visibleInferred = 0;
  if (kindFilter === "all" || kindFilter === "management" || kindFilter === "real") {
    visibleReported = real;
  }
  if (kindFilter === "all") {
    visibleInferred = unreportedQuery + sessionVisit;
  } else if (kindFilter === "management" || kindFilter === "unreported_query") {
    visibleInferred = unreportedQuery;
  } else if (kindFilter === "session_visit") {
    visibleInferred = sessionVisit;
  }
  const reportedShare = total > 0 ? visibleReported / total : 0;
  const callCounts = loadWindowCallCounts(database, ctx.sinceDefault, since, ctx.p95Ms, null);

  return {
    total,
    entries,
    enrichedTurnCount: pageRows.length,
    kindCounts,
    summary: {
      reportedCount: visibleReported,
      inferredCount: visibleInferred,
      reportedShare
    },
    referenceLatency: {
      windowHours: ctx.windowHours,
      p95Ms: ctx.p95Ms,
      totalCallsInWindow: callCounts.totalCallsInWindow,
      slowCallsInFilter: callCounts.slowCallsInFilter
    }
  };
}

async function listAuditTurnEntriesPaged(
  database: Database.Database,
  q: TurnFilterQuery,
  options: { limit?: number; offset?: number },
  ctx: TurnListWindow
): Promise<TurnListResult> {
  if (canUseSqlTurnPage(q)) {
    return listAuditTurnEntriesPagedSql(database, q, options, ctx);
  }

  const turnIdRaw = (q.turnId ?? "").trim();
  const tableNeedle = (q.tableSearch ?? "").trim().toLowerCase();
  const summaryNeedle = (q.q ?? "").trim().toLowerCase();
  const outcomeFilter = q.outcome === "ok" || q.outcome === "error" || q.outcome === "denied" ? q.outcome : "";
  const windowParams = {
    user: q.user ?? null,
    since: q.since ?? ctx.sinceDefault,
    until: q.until ?? null
  };
  const inferredRows = loadWindowInferredRows(database, ctx.source, windowParams);
  const reportedRows = loadWindowReportedRows(database, ctx.source, windowParams);

  const candidates = buildLightTurnCandidates(database, q, ctx, inferredRows, reportedRows);
  candidates.sort(compareTurnsByStartedDesc);

  const filtered = candidates.filter((candidate) => {
    if (!matchesTurnIdFilter(candidate, turnIdRaw)) return false;
    if (tableNeedle && !candidate.hayTables.includes(tableNeedle)) return false;
    if (summaryNeedle && !candidate.haySummary.includes(summaryNeedle)) return false;
    if (outcomeFilter === "ok") {
      if (candidate.deniedCount > 0 || candidate.errorCount > 0) return false;
    } else if (outcomeFilter === "denied") {
      if (candidate.deniedCount <= 0) return false;
    } else if (outcomeFilter === "error") {
      if (candidate.errorCount <= 0) return false;
    }
    return true;
  });

  const kindCounts = { real: 0, unreportedQuery: 0, sessionVisit: 0 };
  for (const candidate of filtered) {
    if (candidate.kind === "real") kindCounts.real += 1;
    else if (candidate.kind === "unreported_query") kindCounts.unreportedQuery += 1;
    else if (candidate.kind === "session_visit") kindCounts.sessionVisit += 1;
  }
  const kindFilter = parseInquiryKindFilter(q.inquiryKind);
  const visible = filtered.filter((candidate) => inquiryKindMatches(candidate.kind, kindFilter));
  const total = visible.length;
  const reportedCount = visible.filter((candidate) => candidate.source === "reported").length;
  const inferredCount = visible.filter((candidate) => candidate.source === "inferred").length;
  const reportedShare = total > 0 ? reportedCount / total : 0;
  const callCounts = loadWindowCallCounts(database, ctx.sinceDefault, q.since ?? ctx.sinceDefault, ctx.p95Ms, q.user ?? null);

  const offset = options.offset ?? 0;
  const limit = options.limit ?? 50;
  const paged = visible.slice(offset, offset + limit);
  turnListProbe.lastEnrichedTurnCount = paged.length;

  // REQ-0153: fact bundles and enrichment only for the current page ids.
  const bundle = loadTurnFactBundle(
    database,
    paged.filter((candidate) => candidate.source === "inferred").map((candidate) => candidate.id),
    paged.filter((candidate) => candidate.source === "reported").map((candidate) => candidate.id)
  );
  const inferredRowById = new Map(inferredRows.map((row) => [row.inferred_turn_id, row]));
  const reportedRowById = new Map(reportedRows.map((row) => [row.turn_id, row]));
  const built: TurnEntry[] = [];
  for (const candidate of paged) {
    if (candidate.source === "inferred") {
      const row = inferredRowById.get(candidate.id);
      if (!row) continue;
      built.push(inferredTurnEntryFromRow(database, row, bundle.inferred.get(candidate.id) ?? [], ctx.p95Ms));
    } else {
      const row = reportedRowById.get(candidate.id);
      if (!row) continue;
      built.push(reportedTurnEntryFromRow(database, row, bundle.reportedByTurn.get(candidate.id) ?? [], bundle.sources, ctx.p95Ms));
    }
  }
  const entries = attachPresentedInquiries(database, built);

  return {
    total,
    entries,
    enrichedTurnCount: paged.length,
    kindCounts,
    summary: {
      reportedCount,
      inferredCount,
      reportedShare
    },
    referenceLatency: {
      windowHours: ctx.windowHours,
      p95Ms: ctx.p95Ms,
      totalCallsInWindow: callCounts.totalCallsInWindow,
      slowCallsInFilter: callCounts.slowCallsInFilter
    }
  };
}

function inferredTurnEntryFromRow(database: Database.Database, row: InferredTurnRow, facts: AccessFact[], p95Ms: number): TurnEntry {
  return enrichTurnEntry(database, {
    id: row.inferred_turn_id,
    source: "inferred",
    inquiryNo: row.inquiry_no ?? undefined,
    userId: row.user_id,
    client: row.client ?? undefined,
    sessionId: row.session_id ?? undefined,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    businessCallCount: row.business_call_count,
    linkedCallCount: 0,
    questionSummary: row.question_summary ?? undefined,
    confidence: row.confidence,
    tools: JSON.parse(row.tool_summary) as string[],
    sources: JSON.parse(row.source_summary) as TurnEntry["sources"]
  }, p95Ms, facts);
}

function reportedTurnEntryFromRow(
  database: Database.Database,
  row: ReportedTurnRow,
  facts: AccessFact[],
  sources: Map<number, TurnEntry["sources"]>,
  p95Ms: number
): TurnEntry {
  const accessLogIds = facts.map((fact) => fact.id);
  return enrichTurnEntry(database, {
    id: row.turn_id,
    source: "reported",
    inquiryNo: row.inquiry_no ?? undefined,
    questionSource: row.question_source ?? undefined,
    userId: row.user_id,
    client: row.client ?? undefined,
    sessionId: row.session_id ?? undefined,
    startedAt: row.created_at,
    endedAt: facts.length > 0 ? facts[facts.length - 1].ts : row.created_at,
    businessCallCount: facts.length,
    linkedCallCount: facts.length,
    questionSummary: row.question_summary ?? undefined,
    questionPreview: row.question_preview ?? undefined,
    ...reportedTurnCaptureFields(row),
    confidence: "high",
    tools: [...new Set(facts.map((fact) => fact.tool))],
    sources: sourcesForLogIds(accessLogIds, sources)
  }, p95Ms, facts);
}

async function listAuditTurnEntries(
  database: Database.Database,
  q: TurnFilterQuery,
  options: { limit?: number; offset?: number; paginate: boolean }
): Promise<TurnListResult> {
  const source = q.source === "inferred" || q.source === "reported" ? q.source : "all";
  const windowHours = parseWindowHours(q.hours);
  const p95Ms = await queryP95LatencyMsAsync(database, windowHours);
  const sinceDefault = sinceIsoFromHours(windowHours);
  ensureInquirySerialSchema(database);
  ensureBackfillBeforeAllocate(database);

  if (source !== "reported" && process.env.LUCY_TURN_REBUILD_ON_READ === "1") {
    const cutoff = new Date(Date.now() - INFERRED_TURN_REBUILD_LOOKBACK_HOURS * 60 * 60 * 1000).toISOString();
    const targetUsers = q.user
      ? [q.user]
      : (database.prepare(`SELECT DISTINCT user_id FROM access_log WHERE ts >= ?`).all(cutoff) as Array<{ user_id: string }>).map((row) => row.user_id);
    for (const userId of targetUsers) {
      await rebuildInferredTurnsDebounced(userId);
    }
  }

  const ctx: TurnListWindow = { source, windowHours, p95Ms, sinceDefault };
  if (options.paginate) {
    return listAuditTurnEntriesPaged(database, q, options, ctx);
  }
  return listAuditTurnEntriesFull(database, q, ctx);
}

async function listAuditTurnEntriesFull(
  database: Database.Database,
  q: TurnFilterQuery,
  ctx: TurnListWindow
): Promise<TurnListResult> {
  const turnIdRaw = (q.turnId ?? "").trim();
  const tableNeedle = (q.tableSearch ?? "").trim().toLowerCase();
  const summaryNeedle = (q.q ?? "").trim().toLowerCase();
  const outcomeFilter = q.outcome === "ok" || q.outcome === "error" || q.outcome === "denied" ? q.outcome : "";
  const windowParams = {
    user: q.user ?? null,
    since: q.since ?? ctx.sinceDefault,
    until: q.until ?? null
  };
  const inferredRows = loadWindowInferredRows(database, ctx.source, windowParams);
  const reportedRows = loadWindowReportedRows(database, ctx.source, windowParams);
  const bundle = loadTurnFactBundle(
    database,
    inferredRows.map((row) => row.inferred_turn_id),
    reportedRows.map((row) => row.turn_id)
  );
  const built: TurnEntry[] = [];
  for (const row of inferredRows) {
    built.push(inferredTurnEntryFromRow(database, row, bundle.inferred.get(row.inferred_turn_id) ?? [], ctx.p95Ms));
  }
  for (const row of reportedRows) {
    built.push(reportedTurnEntryFromRow(database, row, bundle.reportedByTurn.get(row.turn_id) ?? [], bundle.sources, ctx.p95Ms));
  }
  const entries = attachPresentedInquiries(database, built);
  entries.sort(compareTurnsByStartedDesc);

  const parsedTool = parseToolModeQuery(q.tool, q.toolMode, q.includeAuthFailures, q.channel);
  if (!parsedTool.ok) return {
    total: 0,
    entries: [],
    kindCounts: { real: 0, unreportedQuery: 0, sessionVisit: 0 },
    summary: { reportedCount: 0, inferredCount: 0, reportedShare: 0 },
    referenceLatency: {
      windowHours: ctx.windowHours,
      p95Ms: ctx.p95Ms,
      totalCallsInWindow: 0,
      slowCallsInFilter: 0
    }
  };
  const toolMatches = loadWindowTurnToolMatches(database, windowParams, ctx.source, parsedTool);

  const filtered = entries.filter((entry) => {
    if (toolMatches && !toolMatches.has(entry.id)) return false;
    if (!matchesTurnIdFilter(entry, turnIdRaw)) return false;
    if (tableNeedle) {
      const hay = entry.sources.map((s) => s.physicalTable).join(" ").toLowerCase();
      if (!hay.includes(tableNeedle)) return false;
    }
    if (summaryNeedle) {
      const hay = [entry.questionSummary, entry.questionPreview, entry.userId, entry.sources.map((s) => s.physicalTable).join(" ")]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!hay.includes(summaryNeedle)) return false;
    }
    if (outcomeFilter === "ok") {
      const denied = entry.outcomeSummary?.denied ?? 0;
      const errors = entry.outcomeSummary?.error ?? 0;
      if (denied > 0 || errors > 0) return false;
    } else if (outcomeFilter === "denied") {
      if ((entry.outcomeSummary?.denied ?? 0) <= 0) return false;
    } else if (outcomeFilter === "error") {
      if ((entry.outcomeSummary?.error ?? 0) <= 0) return false;
    }
    return true;
  });

  const kindCounts = { real: 0, unreportedQuery: 0, sessionVisit: 0 };
  for (const entry of filtered) {
    if (entry.inquiryKind === "real") kindCounts.real += 1;
    else if (entry.inquiryKind === "unreported_query") kindCounts.unreportedQuery += 1;
    else if (entry.inquiryKind === "session_visit") kindCounts.sessionVisit += 1;
  }
  const kindFilter = parseInquiryKindFilter(q.inquiryKind);
  const visible = filtered.filter((entry) => entry.inquiryKind != null && inquiryKindMatches(entry.inquiryKind, kindFilter));
  const total = visible.length;
  const reportedCount = visible.filter((entry) => entry.source === "reported").length;
  const inferredCount = visible.filter((entry) => entry.source === "inferred").length;
  const reportedShare = total > 0 ? reportedCount / total : 0;
  const callCounts = loadWindowCallCounts(database, ctx.sinceDefault, q.since ?? ctx.sinceDefault, ctx.p95Ms, q.user ?? null);

  return {
    total,
    entries: visible,
    kindCounts,
    summary: {
      reportedCount,
      inferredCount,
      reportedShare
    },
    referenceLatency: {
      windowHours: ctx.windowHours,
      p95Ms: ctx.p95Ms,
      totalCallsInWindow: callCounts.totalCallsInWindow,
      slowCallsInFilter: callCounts.slowCallsInFilter
    }
  };
}

const TURN_CSV_HEADERS = [
  "问询 ID",
  "关联键",
  "来源",
  "Agent",
  "客户端",
  "会话 ID",
  "开始时间",
  "开始时间 UTC",
  "结束时间",
  "结束时间 UTC",
  "问询时长",
  "问询种类",
  "问询摘要",
  "关联调用数",
  "工具调用数",
  "涉及工具",
  "涉及数据表",
  "总调用耗时",
  "最大调用耗时",
  "慢调用数",
  "成功次数",
  "拒绝次数",
  "错误次数",
  "预算终止次数",
  "自报客户端",
  "自报客户端版本"
] as const;

const TURN_FIELD_METADATA: Record<(typeof TURN_CSV_HEADERS)[number], Omit<CsvFieldMetadata, "name">> = {
  "问询 ID": {
    label: "问询 ID",
    format: "integer",
    description: "本实例问询流水号，与调用流水的 inquiry_no 对齐。不含 Agent 或平台。",
    trigger: "用户原始问询或系统推断问询均输出。"
  },
  "关联键": {
    label: "关联键",
    format: "string",
    description: "问询的稳定关联键。已上报为 lucy_ 加随机串，推断为 inf_ 加用户和首条调用。不是列表上的问询 ID。",
    trigger: "每条问询记录均输出。"
  },
  "问询种类": {
    label: "问询种类",
    format: "真实问询|未上报问询|会话访问",
    description: "读取时判定的问询种类。未上报问询不表示发生了查数。",
    trigger: "每条问询记录均输出。"
  },
  "来源": {
    label: "来源",
    format: "用户原始问询|系统推断问询",
    description: "问询记录来自客户端上报还是系统推断。",
    trigger: "reported 问询输出用户原始问询；inferred 问询输出系统推断问询。"
  },
  "Agent": {
    label: "Agent",
    format: "string",
    description: "触发该问询的 Agent 用户 ID。",
    trigger: "每条问询记录均输出。"
  },
  "客户端": {
    label: "客户端",
    format: "string|null",
    description: "已知产品的 User-Agent 覆盖空自报名、lucy 或 lucy-mcp-proxy。其余自报名原样保留。",
    trigger: "问询记录了客户端名时输出。"
  },
  "会话 ID": {
    label: "会话 ID",
    format: "string|null",
    description: "MCP 会话 ID，用于把同一次访问的握手和查数收在一条问询上。",
    trigger: "调用带了会话 ID 时输出。"
  },
  "开始时间": {
    label: "开始时间",
    format: "YYYY-MM-DD HH:mm:ss",
    description: "按 Asia/Shanghai 转换后的问询开始时间，便于人工阅读和 Excel 解析。",
    trigger: "每条问询记录均输出。"
  },
  "开始时间 UTC": {
    label: "开始时间 UTC",
    format: "ISO 8601 UTC",
    description: "问询开始时间的 UTC 原始值，用于机器对账和跨时区复核。",
    trigger: "每条问询记录均输出。"
  },
  "结束时间": {
    label: "结束时间",
    format: "YYYY-MM-DD HH:mm:ss",
    description: "按 Asia/Shanghai 转换后的问询结束时间，便于人工阅读和 Excel 解析。",
    trigger: "每条问询记录均输出。"
  },
  "结束时间 UTC": {
    label: "结束时间 UTC",
    format: "ISO 8601 UTC",
    description: "问询结束时间的 UTC 原始值，用于机器对账和跨时区复核。",
    trigger: "每条问询记录均输出。"
  },
  "问询时长": {
    label: "问询时长",
    format: "integer milliseconds",
    description: "从开始时间到结束时间的 wall-clock 时长。",
    trigger: "每条问询记录均输出。"
  },
  "问询摘要": {
    label: "问询摘要",
    format: "string|null",
    description: "用户问询预览或系统推断摘要。",
    trigger: "客户端上报问题预览或系统可推断摘要时输出。"
  },
  "关联调用数": {
    label: "关联调用数",
    format: "integer",
    description: "该问询关联的全部非协议工具调用数量；成功次数 + 拒绝次数 + 错误次数 + 预算终止次数等于本列。",
    trigger: "每条问询记录均输出。"
  },
  "工具调用数": {
    label: "工具调用数",
    format: "integer",
    description: "触达物理表，或因 table_forbidden 被拒的调用数量。",
    trigger: "每条问询记录均输出。"
  },
  "涉及工具": {
    label: "涉及工具",
    format: "comma-separated string",
    description: "该问询关联的工具调用名称。",
    trigger: "问询存在关联业务调用时输出。"
  },
  "涉及数据表": {
    label: "涉及数据表",
    format: "comma-separated string",
    description: "该问询关联调用触达的数据表，以及 table_forbidden 拒绝中的表名。",
    trigger: "关联调用可识别物理表或裁决原因为 table_forbidden 时输出。"
  },
  "总调用耗时": {
    label: "总调用耗时",
    format: "integer milliseconds",
    description: "该问询内所有关联调用的耗时总和。",
    trigger: "每条问询记录均输出。"
  },
  "最大调用耗时": {
    label: "最大调用耗时",
    format: "integer milliseconds",
    description: "该问询内最慢单次调用耗时。",
    trigger: "每条问询记录均输出。"
  },
  "慢调用数": {
    label: "慢调用数",
    format: "integer",
    description: "该问询内慢于参考 P95 的调用数量。",
    trigger: "存在 P95 参考值时统计输出。"
  },
  "成功次数": {
    label: "成功次数",
    format: "integer",
    description: "该问询内 outcome=ok 的调用数量。",
    trigger: "每条问询记录均输出。"
  },
  "拒绝次数": {
    label: "拒绝次数",
    format: "integer",
    description: "该问询内 outcome=denied 的调用数量。",
    trigger: "每条问询记录均输出。"
  },
  "错误次数": {
    label: "错误次数",
    format: "integer",
    description: "该问询内 outcome=error 的调用数量。",
    trigger: "每条问询记录均输出。"
  },
  "预算终止次数": {
    label: "预算终止次数",
    format: "integer",
    description: "该问询内 outcome=budget_stop 的调用数量。这是 legacy 四桶之一，不是执行结论。执行结论看八桶主状态。",
    trigger: "每条问询记录均输出。"
  },
  "自报客户端": {
    label: "自报客户端",
    format: "string|null",
    description: "MCP initialize 的 clientInfo.name。客户端列改用已知产品名时，这里保留原来的自报名。",
    trigger: "握手带了 clientInfo.name 时输出。"
  },
  "自报客户端版本": {
    label: "自报客户端版本",
    format: "string|null",
    description: "MCP initialize 的 clientInfo.version。与自报客户端成对。",
    trigger: "握手带了 clientInfo.version 时输出。"
  }
};

function turnSourceLabel(source: TurnEntry["source"]): string {
  return source === "reported" ? "用户原始问询" : "系统推断问询";
}

/** REQ-0127 A1 — v1 `export-pack` must not be read as A1 formal evidence. */
/** REQ-0127 A1：v1 包不得作正式审计验收（SC-A1-06）。保留既有 completeness.complete 语义供非 A1 消费者。 */
export const V1_EXPORT_PACK_A1_LEGACY = {
  legacyExport: true as const,
  a1FormalComplete: false as const
};

/** REQ-0127 A1 — turns for v2 pack: only turns tied to selected calls (not turn-ts-only window). */
export async function buildTurnCsvForPackExport(
  database: Database.Database,
  selectedAccessLogIds: readonly number[]
): Promise<{ csv: string; rowCount: number }> {
  const headerOnly = () => {
    const header = TURN_CSV_HEADERS.join(",");
    return { csv: `${header}\n`, rowCount: 0 };
  };
  if (selectedAccessLogIds.length === 0) return headerOnly();

  // REQ-0314 PR2 ASPG-10: read selected calls in 250-row batches with a
  // macrotask yield between so large evidence packs stay off the stall path.
  const rawCallRows: QueryRow[] = [];
  for (let start = 0; start < selectedAccessLogIds.length; start += AUDIT_EXPORT_BATCH_SIZE) {
    rawCallRows.push(
      ...rowsByJsonEach<QueryRow>(
        database,
        `SELECT * FROM access_log WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id ASC`,
        selectedAccessLogIds.slice(start, start + AUDIT_EXPORT_BATCH_SIZE)
      )
    );
    await yieldToEventLoop();
  }
  const selectedSet = new Set(selectedAccessLogIds);
  const turnIds = new Set<string>();
  for (const row of rawCallRows) {
    if (row.lucy_turn_id) turnIds.add(row.lucy_turn_id);
    const record = row as QueryRow & { effective_turn_id?: string | null; original_turn_id?: string | null };
    if (record.effective_turn_id) turnIds.add(record.effective_turn_id);
    if (record.original_turn_id) turnIds.add(record.original_turn_id);
  }
  try {
    for (let start = 0; start < selectedAccessLogIds.length; start += AUDIT_EXPORT_BATCH_SIZE) {
      const links = rowsByJsonEach<{ inferred_turn_id: string }>(
        database,
        `SELECT DISTINCT inferred_turn_id FROM inferred_turn_access_logs
         WHERE access_log_id IN (SELECT value FROM json_each(?))`,
        selectedAccessLogIds.slice(start, start + AUDIT_EXPORT_BATCH_SIZE)
      );
      for (const link of links) {
        if (link.inferred_turn_id) turnIds.add(link.inferred_turn_id);
      }
      await yieldToEventLoop();
    }
  } catch {
    // inferred join table optional on minimal audit fixtures
  }
  if (turnIds.size === 0) return headerOnly();

  const turnIdList = [...turnIds];
  ensureInquirySerialSchema(database);

  let inferredRows: Array<{
    inferred_turn_id: string;
    user_id: string;
    client: string | null;
    session_id: string | null;
    started_at: string;
    ended_at: string;
    business_call_count: number;
    tool_summary: string;
    source_summary: string;
    question_summary: string | null;
    confidence: string;
    inquiry_no: number | null;
  }> = [];
  let reportedRows: ReportedTurnRow[] = [];
  try {
    inferredRows = database
      .prepare(`SELECT * FROM inferred_turns WHERE inferred_turn_id IN (SELECT value FROM json_each(?)) ORDER BY started_at ASC`)
      .all(JSON.stringify(turnIdList)) as typeof inferredRows;
  } catch {
    inferredRows = [];
  }
  try {
    reportedRows = database
      .prepare(`SELECT * FROM conversation_turns WHERE turn_id IN (SELECT value FROM json_each(?)) ORDER BY created_at ASC`)
      .all(JSON.stringify(turnIdList)) as typeof reportedRows;
  } catch {
    reportedRows = [];
  }

  const bundle = loadTurnFactBundle(
    database,
    inferredRows.map((r) => r.inferred_turn_id),
    reportedRows.map((r) => r.turn_id)
  );
  const filterFacts = (facts: AccessFact[]) => facts.filter((f) => selectedSet.has(f.id));
  const built: TurnEntry[] = [];

  let builtIndex = 0;
  for (const row of inferredRows) {
    builtIndex += 1;
    if (builtIndex % AUDIT_EXPORT_BATCH_SIZE === 0) await yieldToEventLoop();
    const facts = filterFacts(bundle.inferred.get(row.inferred_turn_id) ?? []);
    if (facts.length === 0) continue;
    built.push(
      enrichTurnEntry(
        database,
        {
          id: row.inferred_turn_id,
          source: "inferred",
          inquiryNo: row.inquiry_no ?? undefined,
          userId: row.user_id,
          client: row.client ?? undefined,
          sessionId: row.session_id ?? undefined,
          startedAt: row.started_at,
          endedAt: row.ended_at,
          businessCallCount: row.business_call_count,
          linkedCallCount: 0,
          questionSummary: row.question_summary ?? undefined,
          confidence: row.confidence,
          tools: JSON.parse(row.tool_summary) as string[],
          sources: JSON.parse(row.source_summary) as TurnEntry["sources"]
        },
        0,
        facts
      )
    );
  }
  let reportedIndex = 0;
  for (const row of reportedRows) {
    reportedIndex += 1;
    if (reportedIndex % AUDIT_EXPORT_BATCH_SIZE === 0) await yieldToEventLoop();
    const facts = filterFacts(bundle.reportedByTurn.get(row.turn_id) ?? []);
    if (facts.length === 0) continue;
    const accessLogIds = facts.map((fact) => fact.id);
    built.push(
      enrichTurnEntry(
        database,
        {
          id: row.turn_id,
          source: "reported",
          inquiryNo: row.inquiry_no ?? undefined,
          questionSource: row.question_source ?? undefined,
          userId: row.user_id,
          client: row.client ?? undefined,
          sessionId: row.session_id ?? undefined,
          startedAt: row.created_at,
          endedAt: facts.length > 0 ? facts[facts.length - 1].ts : row.created_at,
          businessCallCount: facts.length,
          linkedCallCount: facts.length,
          questionSummary: row.question_summary ?? undefined,
          questionPreview: row.question_preview ?? undefined,
          ...reportedTurnCaptureFields(row),
          confidence: "high",
          tools: [...new Set(facts.map((fact) => fact.tool))],
          sources: sourcesForLogIds(accessLogIds, bundle.sources)
        },
        0,
        facts
      )
    );
  }

  if (built.length === 0) return headerOnly();
  const entries = attachPresentedInquiries(database, built);
  entries.sort((a, b) => (a.startedAt < b.startedAt ? -1 : a.startedAt > b.startedAt ? 1 : 0));
  return { csv: renderTurnCsv(entries), rowCount: entries.length };
}

export function renderTurnCsv(rows: TurnEntry[]): string {
  const lines = [
    TURN_CSV_HEADERS.join(","),
    ...rows.map((row) =>
      [
        row.inquiryNo ?? "",
        csvCell(row.correlationKey ?? row.id),
        csvCell(turnSourceLabel(row.source)),
        csvCell(row.userId),
        csvCell(row.client ?? ""),
        csvCell(row.sessionId ?? ""),
        csvCell(formatAuditLocalTimestamp(row.startedAt)),
        csvCell(row.startedAt),
        csvCell(formatAuditLocalTimestamp(row.endedAt)),
        csvCell(row.endedAt),
        row.turnSpanMs ?? "",
        csvCell(row.inquiryKind ? inquiryKindLabelZh(row.inquiryKind) : ""),
        csvCell(row.questionPreview ?? row.questionSummary ?? ""),
        row.linkedCallCount,
        row.businessCallCount,
        csvCell(row.tools.join(", ")),
        csvCell(row.sources.map((source) => source.physicalTable).join(", ")),
        row.totalCallDurationMs ?? "",
        row.maxCallDurationMs ?? "",
        row.slowCallCount ?? "",
        row.outcomeSummary?.ok ?? 0,
        row.outcomeSummary?.denied ?? 0,
        row.outcomeSummary?.error ?? 0,
        row.outcomeSummary?.budgetStop ?? 0,
        csvCell(row.reportedClient ?? ""),
        csvCell(row.reportedClientVersion ?? "")
      ].join(",")
    )
  ];
  return lines.join("\n");
}

/** Same text as `renderTurnCsv`, rendered in slices that yield to the event loop. */
export async function renderTurnCsvYielding(rows: TurnEntry[]): Promise<string> {
  const header = TURN_CSV_HEADERS.join(",");
  const bodies = await mapSlicesYielding(rows, (slice) => [renderTurnCsv(slice).slice(header.length + 1)]);
  return [header, ...bodies].join("\n");
}

/**
 * REQ-0314 PR2 ASPG-10: keyset batch size for streaming call/row exports.
 * 50 rows keeps one synchronous SQLite + formatting tick well under the
 * event-loop stall threshold on 2C/2Gi (~5–15 ms per batch).
 */
export const AUDIT_EXPORT_BATCH_SIZE = 50;
/**
 * REQ-0314 PR2 ASPG-10: turns/export hydrates each turn's linked calls in the
 * same tick. With the keyset cursor pushed into each UNION ALL leg, one batch
 * touches only `2 * batchSize` rows (~50 turns per tick is <25 ms).
 */
export const TURN_EXPORT_BATCH_SIZE = 50;

/**
 * REQ-0314 T8 — keyset batched turn iteration for CSV/ZIP exports.
 * Replaces the old `paginate: false` full-window load. Keeps the exact
 * `(started_at DESC, id DESC)` ordering and per-entry enrichment semantics, but
 * materializes only one keyset batch at a time and yields between batches.
 */
export async function* auditTurnExportBatches(
  database: Database.Database,
  q: TurnFilterQuery,
  batchSize = TURN_EXPORT_BATCH_SIZE
): AsyncGenerator<TurnEntry[]> {
  const source = q.source === "inferred" || q.source === "reported" ? q.source : "all";
  const windowHours = parseWindowHours(q.hours);
  const p95Ms = await queryP95LatencyMsAsync(database, windowHours);
  const sinceDefault = sinceIsoFromHours(windowHours);
  ensureInquirySerialSchema(database);
  ensureBackfillBeforeAllocate(database);
  if (source !== "reported" && process.env.LUCY_TURN_REBUILD_ON_READ === "1") {
    const cutoff = new Date(Date.now() - INFERRED_TURN_REBUILD_LOOKBACK_HOURS * 60 * 60 * 1000).toISOString();
    const targetUsers = q.user
      ? [q.user]
      : (database.prepare(`SELECT DISTINCT user_id FROM access_log WHERE ts >= ?`).all(cutoff) as Array<{ user_id: string }>).map((row) => row.user_id);
    for (const userId of targetUsers) {
      await rebuildInferredTurnsDebounced(userId);
    }
  }
  const ctx: TurnListWindow = { source, windowHours, p95Ms, sinceDefault };

  const turnIdRaw = (q.turnId ?? "").trim();
  const tableNeedle = (q.tableSearch ?? "").trim();
  const summaryNeedle = (q.q ?? "").trim();
  const outcomeFilter = q.outcome === "ok" || q.outcome === "error" || q.outcome === "denied" ? q.outcome : "";
  const user = (q.user ?? "").trim();
  const toolRaw = (q.tool ?? "").trim();
  const channelRaw = (q.channel ?? "").trim();

  // REQ-0314 PR2 R4: `turnId` deep-links (e.g. `?turnId=lucy_...`) used to fall
  // back to the synchronous paged loader (33k turns materialized on the main
  // thread, >8s livez stall). Exact/serial turn ids are now resolved in SQL via
  // the PKs; only non-ASCII fuzzy substrings keep the legacy fallback.
  const fastTurnId = !/[^\x00-\x7F]/.test(turnIdRaw);
  if (!tableNeedle && !summaryNeedle && !outcomeFilter && fastTurnId && !toolRaw && !channelRaw) {
    // Fast SQL keyset path (supports the common `user` filter too).
    const since = q.since ?? ctx.sinceDefault;
    const until = q.until ?? null;
    const kindFilter = parseInquiryKindFilter(q.inquiryKind);
    const bindBase: Record<string, string | number | null> = {
      since,
      until,
      sessionVisitPrefix: `${SESSION_VISIT_SUMMARY_PREFIX}%`
    };
    if (user) bindBase.user = user;

    // Mirror `matchesTurnIdFilter` semantics exactly:
    //  - pure digits -> `inquiryNo === Number(raw)`, where inquiryNo is the
    //    stored `inquiry_no` column falling back to `inquiry_correlation_serial`
    //    for rows whose column is still NULL (same COALESCE as buildLightTurnCandidates)
    //  - contains `lucy_` or `inf_` -> exact turn id (PK lookup)
    //  - otherwise -> case-insensitive substring match on the turn id
    let inferredTurnIdClause = "";
    let reportedTurnIdClause = "";
    if (turnIdRaw) {
      if (/^\d+$/.test(turnIdRaw)) {
        bindBase.turnIdNum = Number(turnIdRaw);
        const serialClause = (idColumn: string) =>
          `(inquiry_no = @turnIdNum OR (inquiry_no IS NULL AND ${idColumn} IN (` +
          `SELECT correlation_key FROM inquiry_correlation_serial WHERE inquiry_no = @turnIdNum)))`;
        inferredTurnIdClause = ` AND ${serialClause("inferred_turn_id")}`;
        reportedTurnIdClause = ` AND ${serialClause("turn_id")}`;
      } else if (turnIdRaw.includes("lucy_") || turnIdRaw.includes("inf_")) {
        bindBase.turnIdExact = turnIdRaw;
        inferredTurnIdClause = " AND inferred_turn_id = @turnIdExact";
        reportedTurnIdClause = " AND turn_id = @turnIdExact";
      } else {
        bindBase.turnIdNeedle = turnIdRaw.toLowerCase();
        inferredTurnIdClause = " AND instr(lower(inferred_turn_id), @turnIdNeedle) > 0";
        reportedTurnIdClause = " AND instr(lower(turn_id), @turnIdNeedle) > 0";
      }
    }

    const timeClause = (col: string) =>
      [
        `${col} >= @since`,
        until ? `${col} <= @until` : "",
        user ? "user_id = @user" : ""
      ]
        .filter(Boolean)
        .join(" AND ");
    const inferredTime = "started_at";
    const reportedTime = "created_at";
    const includeInferred = source !== "reported" && kindFilter !== "real";
    const includeReported =
      source !== "inferred" && kindFilter !== "unreported_query" && kindFilter !== "session_visit";
    if (!includeInferred && !includeReported) return;
    const inferredKindClause =
      kindFilter === "session_visit"
        ? ` AND ${sqlSessionVisitPredicate("question_summary")}`
        : kindFilter === "unreported_query" || kindFilter === "management"
          ? ` AND NOT (${sqlSessionVisitPredicate("question_summary")})`
          : "";
    const inferredWhere = `${timeClause(inferredTime)}${inferredTurnIdClause}${inferredKindClause}`;
    const reportedWhere = `${timeClause(reportedTime)}${reportedTurnIdClause}`;

    // REQ-0314 PR2 R5: push the keyset cursor + `ORDER BY ... DESC LIMIT @limit`
    // into EACH UNION ALL leg. Filtering/sorting the compound result outside
    // forced SQLite to materialize and sort the whole window (~33k rows) on
    // every batch (1,126 batches × 33k rows → 102 s export). With the pushdown
    // each leg rides `idx_it_started` / `idx_ct_created` and returns at most
    // `limit` rows; the outer merge only orders `2 * limit` rows.
    const legSql = (
      table: string,
      idColumn: string,
      sourceValue: "inferred" | "reported",
      timeColumn: string,
      where: string,
      withCursor: boolean
    ) =>
      `SELECT * FROM (
         SELECT ${idColumn} AS id, '${sourceValue}' AS source, ${timeColumn} AS started_at
           FROM ${table}
          WHERE ${where}${
            withCursor
              ? ` AND (${timeColumn} < @cursorStartedAt OR (${timeColumn} = @cursorStartedAt AND ${idColumn} < @cursorId))`
              : ""
          }
          ORDER BY ${timeColumn} DESC, ${idColumn} DESC
          LIMIT @limit
       )`;
    const pageSql = (withCursor: boolean): string => {
      const legs: string[] = [];
      if (includeInferred) {
        legs.push(
          legSql("inferred_turns", "inferred_turn_id", "inferred", inferredTime, inferredWhere, withCursor)
        );
      }
      if (includeReported) {
        legs.push(
          legSql("conversation_turns", "turn_id", "reported", reportedTime, reportedWhere, withCursor)
        );
      }
      return `SELECT id, source, started_at AS startedAt FROM (${legs.join(" UNION ALL ")})
              ORDER BY started_at DESC, id DESC
              LIMIT @limit`;
    };
    const pageStatements = new Map<boolean, ReturnType<Database.Database["prepare"]>>();
    let cursor: { startedAt: string; id: string } | null = null;
    while (true) {
      const withCursor = cursor !== null;
      let statement = pageStatements.get(withCursor);
      if (!statement) {
        statement = database.prepare(pageSql(withCursor));
        pageStatements.set(withCursor, statement);
      }
      const pageRows = statement.all({
        ...bindBase,
        ...(cursor ? { cursorStartedAt: cursor.startedAt, cursorId: cursor.id } : {}),
        limit: batchSize
      }) as Array<{ id: string; source: "inferred" | "reported"; startedAt: string }>;
      if (pageRows.length === 0) break;
      const inferredIds = pageRows.filter((row) => row.source === "inferred").map((row) => row.id);
      const reportedIds = pageRows.filter((row) => row.source === "reported").map((row) => row.id);
      const inferredRows = loadInferredRowsByIds(database, inferredIds);
      const reportedRows = loadReportedRowsByIds(database, reportedIds);
      const inferredRowById = new Map(inferredRows.map((row) => [row.inferred_turn_id, row]));
      const reportedRowById = new Map(reportedRows.map((row) => [row.turn_id, row]));
      const bundle = loadTurnFactBundle(database, inferredIds, reportedIds);
      const built: TurnEntry[] = [];
      for (const page of pageRows) {
        if (page.source === "inferred") {
          const row = inferredRowById.get(page.id);
          if (!row) continue;
          built.push(inferredTurnEntryFromRow(database, row, bundle.inferred.get(page.id) ?? [], ctx.p95Ms));
        } else {
          const row = reportedRowById.get(page.id);
          if (!row) continue;
          built.push(reportedTurnEntryFromRow(database, row, bundle.reportedByTurn.get(page.id) ?? [], bundle.sources, ctx.p95Ms));
        }
      }
      yield attachPresentedInquiries(database, built);
      const lastRow = pageRows[pageRows.length - 1]!;
      cursor = { startedAt: lastRow.startedAt, id: lastRow.id };
      await yieldToEventLoop();
      if (pageRows.length < batchSize) break;
    }
    return;
  }

  // Derived-filter fallback: reuse the existing paged path batch by batch.
  let offset = 0;
  while (true) {
    const page = await listAuditTurnEntriesPaged(database, q, { limit: batchSize, offset }, ctx);
    if (page.entries.length === 0) break;
    yield page.entries;
    offset += batchSize;
    await yieldToEventLoop();
    if (page.entries.length < batchSize || offset >= page.total) break;
  }
}

// `T` is the header element type (not the array type) so that `headers.map`
// yields `name: T` and `metadata[name]` stays indexable. With the array-level
// generic (`T extends readonly string[]`) the map callback degrades to
// `name: string` while `metadata` stays `Record<T[number], …>`, which TS cannot
// prove indexable (TS7053).
function csvFieldMetadataFields<T extends string>(
  headers: readonly T[],
  metadata: Record<T, Omit<CsvFieldMetadata, "name">>
): CsvFieldMetadata[] {
  return headers.map((name) => ({ name, ...metadata[name] }));
}

function buildAuditCsvFieldMetadata(kind: "calls" | "turns", generatedAt = new Date()) {
  if (kind === "calls") {
    return {
      schemaVersion: "audit-csv-field-metadata/v1",
      kind,
      title: "调用流水 CSV 字段说明",
      timezone: AUDIT_EXPORT_TIMEZONE,
      filenamePattern: "audit-calls-YYYYMMDD-HHmmss-000001.csv",
      generatedAt: generatedAt.toISOString(),
      fields: csvFieldMetadataFields(ACCESS_LOG_CSV_HEADERS, ACCESS_LOG_FIELD_METADATA)
    };
  }
  return {
    schemaVersion: "audit-csv-field-metadata/v1",
    kind,
    title: "问询记录 CSV 字段说明",
    timezone: AUDIT_EXPORT_TIMEZONE,
    filenamePattern: "audit-turns-YYYYMMDD-HHmmss-000001.csv",
    generatedAt: generatedAt.toISOString(),
    fields: csvFieldMetadataFields(TURN_CSV_HEADERS, TURN_FIELD_METADATA)
  };
}

// ─── T04b: v2 CSV columns (audit-trust-2026-10-19-r1) ──────────────────────────
//
// Contract §2.8 / §4.2. v2 EXTENDS the v1 header list with new audit-trust
// fields; v1 columns keep their original semantics. New consumers should use
// `tool_count_v2` (count(event_type = tool_call)) instead of legacy `tool_count`.
//
// v2 CSV path: GET /api/admin/audit/v2/export-metadata (this file).

const ACCESS_LOG_CSV_HEADERS_V2 = [
  // REQ-030-035 R9：v2 显式排除预算复盘扁平列（声明 ⊆ 实际；不扩散进 calls-v2）
  ...(ACCESS_LOG_CSV_HEADERS.filter(
    (h): h is Exclude<(typeof ACCESS_LOG_CSV_HEADERS)[number], BudgetRetrospectiveCsvHeader> =>
      !BUDGET_RETROSPECTIVE_HEADER_SET.has(h)
  )),
  // Spec 173 v0.3 / contract §2.3 — 4-axis status + event_type
  "event_type",
  "transport_sub_type",
  "transport_status",
  "authorization_status",
  "execution_status",
  "usability_status",
  // Spec 173 v0.3 / contract §2.1 — association_status + original/effective turn_id
  "association_status",
  "original_turn_id",
  "effective_turn_id",
  // Contract §2.1 — retry chain
  "attempt_id",
  "parent_attempt_id",
  // Contract §2.1 — instance generation (historical rows NULL)
  "instance_id",
  // Contract §2.3 / §4.1 — classification version
  "classification_version",
  // Contract §2.5.1 — digest (audit, not security)
  "digest_value",
  "digest_version",
  // Contract §2.2 — optional credential principal (NULL default)
  "credential_principal_id",
  // Contract §2.2 — explicit actor + actor_kind (server-resolved)
  "actor_id",
  "actor_type",
  // ─── Lucy v0.25 / L25-09（B27 / B13）：八桶主状态 + 规则版本 ──────────────
  "primary_status",
  "derivation_version",
  "delivery_status",
  "null_reason",
  "legacy_outcome",
  "digest_kind",
  "preview_version",
  "ingress_event_id",
  "endpoint_id",
  "ledger_seq",
  "error_category"
] as const;

const ACCESS_LOG_FIELD_METADATA_V2: Record<(typeof ACCESS_LOG_CSV_HEADERS_V2)[number], Omit<CsvFieldMetadata, "name">> = {
  // REQ-030-035 R9：v2 metadata 不得声明预算复盘列
  ...Object.fromEntries(
    Object.entries(ACCESS_LOG_FIELD_METADATA).filter(([key]) => !BUDGET_RETROSPECTIVE_HEADER_SET.has(key))
  ) as Record<Exclude<(typeof ACCESS_LOG_CSV_HEADERS)[number], BudgetRetrospectiveCsvHeader>, Omit<CsvFieldMetadata, "name">>,
  // B27 新增列的元数据已在 ACCESS_LOG_FIELD_METADATA 中声明（单一来源）。
  event_type: {
    label: "事件类型",
    format: "enum {tool_call, protocol, client_observation, audit_management}",
    description: "事件分类: tool_call (业务工具调用); protocol (MCP 协议方法; 含 handshake/probe/unknown_method/other 子类); client_observation (T06 受控客户端上报); audit_management (审计自身管理操作, T03+ 引入)。",
    trigger: "audit-trust-2026-10-19-r1 后写入; 历史行 NULL。"
  },
  transport_sub_type: {
    label: "传输子类型",
    format: "enum {handshake, probe, unknown_method, other}",
    description: "transport=protocol 时的细分子类。handshake=initialize/notifications/initialized/tools/list; probe=ping/resources/list/resources/templates/list/prompts/list/notifications/cancelled; unknown_method=server/discover 与其他未知方法; other=其他协议调用。",
    trigger: "event_type=protocol 时输出。"
  },
  transport_status: {
    label: "传输状态",
    format: "enum {succeeded, failed, unknown}",
    description: "Lucy 与直接对端的传输层观察。明确指 Lucy 与其通信对端观察, 不证明用户已收到结果 (对账另由 client_observation 提供)。",
    trigger: "audit-trust-2026-10-19-r1 后写入。"
  },
  authorization_status: {
    label: "授权状态",
    format: "enum {allowed, denied, not_evaluated, unknown}",
    description: "四轴之一。独立于 executionStatus; 字段歧义不冒充 denied (G0-03 caveat)。",
    trigger: "audit-trust-2026-10-19-r1 后写入。"
  },
  execution_status: {
    label: "执行状态",
    format: "enum {succeeded, failed, not_executed, interrupted, unknown}",
    description: "四轴之一。not_executed=未执行 (denied); interrupted=中断 (budget_stop)。",
    trigger: "audit-trust-2026-10-19-r1 后写入。"
  },
  usability_status: {
    label: "可用性状态",
    format: "enum {usable, empty, partial, metadata_missing, not_applicable, unknown}",
    description: "四轴之一。metadata_missing 用于字段歧义 (scan_missing/scan_failed/field_ambiguous); not_applicable 用于 (无 rowCount 概念)。",
    trigger: "audit-trust-2026-10-19-r1 后写入。"
  },
  association_status: {
    label: "关联状态",
    format: "enum {confirmed, candidate, unassigned, conflict, legacy_unverified}",
    description: "独立于 execution 的关联质量维度。confirmed 仅来自合法显式 turn 或 begin 自身; legacy_unverified 用于迁移前自动归因, 不允许静默升级 confirmed (T03a backfill)。",
    trigger: "audit-trust-2026-10-19-r1 后写入。"
  },
  original_turn_id: {
    label: "原始 turn id",
    format: "string|null",
    description: "准入时确定的 turn id。",
    trigger: "准入时记录的 turn id, 后续不允许被响应阶段覆盖。"
  },
  effective_turn_id: {
    label: "生效 turn id",
    format: "string|null",
    description: "经过 association_revisions replay 后的 turn id。原值与有效值分开保存 (contract §2.1)。",
    trigger: "audit-trust-2026-10-19-r1 后写入; 历史行 NULL。"
  },
  attempt_id: {
    label: "尝试 ID",
    format: "string|null",
    description: "同一受控任务的重试 attempt UUID。",
    trigger: "T07 重试链。"
  },
  parent_attempt_id: {
    label: "父 attempt ID",
    format: "string|null",
    description: "上一次 attempt 的 attempt_id, 重试链回溯。",
    trigger: "T07 重试链。"
  },
  instance_id: {
    label: "实例 ID",
    format: "string|null",
    description: "Lucy 启动实例唯一 ID, 配对 instance_start_generation。历史行 NULL (不写当前启动常量)。",
    trigger: "audit-trust-2026-10-19-r1 后写入。"
  },
  classification_version: {
    label: "分类版本",
    format: "string",
    description: "4 轴状态 + event_type 字典版本, 当前 audit-trust-2026-10-19-r1.v1。",
    trigger: "audit-trust-2026-10-19-r1 后写入。"
  },
  digest_value: {
    label: "响应摘要值",
    format: "string|null",
    description: "response_prepared 阶段规范化+脱敏字节的 SHA-256。prepared ≠ delivered ≠ client-reported; 对账不覆盖服务端事实。",
    trigger: "audit-trust-2026-10-19-r1 后写入。"
  },
  digest_version: {
    label: "摘要版本",
    format: "string|null",
    description: "摘要算法版本, 与 §2.5.1 digestVersion 对齐。",
    trigger: "audit-trust-2026-10-19-r1 后写入。"
  },
  credential_principal_id: {
    label: "凭证主体 ID",
    format: "string|null",
    description: "服务端持久凭证标识, 默认 NULL; 不作为安全主键 (EA-35)。",
    trigger: "可选新列, 仅在确需扩展时填写。"
  },
  actor_id: {
    label: "显式使用人",
    format: "string|null",
    description: "服务端信任路径写入的 actor id; 普通调用不可知时 NULL。Body / UA 不冒充。",
    trigger: "audit-trust-2026-10-19-r1 后写入。"
  },
  actor_type: {
    label: "使用人类型",
    format: "enum {person, automation}",
    description: "actor_id 类型; 不新增枚举。",
    trigger: "audit-trust-2026-10-19-r1 后写入。"
  }
};

function buildAuditCsvFieldMetadataV2(kind: "calls" | "turns", generatedAt = new Date()) {
  if (kind === "calls") {
    return {
      schemaVersion: "audit-csv-field-metadata/v2",
      kind,
      title: "调用流水 CSV 字段说明 (v2)",
      timezone: AUDIT_EXPORT_TIMEZONE,
      filenamePattern: "audit-calls-v2-YYYYMMDD-HHmmss-000001.csv",
      generatedAt: generatedAt.toISOString(),
      // v2 列说明; v1 字段沿用同 label/format 描述以保持消费者对账。
      fields: csvFieldMetadataFields(ACCESS_LOG_CSV_HEADERS_V2, ACCESS_LOG_FIELD_METADATA_V2),
      classificationVersion: "audit-trust-2026-10-19-r1.v1"
    };
  }
  return {
    schemaVersion: "audit-csv-field-metadata/v2",
    kind,
    title: "问询记录 CSV 字段说明 (v2)",
    timezone: AUDIT_EXPORT_TIMEZONE,
    filenamePattern: "audit-turns-v2-YYYYMMDD-HHmmss-000001.csv",
    generatedAt: generatedAt.toISOString(),
    fields: csvFieldMetadataFields(TURN_CSV_HEADERS, TURN_FIELD_METADATA),
    classificationVersion: "audit-trust-2026-10-19-r1.v1"
  };
}

/**
 * Spec 162 §8 / SC-21 — auth failures sharing the call timeline.
 *
 * The same time/user/client-ip filter applies, but the row type is separate:
 * an auth failure is never re-labelled as a tool call and never enters
 * access_log. `auth_failure_log.csv` in the evidence pack stays its own file.
 */
function buildAuthFailureWhere(q: AuthFailureWhereFilter): {
  where: string;
  params: Array<string | number>;
} {
  const conditions: string[] = [];
  const params: Array<string | number> = [];
  if (q.since) {
    conditions.push("ts >= ?");
    params.push(q.since);
  }
  if (q.until) {
    conditions.push("ts <= ?");
    params.push(q.until);
  }
  if (q.user) {
    conditions.push("user_id = ?");
    params.push(q.user);
  }
  if (q.clientIp) {
    conditions.push("IFNULL(client_ip, '') LIKE ?");
    params.push(`%${q.clientIp}%`);
  }
  if (typeof q.tokenHashPrefix === "string" && q.tokenHashPrefix.length > 0) {
    conditions.push("token_hash_prefix = ?");
    params.push(q.tokenHashPrefix);
  }
  return {
    where: conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "",
    params
  };
}

export function countAuthFailures(
  database: Awaited<ReturnType<typeof getAuditDb>>,
  q: AuthFailureWhereFilter
): number {
  const { where, params } = buildAuthFailureWhere(q);
  const row = database.prepare(`SELECT COUNT(*) AS cnt FROM auth_failure_log ${where}`).get(...params) as {
    cnt: number;
  };
  return row?.cnt ?? 0;
}

export function queryAuthFailures(
  database: Awaited<ReturnType<typeof getAuditDb>>,
  q: AuthFailureWhereFilter,
  limit = 50,
  offset = 0
): Array<{
  id: number;
  ts: string;
  reason: string;
  client_ip: string | null;
  user_agent: string | null;
  token_hash_prefix: string | null;
  user_id: string | null;
  token_label: string | null;
  request_id: string | null;
}> {
  const { where, params } = buildAuthFailureWhere(q);
  const sqlParams = [...params];
  let suffix = "";
  if (limit > 0) {
    suffix = " LIMIT ? OFFSET ?";
    sqlParams.push(limit, Math.max(0, offset));
  }
  const sql = `SELECT id, ts, reason, client_ip, user_agent, token_hash_prefix, user_id, token_label, request_id
     FROM auth_failure_log ${where} ORDER BY ts DESC, id DESC${suffix}`;
  return database.prepare(sql).all(...sqlParams) as never;
}

/**
 * Catch the audit projection up with the security ledger, then report whether it
 * is complete. A lagging or failed projection is `complete=false` with the lag;
 * callers must not present such a view as complete (Spec §5.2).
 */
async function auditProjectionStatus(database: Database.Database): Promise<ProjectionStatus> {
  const store = await getSecurityStore();
  const status: ProjectionStatus = store.ok
    ? projectionStatus(store.value, database)
    : { complete: false, cursor: 0, latestSeq: 0, lag: 0, delayMs: 0, reason: "security_store_unavailable" };
  recordProjectionStatus(status);
  triggerAuditProjection();
  return status;
}

/**
 * Export catch-up: wait until projection.cursor ≥ upperSeq (N26 追平口径).
 * Returns { caughtUp, lag } where lag = max(0, upperSeq - cursor) relative to S.
 * C4: relies on upperSeq (S) for lag calculation; events after S do not count.
 */
async function waitForProjectionCatchUp(
  database: Database.Database,
  upperSeq: number,
  deadlineMs: number,
  startedAt: number
): Promise<{ caughtUp: boolean; lag: number }> {
  const store = await getSecurityStore();
  if (!store.ok) return { caughtUp: false, lag: Math.max(1, upperSeq) };
  for (;;) {
    const status = projectionStatus(store.value, database);
    // N26: lag relative to S (not to latestSeq). cursor ≥ S means caught up.
    const lag = Math.max(0, upperSeq - status.cursor);
    recordProjectionStatus(status);
    if (lag === 0 && status.reason !== "security_store_unavailable" && status.latestSeq >= upperSeq) {
      return { caughtUp: true, lag: 0 };
    }
    if (Date.now() - startedAt >= deadlineMs) {
      return { caughtUp: false, lag: Math.max(1, lag) };
    }
    runProjection(store.value, database, { maxBatches: 1 });
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

/** P1-62: re-check session before a queued export starts (waiting revoke / epoch). */
async function revalidateHeavyExportRequest(request: { lucyAdmin?: { authMode?: string; admin?: unknown; session?: { jti: string } | null } }): Promise<void> {
  const ctx = request.lucyAdmin;
  if (ctx?.authMode === "open") return;
  if (!ctx?.admin) throw new ActorUnresolvedError();
  if (!ctx.session) return;
  const store = await getSecurityStore();
  if (!store.ok) {
    throw Object.assign(new Error("认证状态暂不可用，请稍后重试或联系部署人员"), {
      code: "AUTH_STATE_UNAVAILABLE",
      statusCode: 503
    });
  }
  const validation = store.value.validateSession(hashSessionJti(ctx.session.jti));
  if (!validation.ok) {
    throw Object.assign(new Error("认证状态暂不可用，请稍后重试或联系部署人员"), {
      code: "AUTH_STATE_UNAVAILABLE",
      statusCode: 503
    });
  }
  if (!validation.value.valid) throw new ActorUnresolvedError();
}

/** P1-62: acquire audit_export permit before DB open / CSV / zip build. */
function runAuditExportHeavy<T>(
  request: Parameters<typeof trustedActorFromRequest>[0],
  run: () => Promise<T>,
  options: { deadlineMs?: number } = {}
): Promise<T> {
  // P1-84 SC-07：公开快路径若触发重审计扫描，计数即非 0（无白名单例外）。
  notePublicEntryHeavyWork("heavyAuditScans");
  return withHeavyWorkPermit({
    class: "audit_export",
    identity: trustedActorFromRequest(request).actorId,
    deadlineMs: options.deadlineMs,
    revalidate: () => revalidateHeavyExportRequest(request),
    run: async () => {
      // REQ-0289 F09: legacy audit exports share the memory reserve table too.
      const admission = await tryReserveBackgroundHelper("audit_export");
      if (!admission.ok) throw new WorkloadCapacityBusyError();
      try {
        return await run();
      } finally {
        admission.release();
      }
    }
  });
}

/**
 * REQ-0127 UAT-AEC-02：仅实验室档（`LUCY_WEBUI_TEST_PROFILE=1`）接受
 * `x-lucy-uat-projection-lag`，把 complete 导出打成未追平。生产默认忽略该头。
 */
export function forcedUatProjectionLag(headers: { [key: string]: string | string[] | undefined }): number {
  if (process.env.LUCY_WEBUI_TEST_PROFILE !== "1") return 0;
  const raw = headers["x-lucy-uat-projection-lag"];
  const text = Array.isArray(raw) ? raw[0] : raw;
  const n = Number(text);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(Math.floor(n), 60);
}

function sendCallsCsvResponse(
  reply: { header: (name: string, value: string) => unknown; send: (body: unknown) => unknown },
  q: { bom?: string },
  rows: QueryRow[],
  options: { nextCursor?: string; maxId: number; toolBinding: ToolEchoBinding | null }
) {
  const withBom = q.bom === "1" || q.bom === "true";
  const header = ACCESS_LOG_CSV_HEADERS.join(",");
  const headerLen = header.length;
  const stream = Readable.from(
    (async function* () {
      if (withBom) yield String.fromCharCode(0xfeff);
      yield header;
      for (let index = 0; index < rows.length; index += AUDIT_EXPORT_BATCH_SIZE) {
        const slice = rows.slice(index, index + AUDIT_EXPORT_BATCH_SIZE);
        const rendered = renderAccessLogCsv(slice);
        yield `${String.fromCharCode(10)}${rendered.slice(headerLen + 1)}`;
        await yieldToEventLoop();
      }
    })()
  );
  reply.header("Content-Type", "text/csv; charset=utf-8");
  reply.header("Content-Disposition", `attachment; filename="${auditExportFilename("calls", "csv")}"`);
  reply.header("Cache-Control", "private, no-store");
  reply.header("X-Audit-Export-Row-Count", String(rows.length));
  reply.header("X-Lucy-Export-Row-Count", String(rows.length));
  if (options.nextCursor) {
    reply.header("X-Audit-Export-Next-Cursor", options.nextCursor);
    reply.header("X-Lucy-Export-Next-Cursor", options.nextCursor);
  }
  reply.header("X-Export-Max-Id", String(options.maxId));
  applyToolEchoHeadersFromBinding(reply, options.toolBinding);
  return reply.send(stream);
}

/**
 * REQ-0378 F05 / S5 — filtered calls CSV export bound to the list readToken.
 * Reuses the canonical filters, frozen time window and watermark bounds of the
 * original list view; continuation cursors stay bound to the same snapshot.
 */
async function exportTraceCallsCsv(input: {
  request: any;
  reply: any;
  q: AccessLogFilterQuery & { bom?: string; cursor?: string; limit?: string; maxId?: string };
}) {
  const { request, reply, q } = input;
  const prepared = await prepareTraceExportReadScope({
    view: "calls",
    query: q as Record<string, any>,
    request
  });
  if (!prepared.ok) {
    reply.code(prepared.result.status);
    for (const [key, value] of Object.entries(prepared.result.headers ?? {})) {
      reply.header(key, value);
    }
    reply.header("Cache-Control", "private, no-store");
    return prepared.result.body;
  }
  const database = await getAuditDb();
  const scope = prepared.scope;
  const stateError = verifyTraceExportScopeState(scope, database);
  if (stateError) {
    reply.code(stateError.status);
    for (const [key, value] of Object.entries(stateError.headers ?? {})) reply.header(key, value);
    reply.header("Cache-Control", "private, no-store");
    return stateError.body;
  }
  // SC-13 — deliveryState is a JS-side as-of settlement filter that never
  // enters the SQL predicate; the keyset CSV query cannot express it, so
  // reject explicitly instead of silently widening the exported row set.
  if (typeof scope.filters.deliveryState === "string" && scope.filters.deliveryState) {
    return exportErrorResponse(reply, 400, "AUDIT_TRACE_QUERY_INVALID");
  }
  const toolBinding = toolEchoBindingFromFilters(scope.filters as Record<string, unknown>);
  const subjectHash = traceSubjectHashOf(prepared.subjectId);
  const membershipGeneration = readMembershipGeneration(database);
  const cursorResolved = resolveExportCursor(q.cursor);
  if (!cursorResolved.ok) return exportErrorResponse(reply, cursorResolved.status, cursorResolved.code);
  if (cursorResolved.kind === "legacy") {
    return exportErrorResponse(reply, 400, "AUDIT_READ_TOKEN_INVALID");
  }
  let boundCursor: BoundExportCursorPayload | null = null;
  if (cursorResolved.kind === "bound") {
    const payload = cursorResolved.payload;
    if (payload.view !== "calls") {
      return exportErrorResponse(reply, 400, "AUDIT_READ_TOKEN_INVALID");
    }
    const mismatch = verifyBoundExportCursor({
      cursor: payload,
      view: "calls",
      subjectHash,
      currentMembershipGeneration: membershipGeneration,
      currentFilterHash: scope.filterHash,
      currentTool: toolBinding
    });
    if (mismatch) return exportErrorResponse(reply, mismatch.status, mismatch.code);
    if (
      payload.maxAccessLogId !== scope.watermark.maxCallId ||
      payload.asOf !== scope.watermark.asOfNow
    ) {
      return exportErrorResponse(reply, 400, "AUDIT_READ_TOKEN_INVALID");
    }
    boundCursor = payload;
  }
  const maxIdParsed = parseExportMaxId(q.maxId);
  if (!maxIdParsed.ok) return exportErrorResponse(reply, 400, "AUDIT_TRACE_QUERY_INVALID");
  // SC-13 — the trace export snapshot is the token watermark; an explicit
  // maxId is only an echo of that watermark, never a different (smaller) cut.
  const effectiveMaxId = scope.watermark.maxCallId;
  if (maxIdParsed.value !== null && maxIdParsed.value !== effectiveMaxId) {
    return exportErrorResponse(reply, 400, "AUDIT_READ_TOKEN_INVALID");
  }
  if (boundCursor && boundCursor.maxAccessLogId !== effectiveMaxId) {
    return exportErrorResponse(reply, 400, "AUDIT_READ_TOKEN_INVALID");
  }
  if (scope.monitorSnapshot) {
    if (scope.monitorSnapshot.maxAccessLogId !== effectiveMaxId) {
      return exportErrorResponse(reply, 409, "MONITOR_SNAPSHOT_EXPIRED");
    }
    return exportMonitorSnapshotCallsCsv({
      reply,
      q,
      database,
      scope,
      selection: scope.monitorSnapshot,
      subjectHash,
      membershipGeneration,
      toolBinding,
      boundCursor,
      effectiveMaxId
    });
  }
  const exportQuery = buildTraceCallsExportQuery(database, scope.filters, scope.watermark);
  const conditions = [...exportQuery.conditions];
  const exportParams: Record<string, unknown> = { ...exportQuery.params };
  if (boundCursor) {
    conditions.push(
      "(access_log.ts < @exportCursorTs OR (access_log.ts = @exportCursorTs AND access_log.id < @exportCursorId))"
    );
    exportParams.exportCursorTs = boundCursor.pos.ts;
    exportParams.exportCursorId = boundCursor.pos.id;
  }
  const pageSize = Math.min(
    Math.max(parseInt(q.limit ?? "", 10) || auditExportMaxRows(), 1),
    auditExportMaxRows()
  );
  const fetchLimit = pageSize + 1;
  const fetched: QueryRow[] = [];
  let batchCursor: { ts: string; id: number } | null = null;
  while (fetched.length < fetchLimit) {
    const batchConds = [...conditions];
    const batchLimit = Math.min(AUDIT_EXPORT_BATCH_SIZE, fetchLimit - fetched.length);
    const batchParams: Record<string, unknown> = { ...exportParams, batchLimit };
    if (batchCursor) {
      batchConds.push("(access_log.ts < @batchCursorTs OR (access_log.ts = @batchCursorTs AND access_log.id < @batchCursorId))");
      batchParams.batchCursorTs = batchCursor.ts;
      batchParams.batchCursorId = batchCursor.id;
    }
    const batchWhere = batchConds.length > 0 ? `WHERE ${batchConds.join(" AND ")}` : "";
    const batchRows = database
      .prepare(
        `SELECT ${exportQuery.selectSql} FROM ${exportQuery.fromSql} ${batchWhere}
          ORDER BY access_log.ts DESC, access_log.id DESC LIMIT @batchLimit`
      )
      .all(batchParams) as QueryRow[];
    if (batchRows.length === 0) break;
    fetched.push(...batchRows);
    const lastBatch = batchRows[batchRows.length - 1]!;
    batchCursor = { ts: String(lastBatch.ts), id: Number(lastBatch.id) };
    await yieldToEventLoop();
    if (batchRows.length < batchLimit) break;
  }
  const hasMore = fetched.length > pageSize;
  const rows = await presentCallRowsYielding(database, hasMore ? fetched.slice(0, pageSize) : fetched);
  // SC-13 — batching and row presentation yield; re-check expiry, history
  // floor and permission generation before committing any CSV bytes/headers.
  const postBatchStateError = verifyTraceExportScopeState(scope, database);
  if (postBatchStateError) {
    reply.code(postBatchStateError.status);
    for (const [key, value] of Object.entries(postBatchStateError.headers ?? {})) {
      reply.header(key, value);
    }
    reply.header("Cache-Control", "private, no-store");
    return postBatchStateError.body;
  }
  const last = fetched[pageSize - 1] ?? fetched[fetched.length - 1];
  const nextCursor = hasMore && last
    ? encodeBoundExportCursor({
        v: 1,
        view: "calls",
        pos: { ts: String(last.ts), id: Number(last.id) },
        subjectHash,
        filterHash: scope.filterHash,
        mappingVersion: MCP_TOOL_MAPPING_VERSION,
        tool: toolBinding,
        membershipGeneration,
        maxAccessLogId: effectiveMaxId,
        asOf: scope.watermark.asOfNow,
        filters: scope.filters as Record<string, unknown>
      })
    : undefined;
  return sendCallsCsvResponse(reply, q, rows, { nextCursor, maxId: effectiveMaxId, toolBinding });
}

/**
 * REQ-0397 — comparable CSV export bound to a call-monitor snapshot.
 * Replays the exact ranking predicate, verifies the bound set digest before and
 * after batching, and binds continuation cursors to the same snapshot.
 */
async function exportMonitorSnapshotCallsCsv(input: {
  reply: any;
  q: AccessLogFilterQuery & { bom?: string; cursor?: string; limit?: string; maxId?: string };
  database: Database.Database;
  scope: TraceExportReadScope;
  selection: MonitorSnapshotSelection;
  subjectHash: string;
  membershipGeneration: number;
  toolBinding: ToolEchoBinding | null;
  boundCursor: BoundExportCursorPayload | null;
  effectiveMaxId: number;
}) {
  const {
    reply,
    q,
    database,
    scope,
    selection,
    subjectHash,
    membershipGeneration,
    toolBinding,
    boundCursor,
    effectiveMaxId
  } = input;
  const pageSize = Math.min(
    Math.max(parseInt(q.limit ?? "", 10) || auditExportMaxRows(), 1),
    auditExportMaxRows()
  );
  let pageRaw: QueryRow[] = [];
  let hasMore = false;
  try {
    const scanned = await scanMonitorSnapshotPageYielding(database, selection, {
      kind: "after",
      after: boundCursor ? boundCursor.pos : null,
      limit: pageSize + 1
    });
    hasMore = scanned.pageIds.length > pageSize;
    const pageIds = hasMore ? scanned.pageIds.slice(0, pageSize) : scanned.pageIds;
    const byId = new Map<number, QueryRow>();
    for (let start = 0; start < pageIds.length; start += MONITOR_SNAPSHOT_PAGE_LOAD_CHUNK_SIZE) {
      const chunk = pageIds.slice(start, start + MONITOR_SNAPSHOT_PAGE_LOAD_CHUNK_SIZE);
      const placeholders = chunk.map(() => "?").join(", ");
      const loaded = database
        .prepare(`SELECT * FROM access_log WHERE id IN (${placeholders})`)
        .all(...chunk) as QueryRow[];
      for (const row of loaded) byId.set(Number(row.id), row);
      await yieldToEventLoop();
    }
    for (const id of pageIds) {
      const row = byId.get(id);
      if (!row) throw new MonitorSnapshotExpiredError("monitor snapshot set changed");
      pageRaw.push(row);
    }
  } catch (error) {
    if (isMonitorSnapshotExpiredError(error)) {
      return exportErrorResponse(reply, 409, "MONITOR_SNAPSHOT_EXPIRED");
    }
    throw error;
  }
  const rows = await presentCallRowsYielding(database, pageRaw);
  const postStateError = verifyTraceExportScopeState(scope, database);
  if (postStateError) {
    reply.code(postStateError.status);
    for (const [key, value] of Object.entries(postStateError.headers ?? {})) reply.header(key, value);
    reply.header("Cache-Control", "private, no-store");
    return postStateError.body;
  }
  // Re-verify the snapshot set after yielding and row presentation.
  try {
    await scanMonitorSnapshotPageYielding(database, selection, { kind: "offset", offset: 0, limit: 0 });
  } catch (error) {
    if (isMonitorSnapshotExpiredError(error)) {
      return exportErrorResponse(reply, 409, "MONITOR_SNAPSHOT_EXPIRED");
    }
    throw error;
  }
  const postStateError2 = verifyTraceExportScopeState(scope, database);
  if (postStateError2) {
    reply.code(postStateError2.status);
    for (const [key, value] of Object.entries(postStateError2.headers ?? {})) {
      reply.header(key, value);
    }
    reply.header("Cache-Control", "private, no-store");
    return postStateError2.body;
  }
  const last = pageRaw[pageRaw.length - 1];
  const nextCursor = hasMore && last
    ? encodeBoundExportCursor({
        v: 1,
        view: "calls",
        pos: { ts: String(last.ts), id: Number(last.id) },
        subjectHash,
        filterHash: scope.filterHash,
        mappingVersion: MCP_TOOL_MAPPING_VERSION,
        tool: toolBinding,
        membershipGeneration,
        maxAccessLogId: effectiveMaxId,
        asOf: scope.watermark.asOfNow,
        filters: scope.filters as Record<string, unknown>
      })
    : undefined;
  return sendCallsCsvResponse(reply, q, rows, { nextCursor, maxId: effectiveMaxId, toolBinding });
}

export function registerAuditRoutes(app: FastifyInstance) {
  // Isolate in-memory TTL caches per Fastify server lifecycle so a newly
  // created server instance (e.g. across test cases sharing the process-level
  // audit DB) never serves stale responses cached by a closed server.
  // Production calls `registerAuditRoutes` once before `listen()` + prewarm.
  auditSourcesCache.clear();
  auditSummaryCache.clear();
  app.addHook("onClose", async () => {
    auditSourcesCache.clear();
    auditSummaryCache.clear();
  });

  app.get<{
    Querystring: {
      requestId?: string;
      ref?: string;
    };
  }>("/api/admin/audit/query-artifacts", async (request, reply) => {
    const requestId = request.query.requestId?.trim();
    const refParam = request.query.ref?.trim();
    if (!requestId && !refParam) {
      reply.code(400);
      return { ok: false, error: { code: "ERR_INVALID_QUERY", message: "requestId or ref is required" } };
    }

    const database = await getAuditDb();
    let artifactRef = refParam ?? "";
    let accessLogId: number | null = null;
    let queryHash: string | null = null;
    let tool: string | null = null;

    if (requestId) {
      const row = database
        .prepare(
          `SELECT id, query_artifact_ref, query_hash, tool
           FROM access_log
           WHERE request_id = ?
           ORDER BY id DESC
           LIMIT 1`
        )
        .get(requestId) as
        | {
            id: number;
            query_artifact_ref: string | null;
            query_hash: string | null;
            tool: string;
          }
        | undefined;
      if (!row?.query_artifact_ref) {
        reply.code(404);
        return {
          ok: false,
          error: { code: "ERR_QUERY_ARTIFACT_NOT_FOUND", message: "no query artifact for requestId" }
        };
      }
      artifactRef = row.query_artifact_ref;
      accessLogId = row.id;
      queryHash = row.query_hash;
      tool = row.tool;
    }

    const actor = trustedActorFromRequest(request).actorId;
    const ts = new Date().toISOString();
    const insertAccess = database.prepare(`
      INSERT INTO query_artifact_access_log
        (ts, actor, artifact_ref, request_id, query_hash, access_log_id, outcome, error_detail)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    try {
      const loaded = await readQueryArtifact(artifactRef);
      if (!loaded) {
        insertAccess.run(ts, actor, artifactRef, requestId ?? null, queryHash, accessLogId, "not_found", null);
        reply.code(404);
        return {
          ok: false,
          error: { code: "ERR_QUERY_ARTIFACT_NOT_FOUND", message: "query artifact file missing" }
        };
      }
      insertAccess.run(
        ts,
        actor,
        artifactRef,
        loaded.record.requestId,
        loaded.record.queryHash,
        accessLogId,
        "ok",
        null
      );
      return {
        ok: true,
        data: {
          ref: loaded.record.ref,
          kind: loaded.record.kind,
          tool: loaded.record.tool ?? tool,
          requestId: loaded.record.requestId,
          traceId: loaded.record.traceId,
          queryHash: loaded.record.queryHash,
          createdAt: loaded.record.createdAt,
          plaintext: loaded.plaintext,
          accessLogId
        }
      };
    } catch (error) {
      const code = (error as { code?: string }).code;
      const statusCode = (error as { statusCode?: number }).statusCode ?? 500;
      const message = error instanceof Error ? error.message : String(error);
      insertAccess.run(ts, actor, artifactRef, requestId ?? null, queryHash, accessLogId, "error", message.slice(0, 300));
      reply.code(statusCode);
      return {
        ok: false,
        error: {
          code: code ?? "ERR_QUERY_ARTIFACT_READ",
          message
        }
      };
    }
  });

  app.get<{
    Querystring: {
      targetId?: string;
      filePath?: string;
      assetKind?: string;
      changeType?: string;
      source?: string;
      since?: string;
      until?: string;
      limit?: string;
      offset?: string;
      /** Filter by write lifecycle state. Default: committed. */
      writeStatus?: string;
    };
  }>("/api/admin/config-audit", async (request, reply) => {
    const q = request.query;
    const limit = Math.min(parseInt(q.limit ?? "50", 10) || 50, 500);
    const offset = parseInt(q.offset ?? "0", 10) || 0;
    const writeStatusFilter = parseConfigAuditWriteStatus(q.writeStatus);
    if (writeStatusFilter === null) {
      reply.code(400);
      reply.header("Cache-Control", "private, no-store");
      return {
        ok: false,
        error: {
          code: "INVALID_WRITE_STATUS",
          message: `writeStatus 参数不合法，允许值为：${CONFIG_AUDIT_WRITE_STATUS_VALUES.join(", ")}。`,
          detail: { allowedValues: [...CONFIG_AUDIT_WRITE_STATUS_VALUES], received: q.writeStatus }
        }
      };
    }
    const params: Record<string, string | null> = {
      targetId: q.targetId ?? null,
      filePath: q.filePath ? `%${q.filePath}%` : null,
      assetKind: q.assetKind ?? null,
      changeType: q.changeType ?? null,
      source: q.source ?? null,
      since: q.since ?? null,
      until: q.until ?? null,
      wsFilter: null
    };
    const conditions: string[] = [];
    if (params.targetId) conditions.push("target_id = @targetId");
    if (params.filePath) conditions.push("file_path LIKE @filePath");
    if (params.assetKind) conditions.push("asset_kind = @assetKind");
    if (params.changeType) conditions.push("change_type = @changeType");
    if (params.source) conditions.push("source = @source");
    if (params.since) conditions.push("ts >= @since");
    if (params.until) conditions.push("ts <= @until");
    const wsCond = buildConfigAuditWriteStatusCondition(writeStatusFilter);
    if (wsCond.sql) {
      conditions.push(wsCond.sql);
      params.wsFilter = wsCond.value;
    }
    const database = await getAuditDb();
    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const total = database.prepare(`SELECT COUNT(*) AS cnt FROM config_change_log ${where}`).get(params) as { cnt: number };
    const rows = database.prepare(`
      SELECT id, ts, actor, actor_type, source, session_id, file_path, change_type, asset_kind, operation,
             target_id, old_summary, new_summary, diff, request_id, write_status, error_reason
      FROM config_change_log ${where}
      ORDER BY ts DESC
      LIMIT ${limit} OFFSET ${offset}
    `).all(params) as Array<{
      id: number;
      ts: string;
      actor: string;
      actor_type: string;
      source: string | null;
      session_id: string | null;
      file_path: string;
      change_type: string;
      asset_kind: ConfigAuditAssetKind;
      operation: string | null;
      target_id: string | null;
      old_summary: string | null;
      new_summary: string | null;
      diff: string | null;
      request_id: string | null;
      write_status: ConfigAuditWriteStatus;
      error_reason: string | null;
    }>;

    return {
      ok: true,
      data: {
        total: total.cnt,
        writeStatus: writeStatusFilter,
        actorMode: "single_local_admin",
        actorNotice: "当前为单管理员模式，actor=local-admin 仅表示本机管理入口，不具备多人问责语义。",
        entries: rows.map((row) => ({
          id: row.id,
          ts: row.ts,
          actor: row.actor,
          actorType: row.actor_type as ConfigAuditActorType,
          source: row.source ?? undefined,
          sessionId: row.session_id ?? undefined,
          filePath: row.file_path,
          changeType: row.change_type,
          assetKind: row.asset_kind,
          operation: row.operation ?? undefined,
          targetId: row.target_id ?? undefined,
          // T10 — defensively re-apply canonical redaction at the export boundary.
          // The DB already stores redacted text via `auditDiffForContent` and
          // `redactAuditSummary`, but a row that pre-dates that path (or a row
          // written by a future bypass) must not leak a raw password hash or
          // token value to an admin UI / JSON export.
          oldSummary: row.old_summary ? redactSensitive(JSON.parse(row.old_summary)) : undefined,
          newSummary: row.new_summary ? redactSensitive(JSON.parse(row.new_summary)) : undefined,
          diff: row.diff ? redactAuditDiff(row.diff) : undefined,
          requestId: row.request_id ?? undefined,
          writeStatus: row.write_status,
          errorReason: redactConfigAuditErrorReason(row.error_reason) ?? undefined
        }))
      }
    };
  });

  app.get<{
    Querystring: {
      targetId?: string;
      filePath?: string;
      assetKind?: string;
      changeType?: string;
      source?: string;
      since?: string;
      until?: string;
      /** Filter by write lifecycle state. Default: committed. */
      writeStatus?: string;
    };
  }>("/api/admin/config-audit/export.csv", async (request, reply) => {
    const q = request.query;
    const writeStatusFilter = parseConfigAuditWriteStatus(q.writeStatus);
    if (writeStatusFilter === null) {
      reply.code(400);
      reply.header("Cache-Control", "private, no-store");
      return {
        ok: false,
        error: {
          code: "INVALID_WRITE_STATUS",
          message: `writeStatus 参数不合法，允许值为：${CONFIG_AUDIT_WRITE_STATUS_VALUES.join(", ")}。`,
          detail: { allowedValues: [...CONFIG_AUDIT_WRITE_STATUS_VALUES], received: q.writeStatus }
        }
      };
    }
    const params: Record<string, string | null> = {
      targetId: q.targetId ?? null,
      filePath: q.filePath ? `%${q.filePath}%` : null,
      assetKind: q.assetKind ?? null,
      changeType: q.changeType ?? null,
      source: q.source ?? null,
      since: q.since ?? null,
      until: q.until ?? null,
      wsFilter: null
    };
    const conditions: string[] = [];
    if (params.targetId) conditions.push("target_id = @targetId");
    if (params.filePath) conditions.push("file_path LIKE @filePath");
    if (params.assetKind) conditions.push("asset_kind = @assetKind");
    if (params.changeType) conditions.push("change_type = @changeType");
    if (params.source) conditions.push("source = @source");
    if (params.since) conditions.push("ts >= @since");
    if (params.until) conditions.push("ts <= @until");
    const wsCond = buildConfigAuditWriteStatusCondition(writeStatusFilter);
    if (wsCond.sql) {
      conditions.push(wsCond.sql);
      params.wsFilter = wsCond.value;
    }
    const database = await getAuditDb();
    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const rows = database.prepare(`
      SELECT ts, actor, source, file_path, change_type, asset_kind, target_id, write_status, error_reason
      FROM config_change_log ${where}
      ORDER BY ts DESC
    `).all(params) as Array<{
      ts: string;
      actor: string;
      source: string | null;
      file_path: string;
      change_type: string;
      asset_kind: ConfigAuditAssetKind;
      target_id: string | null;
      write_status: ConfigAuditWriteStatus;
      error_reason: string | null;
    }>;

    const dateStr = formatConfigAuditExportFilenameStamp();
    const csvLines = [
      CONFIG_AUDIT_CSV_HEADERS_FULL.join(","),
      ...rows.map((row) =>
        [
          csvCell(formatConfigAuditTs(row.ts)),
          csvCell(actorLabel(row.actor)),
          csvCell(sourceLabel(row.source)),
          csvCell(assetKindLabel(row.asset_kind)),
          csvCell(changeTypeLabel(row.change_type)),
          csvCell(targetLabel(row.target_id)),
          csvCell(row.file_path),
          csvCell(row.write_status),
          csvCell(redactConfigAuditErrorReason(row.error_reason) ?? "")
        ].join(",")
      )
    ];

    reply.header("Content-Type", "text/csv; charset=utf-8");
    reply.header("Content-Disposition", `attachment; filename="config-audit-${dateStr}.csv"`);
    return reply.send(`\uFEFF${csvLines.join("\n")}`);
  });

  // P1-36 §5.1：只读诊断。`sqlite.foreign_keys` 是**服务单例连接**的实际 PRAGMA 值
  // （PRAGMA 逐连接生效，另开连接自查不能代表服务）；`writeHealth.pendingWrites` 供 UAT
  // 在两次导出之间确认审计写入已排空。
  app.get("/api/admin/audit/status", async () => {
    const sqlite = await getAuditSqliteStatus();
    return {
      sqlite: {
        foreign_keys: sqlite.foreignKeys,
        foreign_key_children: sqlite.foreignKeyChildren,
        foreign_key_violations: sqlite.foreignKeyViolations
      },
      writeHealth: readAuditWriteHealth()
    };
  });

  app.get<{
    Querystring: { since?: string; until?: string; hours?: string };
  }>("/api/admin/audit/sources", async (request, reply) => {
    // REQ-0314 T7: bounded window (default 30d, max 31d), SQL GROUP BY,
    // read-only Worker, and 30s TTL cache. The connection identity still comes
    // from `access_log_sources.connection_id` (full triple); rows without a
    // recorded source keep the explicit `unknown` bucket fallback.
    const parsedWindow = resolveAuditSourcesWindow(request.query ?? {});
    if (!parsedWindow.ok) {
      reply.code(400);
      reply.header("Cache-Control", "private, no-store");
      return {
        ok: false,
        error: {
          code: parsedWindow.code,
          message: parsedWindow.message,
          detail: parsedWindow.detail
        }
      };
    }
    const effectiveWindow = parsedWindow.window;
    const database = await getAuditDb();
    const dbPath =
      (database as unknown as { name?: string }).name ?? process.env.LUCY_AUDIT_DB ?? "";
    // REQ-0314 PR2 scale UAT (ASPG-09): a defaulted window resolves `until` to
    // `new Date().toISOString()` with millisecond precision, so keying by the
    // resolved timestamps made every default-window call a cache miss. Key the
    // default window by its fixed length instead; explicit windows still key
    // by exact `since|until`.
    const defaultDays = AUDIT_SOURCES_DEFAULT_WINDOW_HOURS / 24;
    const cacheKey = effectiveWindow.defaulted
      ? `${dbPath}|default|${defaultDays}d`
      : `${dbPath}|${effectiveWindow.since}|${effectiveWindow.until}`;

    let result = getAuditSourcesFromCache(cacheKey);
    if (!result && auditSourcesPrewarmPromise) {
      // Startup prewarm in flight: wait for it instead of spawning a second
      // worker and paying the cold cost twice.
      await auditSourcesPrewarmPromise.catch(() => undefined);
      result = getAuditSourcesFromCache(cacheKey);
    }
    if (!result) {
      const isMemoryDb =
        !dbPath ||
        dbPath === ":memory:" ||
        Boolean((database as unknown as { memory?: unknown }).memory);
      let actorId = "audit-sources";
      try {
        actorId = trustedActorFromRequest(request).actorId;
      } catch {
        /* open/test fallback identity */
      }
      try {
        result = await submitHeavyWork({
          class: "audit_summary",
          identity: actorId,
          deadlineMs: 5_000,
          ...(request.signal ? { signal: request.signal } : {}),
          run: (ctx) => {
            const input = { since: effectiveWindow.since, until: effectiveWindow.until };
            if (isMemoryDb) {
              return Promise.resolve(runAuditSourcesCore(input, database));
            }
            const handle = spawnAuditSourcesWorker(
              { dbPath, input },
              { signal: ctx.signal }
            );
            ctx.registerSettle(handle.settled);
            return handle.result;
          }
        });
      } catch (err) {
        if (
          err instanceof WorkloadCapacityBusyError ||
          err instanceof AuditSourcesTimeoutError ||
          err instanceof AuditSourcesOverloadedError
        ) {
          const retryAfter = 3;
          reply.code(503);
          reply.header("Retry-After", String(retryAfter));
          reply.header("Cache-Control", "private, no-store");
          return {
            ok: false,
            error: {
              code: "AUDIT_QUERY_BUSY",
              message: "调用来源统计任务较多，请稍后重试。",
              detail: { retryAfterSeconds: retryAfter }
            }
          };
        }
        throw err;
      }
      setAuditSourcesInCache(cacheKey, result);
    }

    return {
      ok: true,
      data: {
        connections: result.connections,
        schemas: result.schemas,
        topTables: result.topTables,
        deniedTables: result.deniedTables,
        // REQ-0314 SC-09: explicit `tables` alias alongside legacy topTables.
        tables: result.topTables,
        effectiveWindow
      }
    };
  });

  // GET /api/admin/audit/:id/sources — per-log-row source detail (distinct from the
  // aggregate GET /api/admin/audit/sources above, which summarizes across all rows).
  app.get<{ Params: { id: string } }>("/api/admin/audit/:id/sources", async (request, reply) => {
    const accessLogId = Number(request.params.id);
    if (!Number.isInteger(accessLogId) || accessLogId <= 0) {
      reply.code(400);
      return { ok: false, error: "invalid id" };
    }
    const database = await getAuditDb();
    const rows = database.prepare(`
      SELECT id, access_log_id, ts, user_id, tool, connection_id, schema_name, source_name,
             physical_table, extraction_method, confidence, created_at
      FROM access_log_sources
      WHERE access_log_id = ?
      ORDER BY id ASC
    `).all(accessLogId) as Array<{
      id: number;
      access_log_id: number;
      ts: string;
      user_id: string;
      tool: string;
      connection_id: string | null;
      schema_name: string | null;
      source_name: string | null;
      physical_table: string;
      extraction_method: string;
      confidence: string;
      created_at: string;
    }>;

    return {
      ok: true,
      data: {
        accessLogId,
        sources: rows.map((row) => ({
          id: row.id,
          ts: row.ts,
          userId: row.user_id,
          tool: row.tool,
          connectionId: row.connection_id,
          schemaName: row.schema_name,
          sourceName: row.source_name,
          physicalTable: row.physical_table,
          extractionMethod: row.extraction_method,
          confidence: row.confidence,
          createdAt: row.created_at
        }))
      }
    };
  });

  // GET /api/admin/audit
  app.get<{
    Querystring: AccessLogFilterQuery & {
      limit?: string;
      offset?: string;
      includeAuthFailures?: string;
      traceSchema?: string;
      traceDetail?: string;
      readToken?: string;
      /** Pass "1" to also compute heavy aggregates (protocolCalls, primaryStatus, etc.). */
      includeSummary?: string;
    };
  }>("/api/admin/audit", async (request, reply) => {
    // P1-84 SC-07：列表读含全表扫描（scale 下单同步段秒级），同样属重审计扫描。
    notePublicEntryHeavyWork("heavyAuditScans");
    const q = request.query;

    // Exact numeric eventId ⇒ PK lookup; exempt from window guard so deep-links work regardless of age.
    const exactEventLookup = /^\d+$/.test(q.eventId?.trim() ?? "") && !q.since && !q.until;

    // ─── Window guard (applies to all paths including trace) ─────────────────
    // Window guard is bypassed only for exact numeric eventId deep-links.
    let effectiveWindow: AuditEffectiveWindow | null = null;
    if (!exactEventLookup) {
      const windowResult = resolveAuditWindow(q.since, q.until);
      if ("invalid" in windowResult) {
        reply.code(400);
        reply.header("Cache-Control", "private, no-store");
        return {
          ok: false,
          error: {
            code: "AUDIT_INVALID_TIMESTAMP",
            message: `${windowResult.param} 参数不是合法的 ISO 8601 时间戳。`,
            detail: { param: windowResult.param, value: windowResult.value }
          }
        };
      }
      effectiveWindow = windowResult;
      const spanDays = windowSpanDays(effectiveWindow.since, effectiveWindow.until);
      if (spanDays < 0) {
        reply.code(400);
        reply.header("Cache-Control", "private, no-store");
        return {
          ok: false,
          error: {
            code: "AUDIT_INVALID_TIME_RANGE",
            message: "since 不能晚于 until，请检查时间范围。",
            detail: {}
          }
        };
      }
      if (spanDays > AUDIT_MAX_WINDOW_DAYS) {
        const requestedDays = Math.ceil(spanDays * 10) / 10;
        reply.code(400);
        reply.header("Cache-Control", "private, no-store");
        return {
          ok: false,
          error: {
            code: "AUDIT_TIME_RANGE_EXCEEDED",
            message: "单次审计查询时间窗不能超过 31 天，请缩小时间范围后重试。",
            detail: { maxDays: 31, requestedDays }
          }
        };
      }
    }

    const schemaMode = traceSchemaMode(q as Record<string, any>);
    if (schemaMode !== "trace" && Object.prototype.hasOwnProperty.call(q, "monitorSnapshot")) {
      reply.code(409);
      reply.header("Cache-Control", "private, no-store");
      return {
        ok: false,
        error: {
          code: "MONITOR_SNAPSHOT_EXPIRED",
          message: "调用监控快照已失效，请返回调用监控重新查询",
          retryable: true
        }
      };
    }
    if (schemaMode === "unsupported") {
      const result = traceSchemaUnsupportedResult();
      reply.code(result.status);
      reply.header("Cache-Control", "private, no-store");
      return result.body;
    }
    if (schemaMode === "trace") {
      const traceDb = await getAuditDb();
      // Inject enforced window for fresh requests; token-based pagination keeps its encoded window.
      const traceQuery = (effectiveWindow !== null && q.readToken === undefined)
        ? { ...q as Record<string, any>, since: effectiveWindow.since, until: effectiveWindow.until }
        : q as Record<string, any>;
      const result = await handleTraceCallsList({
        query: traceQuery,
        database: traceDb,
        request
      });
      for (const [key, value] of Object.entries(result.headers ?? {})) reply.header(key, value);
      reply.code(result.status);
      reply.header("Cache-Control", "private, no-store");
      // Merge effectiveWindow into successful trace responses.
      if (result.status === 200 && effectiveWindow !== null && result.body && typeof result.body === "object") {
        const body = result.body as Record<string, unknown>;
        const data = body.data as Record<string, unknown> | undefined;
        if (data) body.data = { ...data, effectiveWindow };
      }
      return result.body;
    }

    // ─── Non-trace path uses pre-validated effectiveWindow ───────────────────
    const toolParsed = parseToolModeQuery(q.tool, q.toolMode, q.includeAuthFailures, q.channel);
    if (!toolParsed.ok) return toolFilterErrorResponse(reply, toolParsed.reason);

    const qWithWindow: AccessLogFilterQuery = exactEventLookup || effectiveWindow === null
      ? q
      : { ...q, since: effectiveWindow.since, until: effectiveWindow.until };

    const limit = Math.min(parseInt(q.limit ?? "50", 10) || 50, 500);
    const offset = parseInt(q.offset ?? "0", 10) || 0;
    // Spec 162 §8 / SC-21 — the same time filter returns auth failures on the
    // same timeline. They are a distinct event type, never rewritten as a
    // `lucy_query` failure, and never written into access_log.
    // P1-01 — auth_failure_log has no callSource / outcome / tool / primaryStatus
    // columns; when the caller filters by call-only dimensions without explicitly
    // requesting includeAuthFailures=1, exclude unrelated auth failures so the
    // filtered call count and rendered list stay consistent.
    // R2-04 — explicit tool modes never mix standalone 401 rows.
    // S5 — channel=mcp narrowing also excludes unattributed 401 rows.
    const includeAuthFailures =
      (toolParsed.active && toolParsed.explicitMode) || toolParsed.channelScope === "mcp"
        ? false
        : shouldIncludeAuthFailures(qWithWindow, { mode: "legacy" });

    const database = await getAuditDb();
    const resolved = resolveCallIdentityQuery(database, qWithWindow);
    const { conditions, baseConditions, params } = buildAccessLogFilter(resolved, {
      database,
      parsedTool: toolParsed
    });
    const baseWhere = baseConditions.length > 0 ? `WHERE ${baseConditions.join(" AND ")}` : "";
    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    // The bounded COUNT is index-assisted by ts >= @since AND ts <= @until, but still evaluates the
    // protocol/grade expressions per row; with includeSummary it runs in the summary worker instead.
    const countSql = `SELECT COUNT(*) AS cnt FROM access_log ${where}`;
    let total: number | null = null;
    const rows = presentCallRows(
      database,
      database
        .prepare(`SELECT * FROM access_log ${where} ORDER BY ts DESC LIMIT ${limit} OFFSET ${offset}`)
        .all(params) as QueryRow[]
    );

    // Heavy aggregates only on demand; default list stays lightweight.
    type AuditSummaryShape = {
      protocolCalls: number;
      businessCalls: number;
      deniedCalls: number;
      dataBearingCalls: number;
      primaryStatus: ReturnType<typeof countPrimaryStatusesFromAggregates>["counts"];
      primaryStatusClosed: boolean;
      legacyOutcome: ReturnType<typeof countPrimaryStatusesFromAggregates>["legacyOutcomeCounts"];
    };
    let summary: AuditSummaryShape | null = null;
    let summaryDegraded = false;

    if (q.includeSummary === "1" && effectiveWindow !== null) {
      // Build a filterHash from the params (excluding window, which is already in the cache key).
      const filterHash = createHash("sha256")
        .update(JSON.stringify({ ...params, since: undefined, until: undefined, where }))
        .digest("hex")
        .slice(0, 16);
      const cacheKey = makeSummaryCacheKey(effectiveWindow.since, effectiveWindow.until, filterHash);
      const cached = getSummaryFromCache(cacheKey);

      if (cached) {
        total = cached.total ?? null;
        const pc = countPrimaryStatusesFromAggregates(cached.primaryStatusGroups);
        summary = {
          protocolCalls: cached.summaryRow.protocol_calls ?? 0,
          businessCalls: cached.summaryRow.business_calls ?? 0,
          deniedCalls: cached.summaryRow.denied_calls ?? 0,
          dataBearingCalls: cached.summaryRow.data_bearing_calls ?? 0,
          primaryStatus: pc.counts,
          primaryStatusClosed: pc.closed,
          legacyOutcome: pc.legacyOutcomeCounts
        };
      } else {
        const dbPath = (database as unknown as { name: string }).name ?? process.env.LUCY_AUDIT_DB ?? "";
        const sumSql = `SELECT
          SUM(CASE WHEN ${PROTOCOL_CONDITION} THEN 1 ELSE 0 END) AS protocol_calls,
          SUM(CASE WHEN NOT ${PROTOCOL_CONDITION} THEN 1 ELSE 0 END) AS business_calls,
          SUM(CASE WHEN outcome = 'denied' THEN 1 ELSE 0 END) AS denied_calls,
          SUM(CASE WHEN NOT ${PROTOCOL_CONDITION} AND tables IS NOT NULL THEN 1 ELSE 0 END) AS data_bearing_calls
          FROM access_log ${baseWhere}`;
        const groupBySql = `SELECT primary_status, outcome, COUNT(*) AS cnt
          FROM access_log ${baseWhere}
          GROUP BY primary_status, outcome`;

        try {
          const actor = trustedActorFromRequest(request);
          const workerResult = await withHeavyWorkPermit({
            class: "audit_summary",
            identity: actor.actorId,
            deadlineMs: 5000,
            signal: request.signal,
            run: async () => {
              // REQ-0289 F09: summary Worker shares the memory reserve table.
              const admission = await tryReserveBackgroundHelper("audit_summary_worker");
              if (!admission.ok) throw new WorkloadCapacityBusyError();
              try {
                return await runAuditSummaryInWorker(
                  { dbPath, sumSql, groupBySql, countSql, params, busyTimeoutMs: 4000 },
                  getSummaryTimeoutMs()
                );
              } finally {
                admission.release();
              }
            }
          });
          setSummaryInCache(cacheKey, workerResult);
          total = workerResult.total ?? null;
          const pc = countPrimaryStatusesFromAggregates(workerResult.primaryStatusGroups);
          summary = {
            protocolCalls: workerResult.summaryRow.protocol_calls ?? 0,
            businessCalls: workerResult.summaryRow.business_calls ?? 0,
            deniedCalls: workerResult.summaryRow.denied_calls ?? 0,
            dataBearingCalls: workerResult.summaryRow.data_bearing_calls ?? 0,
            primaryStatus: pc.counts,
            primaryStatusClosed: pc.closed,
            legacyOutcome: pc.legacyOutcomeCounts
          };
        } catch (err) {
          if (err instanceof WorkloadCapacityBusyError) {
            const retryAfter = 3;
            reply.code(503);
            reply.header("Retry-After", String(retryAfter));
            reply.header("Cache-Control", "private, no-store");
            return {
              ok: false,
              error: {
                code: "AUDIT_QUERY_BUSY",
                message: "汇总统计任务较多，请稍后重试。",
                detail: { retryAfterSeconds: retryAfter }
              }
            };
          }
          if (err instanceof AuditSummaryTimeoutError) {
            summaryDegraded = true;
          } else {
            // Unexpected error: degrade instead of surfacing 500.
            summaryDegraded = true;
          }
        }
      }
    }

    if (total === null) {
      total = (database.prepare(countSql).get(params) as { cnt: number }).cnt;
    }

    const entries = rows.map((row) => {
      const shown = presentStoredClient(row);
      return {
      id: row.id,
      // SC-21 — every entry carries its event type so a call and an auth
      // failure are distinguishable in one list.
      eventType: "call" as const,
      ts: row.ts,
      userId: row.user_id,
      tokenLabel: row.token_label ?? undefined,
      tokenHashPrefix: row.token_hash_prefix ?? undefined,
      lucySessionId: row.lucy_session_id ?? undefined,
      lucyTurnId: row.lucy_turn_id ?? undefined,
      inferredTurnId: row.inferred_turn_id ?? undefined,
      inquiryNo: row.inquiry_no ?? undefined,
      accessGrade: accessGrade(row.tool),
      turnAttributionMode: row.turn_attribution_mode ?? undefined,
      turnAttributionConfidence: row.turn_attribution_confidence ?? undefined,
      turnAttributionReason: row.turn_attribution_reason ?? undefined,
      lucyPlatform: row.lucy_platform ?? undefined,
      client: shown.client,
      clientVersion: shown.clientVersion,
      reportedClient: shown.reportedClient,
      reportedClientVersion: shown.reportedClientVersion,
      clientIp: row.client_ip ?? undefined,
      userAgent: row.user_agent ?? undefined,
      deviceName: row.device_name ?? undefined,
      tool: row.tool,
      // REQ-0378 F05 — additive display projection (recorded `tool` stays verbatim).
      toolDisplay: projectAuditToolDisplay(row),
      tables: row.tables ? (JSON.parse(row.tables) as string[]) : undefined,
      argsSummary: row.args_summary ? (redactSensitive(JSON.parse(row.args_summary)) as Record<string, unknown>) : undefined,
      queryHash: row.query_hash ?? undefined,
      queryLength: row.query_length ?? undefined,
      queryOperation: row.query_operation ?? undefined,
      queryPreview: redactGeneratedSqlForAudit(row.query_preview, row.args_summary ? (() => { try { return JSON.parse(row.args_summary); } catch { return undefined; } })() : undefined),
      queryArtifactRef: row.query_artifact_ref ?? undefined,
      generatedSql: redactGeneratedSqlForAudit(row.generated_sql, row.args_summary ? (() => { try { return JSON.parse(row.args_summary); } catch { return undefined; } })() : undefined),
      outcome: row.outcome as "ok" | "error" | "denied",
      errorDetail: row.error_detail ? redactJsonString(row.error_detail) ?? undefined : undefined,
      durationMs: row.duration_ms,
      responseBytes: row.response_bytes ?? undefined,
      responseRowCount: row.response_row_count ?? undefined,
      responseColumnCount: row.response_column_count ?? undefined,
      responseTruncated: row.response_truncated === null ? undefined : row.response_truncated === 1,
      requestId: row.request_id,
      traceId: row.trace_id ?? undefined,
      roleIds: row.role_ids ? (JSON.parse(row.role_ids) as string[]) : undefined,
      permissionSnapshotHash: row.permission_snapshot_hash ?? undefined,
      effectiveTablesCount: row.effective_tables_count ?? undefined,
      decisionReason: row.decision_reason ?? undefined,
      policyVersion: row.policy_version ?? undefined,
      capabilityDigest: row.capability_digest ?? undefined,
      skillUri: row.skill_uri ?? undefined,
      skillVersion: row.skill_version ?? undefined,
      skillFileVersion: row.skill_file_version ?? undefined,
      skillAction: row.skill_action ?? undefined,
      skillRolesAllowed: row.skill_roles_allowed ? (JSON.parse(row.skill_roles_allowed) as string[]) : undefined,
      matchedRoleId: row.matched_role_id ?? undefined,
      usageSlowCall: row.is_slow_call === 1,
      // B27：汇总主状态（历史行为 NULL → unknown，不重解释历史数据）。
      primaryStatus: readPrimaryStatus(row as { primary_status?: string | null; outcome?: string | null }),
      // 20261019 §5：三条**独立**判断轴（执行 / 关联 / 覆盖）各读各的列。
      // 前端不得用其中一条推导另一条（执行成功不自动使关联或覆盖显示绿色已完成）。
      // 读路径与 `readPrimaryStatus` 同源同函数；历史行一律落 unknown / legacy_unverified。
      executionStatus: readExecutionStatus(row as { execution_status?: string | null }),
      authorizationStatus: readAuthorizationStatus(row as { authorization_status?: string | null }),
      associationStatus: readAssociationStatus(row as {
        effective_association_status?: string | null;
        association_status?: string | null;
      }),
      deliveryStatus: readDeliveryStatus(row as { delivery_status?: string | null }),
      nullReason: readNullReason(row as { null_reason?: string | null }),
      usabilityStatus: row.usability_status ?? "unknown",
      // 受控客户端覆盖判据：客户端是否就本次调用上报过 observation 事件。
      // 「有客户端证据」才可显示「客户端已采集」；否则只能是「后续动作不可见」
      // （**禁止**「未外发」措辞，见 20261019 §5 与 Plan §4 T05）。
      clientEventId: row.client_event_id ?? undefined,
      ingressEventId: row.ingress_event_id ?? undefined,
      credentialPrincipalId: row.credential_principal_id ?? undefined,
      timeout_diagnostics: hydrateTimeoutDiagnostics({
        rawJson: row.timeout_diagnostics_json,
        auditRowId: row.id,
        traceId: row.trace_id,
        outcome: row.outcome,
        errorDetail: row.error_detail,
        tool: row.tool,
        durationMs: row.duration_ms,
        ts: row.ts
      })
    };
    });

    // SC-21 — auth failures join the same time filter as a separate event
    // type. They stay in auth_failure_log and are never turned into a call.
    // Page with SQL LIMIT/OFFSET; count with COUNT(*) — never load the full log.
    const authFailureEntries = includeAuthFailures
      ? queryAuthFailures(database, qWithWindow, limit, offset).map((row) => ({
          id: row.id,
          eventType: "auth_failure" as const,
          ts: row.ts,
          reason: row.reason,
          clientIp: row.client_ip ?? undefined,
          userAgent: row.user_agent ?? undefined,
          tokenHashPrefix: row.token_hash_prefix ?? undefined,
          userId: row.user_id ?? undefined,
          tokenLabel: row.token_label ?? undefined,
          requestId: row.request_id ?? undefined
        }))
      : [];
    const authFailureCount = includeAuthFailures ? countAuthFailures(database, qWithWindow) : 0;
    const merged = [...entries, ...authFailureEntries].sort((a, b) =>
      a.ts === b.ts ? 0 : a.ts < b.ts ? 1 : -1
    );

    const projection = await auditProjectionStatus(database);
    return {
      ok: true,
      data: {
        total,
        projection,
        entries: merged,
        authFailureCount,
        effectiveWindow,
        summary,
        summaryDegraded,
        ...toolFilterResponseFields(toolParsed)
      }
    };
  });

  // GET /api/admin/audit/export-metadata — CSV 字段说明 (Spec 141)
  app.get<{
    Querystring: { kind?: string };
  }>("/api/admin/audit/export-metadata", async (request, reply) => {
    const kind = request.query.kind ?? "calls";
    if (kind !== "calls" && kind !== "turns") {
      reply.code(400);
      reply.header("Cache-Control", "private, no-store");
      return {
        ok: false,
        error: {
          code: "ERR_INVALID_AUDIT_METADATA_KIND",
          message: "字段说明类型仅支持 calls 或 turns"
        }
      };
    }
    const body = buildAuditCsvFieldMetadata(kind);
    reply.header("Content-Type", "application/json; charset=utf-8");
    reply.header("Content-Disposition", `attachment; filename="${auditExportFilename(`${kind}-fields`, "json")}"`);
    reply.header("Cache-Control", "private, no-store");
    return reply.send(body);
  });

  // GET /api/admin/audit/v2/export-metadata — v2 CSV 字段说明 (T04b).
  // v1 完全保留; v2 走新端点 (contract §2.8 / §4.3).
  app.get<{
    Querystring: { kind?: string };
  }>("/api/admin/audit/v2/export-metadata", async (request, reply) => {
    const kind = request.query.kind ?? "calls";
    if (kind !== "calls" && kind !== "turns") {
      reply.code(400);
      reply.header("Cache-Control", "private, no-store");
      return {
        ok: false,
        error: {
          code: "ERR_INVALID_AUDIT_METADATA_KIND",
          message: "字段说明类型仅支持 calls 或 turns"
        }
      };
    }
    const body = buildAuditCsvFieldMetadataV2(kind);
    reply.header("Content-Type", "application/json; charset=utf-8");
    reply.header("Content-Disposition", `attachment; filename="${auditExportFilename(`${kind}-fields-v2`, "json")}"`);
    reply.header("Cache-Control", "private, no-store");
    return reply.send(body);
  });

  // GET /api/admin/audit/export — 调用流水 CSV (Spec 137 / 141 / 162 §8)
  app.get<{
    Querystring: AccessLogFilterQuery & { bom?: string; cursor?: string; limit?: string; maxId?: string };
  }>("/api/admin/audit/export", async (request, reply) => {
    return runAuditExportHeavy(request, async () => {
      const q = request.query;
      const rawQuery = q as Record<string, any>;
      const declaredSchema = traceSchemaMode(rawQuery);
      if (declaredSchema === "unsupported") {
        const result = traceSchemaUnsupportedResult();
        reply.code(result.status);
        reply.header("Cache-Control", "private, no-store");
        return result.body;
      }
      const schemaMode = declaredSchema === "legacy" && rawQuery.readToken !== undefined
        ? "trace"
        : declaredSchema;
      if (schemaMode !== "trace" && Object.prototype.hasOwnProperty.call(rawQuery, "monitorSnapshot")) {
        return exportErrorResponse(reply, 409, "MONITOR_SNAPSHOT_EXPIRED");
      }
      if (schemaMode === "trace") {
        return exportTraceCallsCsv({ request, reply, q });
      }
      const toolParsed = parseToolModeQuery(q.tool, q.toolMode, q.includeAuthFailures, q.channel);
      if (!toolParsed.ok) return toolFilterErrorResponse(reply, toolParsed.reason);
      const cursorResolved = resolveExportCursor(q.cursor);
      if (!cursorResolved.ok) return exportErrorResponse(reply, cursorResolved.status, cursorResolved.code);
      if (cursorResolved.kind === "legacy" && q.toolMode !== undefined) {
        // Legacy position cursors are only compatible with the original path.
        return exportErrorResponse(reply, 400, "AUDIT_READ_TOKEN_INVALID");
      }
      const boundCursor = cursorResolved.kind === "bound" ? cursorResolved.payload : null;
      if (boundCursor && boundCursor.view !== "calls") {
        return exportErrorResponse(reply, 400, "AUDIT_READ_TOKEN_INVALID");
      }
      const frozenSince = boundCursor && typeof boundCursor.filters.since === "string"
        ? boundCursor.filters.since
        : undefined;
      const frozenUntil = boundCursor && typeof boundCursor.filters.until === "string"
        ? boundCursor.filters.until
        : undefined;
      // Window guard for first-page export (cursor-resumed pages carry since/until from the UI).
      const exportWindow = resolveAuditWindow(q.since ?? frozenSince, q.until ?? frozenUntil);
      if ("invalid" in exportWindow) {
        reply.code(400);
        reply.header("Cache-Control", "private, no-store");
        return {
          ok: false,
          error: {
            code: "AUDIT_INVALID_TIMESTAMP",
            message: `${exportWindow.param} 参数不是合法的 ISO 8601 时间戳。`,
            detail: { param: exportWindow.param, value: exportWindow.value }
          }
        };
      }
      const exportSpanDays = windowSpanDays(exportWindow.since, exportWindow.until);
      if (exportSpanDays < 0 || exportSpanDays > AUDIT_MAX_WINDOW_DAYS) {
        reply.code(400);
        reply.header("Cache-Control", "private, no-store");
        return {
          ok: false,
          error: {
            code: exportSpanDays < 0 ? "AUDIT_INVALID_TIME_RANGE" : "AUDIT_TIME_RANGE_EXCEEDED",
            message: exportSpanDays < 0
              ? "since 不能晚于 until，请检查时间范围。"
              : "单次审计查询时间窗不能超过 31 天，请缩小时间范围后重试。",
            detail: exportSpanDays < 0 ? {} : { maxDays: 31, requestedDays: Math.ceil(exportSpanDays * 10) / 10 }
          }
        };
      }
      const qExport: AccessLogFilterQuery = { ...q, since: exportWindow.since, until: exportWindow.until };
      const database = await getAuditDb();
      const resolved = resolveCallIdentityQuery(database, qExport);
      const { conditions, params: filterParams } = buildAccessLogFilter(resolved, {
        database,
        parsedTool: toolParsed
      });
      const params: Record<string, string | number | null> = filterParams;

      // REQ-0220 D11 — inclusive snapshot upper bound so a large download and
      // its follow-up pages share one frozen snapshot upper edge. CSV columns
      // and bytes are unchanged.
      const maxIdParsed = parseExportMaxId(q.maxId);
      if (!maxIdParsed.ok) {
        reply.code(400);
        reply.header("Cache-Control", "private, no-store");
        return {
          ok: false,
          error: {
            code: "AUDIT_TRACE_QUERY_INVALID",
            message: "请求参数无效，请检查筛选条件后重试",
            retryable: false
          }
        };
      }
      const normalizedFilters = legacyExportFiltersForBinding(
        { ...qExport, includeProtocol: q.includeProtocol },
        exportWindow
      );
      const toolBinding = toolEchoBinding(toolParsed);
      const subjectHash = traceSubjectHashOf(trustedActorFromRequest(request).actorId);
      const membershipGeneration = readMembershipGeneration(database);
      const filterHash = exportFilterHash("calls", normalizedFilters);
      let effectiveMaxId: number | null = maxIdParsed.value;
      if (boundCursor) {
        // Continuation cursors stay bound to viewer identity, permission
        // version, mode / input / mapping version and the full filter set.
        const mismatch = verifyBoundExportCursor({
          cursor: boundCursor,
          view: "calls",
          subjectHash,
          currentMembershipGeneration: membershipGeneration,
          currentFilterHash: filterHash,
          currentTool: toolBinding
        });
        if (mismatch) return exportErrorResponse(reply, mismatch.status, mismatch.code);
        if (maxIdParsed.value !== null && maxIdParsed.value !== boundCursor.maxAccessLogId) {
          return exportErrorResponse(reply, 400, "AUDIT_READ_TOKEN_INVALID");
        }
        effectiveMaxId = boundCursor.maxAccessLogId;
      }
      if (effectiveMaxId === null) {
        effectiveMaxId = (database.prepare("SELECT COALESCE(MAX(id), 0) AS m FROM access_log").get() as { m: number }).m;
      }
      conditions.push("id <= @exportSnapshotMaxId");
      params.exportSnapshotMaxId = effectiveMaxId;

      // SC-18 — page size defaults to 10,000; `cursor` resumes after the last
      // row of the previous page so the second page can read row 10,001.
      const pageSize = Math.min(Math.max(parseInt(q.limit ?? "", 10) || auditExportMaxRows(), 1), auditExportMaxRows());
      const legacyCursor = cursorResolved.kind === "legacy" ? cursorResolved.cursor : null;
      const resumed = applyAuditExportCursor(conditions, params, legacyCursor);
      if (boundCursor) {
        resumed.conditions.push(
          "(ts < @exportCursorTs OR (ts = @exportCursorTs AND id < @exportCursorId))"
        );
        resumed.params.exportCursorTs = boundCursor.pos.ts;
        resumed.params.exportCursorId = boundCursor.pos.id;
      }
      // Fetch one extra row to learn whether a next page exists without
      // dropping the overflow. REQ-0314 PR2 ASPG-10: keyset-batched in 100-row
      // slices with a macrotask yield between slices so `/api/livez` stays
      // responsive while a 10k-row page is materialized.
      const fetchLimit = pageSize + 1;
      const fetched: QueryRow[] = [];
      let exportCursor: { ts: string; id: number } | null = null;
      while (fetched.length < fetchLimit) {
        const batchConds = [...resumed.conditions];
        const batchLimit = Math.min(AUDIT_EXPORT_BATCH_SIZE, fetchLimit - fetched.length);
        const batchParams: Record<string, unknown> = { ...resumed.params, batchLimit };
        if (exportCursor) {
          batchConds.push("(ts < @cursorTs OR (ts = @cursorTs AND id < @cursorId))");
          batchParams.cursorTs = exportCursor.ts;
          batchParams.cursorId = exportCursor.id;
        }
        const batchWhere = batchConds.length > 0 ? `WHERE ${batchConds.join(" AND ")}` : "";
        const batchRows = database
          .prepare(`SELECT * FROM access_log ${batchWhere} ORDER BY ts DESC, id DESC LIMIT @batchLimit`)
          .all(batchParams) as QueryRow[];
        if (batchRows.length === 0) break;
        fetched.push(...batchRows);
        const lastBatch = batchRows[batchRows.length - 1]!;
        exportCursor = { ts: String(lastBatch.ts), id: Number(lastBatch.id) };
        await yieldToEventLoop();
        if (batchRows.length < batchLimit) break;
      }
      const hasMore = fetched.length > pageSize;
      const rows = await presentCallRowsYielding(database, hasMore ? fetched.slice(0, pageSize) : fetched);
      const last = fetched[pageSize - 1] ?? fetched[fetched.length - 1];
      const nextCursor = hasMore && last
        ? encodeBoundExportCursor({
            v: 1,
            view: "calls",
            pos: { ts: String(last.ts), id: Number(last.id) },
            subjectHash,
            filterHash,
            mappingVersion: MCP_TOOL_MAPPING_VERSION,
            tool: toolBinding,
            membershipGeneration,
            maxAccessLogId: effectiveMaxId,
            asOf: new Date().toISOString(),
            filters: normalizedFilters
          })
        : undefined;
      return sendCallsCsvResponse(reply, q, rows, {
        nextCursor,
        maxId: effectiveMaxId,
        toolBinding
      });
    });
  });

  // GET /api/admin/audit/export-pack — 审计证据包 zip (Spec 137 / 162 §8)
  app.get<{
    Querystring: AccessLogFilterQuery & { cursor?: string };
  }>("/api/admin/audit/export-pack", async (request, reply) => {
    return runAuditExportHeavy(request, async () => {
      const q = request.query;
      const toolParsed = parseToolModeQuery(q.tool, q.toolMode, q.includeAuthFailures, q.channel);
      if (!toolParsed.ok) return toolFilterErrorResponse(reply, toolParsed.reason);
      const database = await getAuditDb();
      const resolved = resolveCallIdentityQuery(database, q);
      const { conditions, params, includeProtocol } = buildAccessLogFilter(resolved, {
        applyAccessGrade: false,
        database,
        parsedTool: toolParsed
      });
      const maxRows = auditExportMaxRows();
      const maxBytes = auditExportMaxBytes();
      const resumed = applyAuditExportCursor(conditions, params, decodeAuditExportCursor(q.cursor));
      const tmpPath = newAuditExportTempZipPath();
      let writer: Awaited<ReturnType<typeof createStreamingStoredZip>> | null = null;

      try {
        writer = await createStreamingStoredZip(tmpPath, { maxBytes });
        const header = ACCESS_LOG_CSV_HEADERS.join(",");
        let rowCount = 0;
        let handshakeRowCount = 0;
        const selectedIds: number[] = [];
        const selectedIdSet = new Set<number>();
        const turnIds = new Set<string>();
        const hashes = new Set<string>();
        const lucyQueryOkIds: number[] = [];
        let rowsWithoutPermissionSnapshot = 0;
        let rowsWithoutPolicyVersion = 0;

        const recordRow = (row: QueryRow): void => {
          const id = Number(row.id);
          if (!Number.isFinite(id)) return;
          if (!selectedIdSet.has(id)) {
            selectedIdSet.add(id);
            selectedIds.push(id);
          }
          if (row.lucy_turn_id) turnIds.add(String(row.lucy_turn_id));
          if (row.inferred_turn_id) turnIds.add(String(row.inferred_turn_id));
          if (typeof row.permission_snapshot_hash === "string" && row.permission_snapshot_hash) {
            hashes.add(row.permission_snapshot_hash);
          }
          if (!row.permission_snapshot_hash) rowsWithoutPermissionSnapshot += 1;
          if (!row.policy_version || !String(row.policy_version).trim()) rowsWithoutPolicyVersion += 1;
          if (row.tool === "lucy_query" && row.outcome === "ok") lucyQueryOkIds.push(id);
        };

        const appendCallRows = async (rows: QueryRow[]): Promise<void> => {
          if (rows.length === 0) return;
          const rendered = renderAccessLogCsv(rows);
          await writer!.appendChunk(`\n${rendered.slice(header.length + 1)}`);
        };

        const fileMeta: Array<{ name: string; rowCount: number; filterScope: string; sha256: string; size: number }> = [];
        const pushSummary = (
          summary: { name: string; sha256: string; size: number },
          rowCountValue: number,
          filterScope: string
        ): void => {
          fileMeta.push({
            name: summary.name,
            rowCount: rowCountValue,
            filterScope,
            sha256: summary.sha256,
            size: summary.size
          });
        };

        // ── access_log.csv: keyset batched stream (no 10k row cap) ──────────
        await writer.beginFile("access_log.csv");
        await writer.appendChunk(`﻿${header}`);
        const baseConditions = [...resumed.conditions];
        const baseParams: Record<string, unknown> = { ...resumed.params };
        let cursor: { ts: string; id: number } | null = null;
        while (true) {
          const conds = [...baseConditions];
          const batchParams: Record<string, unknown> = { ...baseParams, batchLimit: AUDIT_EXPORT_BATCH_SIZE };
          if (cursor) {
            conds.push("(ts < @cursorTs OR (ts = @cursorTs AND id < @cursorId))");
            batchParams.cursorTs = cursor.ts;
            batchParams.cursorId = cursor.id;
          }
          const where = conds.length > 0 ? `WHERE ${conds.join(" AND ")}` : "";
          const rawBatch = database
            .prepare(`SELECT * FROM access_log ${where} ORDER BY ts DESC, id DESC LIMIT @batchLimit`)
            .all(batchParams) as QueryRow[];
          if (rawBatch.length === 0) break;
          const presented = presentCallRows(database, rawBatch);
          for (const row of presented) recordRow(row);
          await appendCallRows(presented);
          rowCount += presented.length;
          const last = rawBatch[rawBatch.length - 1]!;
          cursor = { ts: String(last.ts), id: Number(last.id) };
          await yieldToEventLoop();
          if (rawBatch.length < AUDIT_EXPORT_BATCH_SIZE) break;
        }
        if (!includeProtocol && turnIds.size > 0) {
          const handshakeRaw = await loadLinkedHandshakeRowsByTurnIds(database, turnIds, selectedIdSet);
          if (handshakeRaw.length > 0) {
            const presented = (await presentCallRowsYielding(database, handshakeRaw)).filter(
              (row) => !selectedIdSet.has(Number(row.id))
            );
            for (const row of presented) recordRow(row);
            await appendCallRows(presented);
            handshakeRowCount = presented.length;
            rowCount += presented.length;
            await yieldToEventLoop();
          }
        }
        pushSummary(await writer.endFile(), rowCount, "normalized_access_log_filter");

        // ── access_log_sources.csv: chunked by ascending access_log_id ──────
        const sortedIds = [...selectedIds].sort((a, b) => a - b);
        const sourceAccessLogIds = new Set<number>();
        let sourcesCount = 0;
        await writer.beginFile("access_log_sources.csv");
        await writer.appendChunk(
          `﻿id,access_log_id,ts,user_id,tool,connection_id,schema_name,source_name,physical_table,extraction_method,confidence\n`
        );
        for (const idChunk of chunksOf(sortedIds, 75)) {
          const sourceRows = database
            .prepare(
              `SELECT id, access_log_id, ts, user_id, tool, connection_id, schema_name, source_name, physical_table, extraction_method, confidence
                 FROM access_log_sources
                WHERE access_log_id IN (SELECT value FROM json_each(?))
                ORDER BY access_log_id, id`
            )
            .all(JSON.stringify(idChunk)) as Array<Record<string, unknown>>;
          if (sourceRows.length === 0) {
            await yieldToEventLoop();
            continue;
          }
          let chunk = "";
          for (const s of sourceRows) {
            sourceAccessLogIds.add(Number(s.access_log_id));
            chunk +=
              [
                s.id,
                s.access_log_id,
                csvCell(String(s.ts ?? "")),
                csvCell(String(s.user_id ?? "")),
                csvCell(String(s.tool ?? "")),
                csvCell(s.connection_id == null ? "" : String(s.connection_id)),
                csvCell(s.schema_name == null ? "" : String(s.schema_name)),
                csvCell(s.source_name == null ? "" : String(s.source_name)),
                csvCell(String(s.physical_table ?? "")),
                csvCell(String(s.extraction_method ?? "")),
                csvCell(String(s.confidence ?? ""))
              ].join(",") + "\n";
            sourcesCount += 1;
          }
          await writer.appendChunk(chunk);
          await yieldToEventLoop();
        }
        pushSummary(await writer.endFile(), sourcesCount, "selected_access_log_ids");

        // ── permission_snapshots.jsonl ──────────────────────────────────────
        const hashList = [...hashes];
        const foundSnapshotHashes = new Set<string>();
        let snapshotsCount = 0;
        await writer.beginFile("permission_snapshots.jsonl");
        for (const hashChunk of chunksOf(hashList, 75)) {
          const snapRows = database
            .prepare(
              `SELECT hash, created_at, roles_json, resolved_json, capability_digest, tool_classification_version
                 FROM permission_snapshots
                WHERE hash IN (SELECT value FROM json_each(?))`
            )
            .all(JSON.stringify(hashChunk)) as Array<Record<string, unknown>>;
          if (snapRows.length === 0) {
            await yieldToEventLoop();
            continue;
          }
          let chunk = "";
          for (const snap of snapRows) {
            foundSnapshotHashes.add(String(snap.hash));
            chunk += `${JSON.stringify(snap)}\n`;
            snapshotsCount += 1;
          }
          await writer.appendChunk(chunk);
          await yieldToEventLoop();
        }
        pushSummary(await writer.endFile(), snapshotsCount, "selected_permission_snapshot_hashes");

        // ── auth_failure_log.csv ────────────────────────────────────────────
        const since = q.since ?? null;
        const until = q.until ?? null;
        const authParams: string[] = [];
        const authConds: string[] = [];
        if (since) {
          authConds.push("ts >= ?");
          authParams.push(since);
        }
        if (until) {
          authConds.push("ts <= ?");
          authParams.push(until);
        }
        if (q.user) {
          authConds.push("user_id = ?");
          authParams.push(q.user);
        }
        if (q.clientIp) {
          authConds.push("IFNULL(client_ip, '') LIKE ?");
          authParams.push(`%${q.clientIp}%`);
        }
        const authWhere = authConds.length > 0 ? `WHERE ${authConds.join(" AND ")}` : "";
        const authRows = database
          .prepare(
            `SELECT id, ts, reason, client_ip, user_agent, token_hash_prefix, user_id, token_label, request_id
               FROM auth_failure_log ${authWhere} ORDER BY ts DESC`
          )
          .all(...authParams) as Array<Record<string, unknown>>;
        await writer.beginFile("auth_failure_log.csv");
        await writer.appendChunk(
          `﻿id,ts,reason,client_ip,user_agent,token_hash_prefix,user_id,token_label,request_id\n`
        );
        for (const slice of chunksOf(authRows, 200)) {
          let chunk = "";
          for (const a of slice) {
            chunk +=
              [
                a.id,
                csvCell(String(a.ts ?? "")),
                csvCell(String(a.reason ?? "")),
                csvCell(a.client_ip == null ? "" : String(a.client_ip)),
                csvCell(a.user_agent == null ? "" : String(a.user_agent)),
                csvCell(a.token_hash_prefix == null ? "" : String(a.token_hash_prefix)),
                csvCell(a.user_id == null ? "" : String(a.user_id)),
                csvCell(a.token_label == null ? "" : String(a.token_label)),
                csvCell(a.request_id == null ? "" : String(a.request_id))
              ].join(",") + "\n";
          }
          await writer.appendChunk(chunk);
          await yieldToEventLoop();
        }
        pushSummary(await writer.endFile(), authRows.length, "time_user_client_ip");

        // ── audit_maintenance_log.jsonl ─────────────────────────────────────
        const maintenanceConds: string[] = [];
        const maintenanceParams: string[] = [];
        if (since) {
          maintenanceConds.push("ts >= ?");
          maintenanceParams.push(since);
        }
        if (until) {
          maintenanceConds.push("ts <= ?");
          maintenanceParams.push(until);
        }
        const maintenanceWhere = maintenanceConds.length > 0 ? `WHERE ${maintenanceConds.join(" AND ")}` : "";
        const maintenanceRows = database
          .prepare(
            `SELECT id, ts, event_type, actor, reason, request_id, algorithm_version,
                    scanned, matched, updated, before_digest, after_digest
             FROM audit_maintenance_log ${maintenanceWhere} ORDER BY ts DESC`
          )
          .all(...maintenanceParams) as Array<Record<string, unknown>>;
        await writer.beginFile("audit_maintenance_log.jsonl");
        for (const slice of chunksOf(maintenanceRows, 200)) {
          await writer.appendChunk(slice.map((row) => `${JSON.stringify(row)}\n`).join(""));
          await yieldToEventLoop();
        }
        pushSummary(await writer.endFile(), maintenanceRows.length, "time_window");

        const missingSourceAccessLogIds = lucyQueryOkIds.filter((id) => !sourceAccessLogIds.has(id));
        const missingPermissionSnapshotHashes = hashList.filter((hash) => !foundSnapshotHashes.has(hash));
        const exportedUncompressedBytes = fileMeta.reduce((sum, file) => sum + file.size, 0);
        const projection = await auditProjectionStatus(database);
        const manifest = {
          schemaVersion: "audit-export-manifest/v1",
          ...V1_EXPORT_PACK_A1_LEGACY,
          generatedAt: new Date().toISOString(),
          timezone: "UTC",
          appVersion: resolveLucyVersion(),
          filter: filterSnapshotForManifest(q, includeProtocol),
          includeProtocol,
          linkedHandshakeRowCount: handshakeRowCount,
          limits: { maxRows, maxBytes, exportedUncompressedBytes },
          paging: { nextCursor: null, pageSize: maxRows },
          completeness: {
            projection,
            rowsWithoutPermissionSnapshot,
            // SC-18 — an empty policy_version is reported as missing evidence, but
            // it does not by itself make the pack incomplete: only a missing
            // permission snapshot does.
            rowsWithoutPolicyVersion,
            missingPermissionSnapshotHashes,
            missingSourceAccessLogIds,
            complete:
              projection.complete &&
              rowsWithoutPermissionSnapshot === 0 &&
              missingPermissionSnapshotHashes.length === 0 &&
              missingSourceAccessLogIds.length === 0
          },
          files: fileMeta.map((f) => ({
            name: f.name,
            rowCount: f.rowCount,
            filterScope: f.filterScope,
            sha256: f.sha256
          }))
        };
        if (exportedUncompressedBytes > maxBytes) {
          throw new ZipSizeLimitExceededError(maxBytes);
        }
        const manifestBuf = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8");
        await writer.addFile("manifest.json", manifestBuf);
        await writer.finish();

        reply.header("Content-Type", "application/zip");
        reply.header("Content-Disposition", `attachment; filename="${packFilenameStamp()}"`);
        reply.header("Cache-Control", "private, no-store");
        applyToolEchoHeaders(reply, toolParsed);
        return sendTempZipStream(reply, tmpPath);
      } catch (error) {
        await writer?.abort().catch(() => undefined);
        await unlink(tmpPath).catch(() => undefined);
        if (error instanceof ZipSizeLimitExceededError) {
          reply.code(413);
          reply.header("Cache-Control", "private, no-store");
          return {
            ok: false,
            error: {
              code: "ERR_AUDIT_EXPORT_TOO_LARGE",
              message: `导出内容超过 ${maxBytes} 字节上限（约 ${Math.round(maxBytes / (1024 * 1024))} MiB），请按时间切片缩小筛选范围后重试`
            }
          };
        }
        throw error;
      }
    });
  });

  // POST /api/admin/audit/args-summary/scrub — Spec 137
  app.post<{ Body: { dryRun?: boolean; reason?: string } }>("/api/admin/audit/args-summary/scrub", async (request, reply) => {
    const body = request.body ?? {};
    const dryRun = body.dryRun !== false;
    if (!dryRun && !body.reason?.trim()) {
      reply.code(400);
      return { ok: false, error: { code: "ERR_SCRUB_REASON_REQUIRED", message: "执行历史清理时必须填写原因" } };
    }
    const result = await scrubAccessLogArgsSummaries({
      dryRun,
      actor: trustedActorFromRequest(request).actorId,
      reason: body.reason,
      requestId: String(request.id)
    });
    return { ok: true, data: { ...result, dryRun } };
  });

  // GET /api/admin/audit/turns — unified "question cluster" view: inferred (Phase 2)
  // + reported (Phase 3), per spec 08 §9.1.
  app.get<{
    Querystring: TurnFilterQuery & {
      limit?: string;
      offset?: string;
      traceSchema?: string;
      readToken?: string;
    };
  }>("/api/admin/audit/turns", async (request, reply) => {
    const q = request.query;
    // REQ-0314 T2: align the 31-day window guard with GET /api/admin/audit.
    // Parametrized page reads keep the token-encoded window; exact turnId/key
    // deep-links without since/until stay unbounded.
    const turnQuery = q as Record<string, any>;
    const hasReadToken = turnQuery.readToken !== undefined;
    const exactTurnDeepLink = Boolean(String(turnQuery.turnId ?? turnQuery.key ?? "").trim())
      && !turnQuery.since && !turnQuery.until;
    if (!hasReadToken && !exactTurnDeepLink) {
      const windowResult = resolveAuditWindow(turnQuery.since, turnQuery.until);
      if ("invalid" in windowResult) {
        reply.code(400);
        reply.header("Cache-Control", "private, no-store");
        return {
          ok: false,
          error: {
            code: "AUDIT_INVALID_TIMESTAMP",
            message: `${windowResult.param} 参数不是合法的 ISO 8601 时间戳。`,
            detail: { param: windowResult.param, value: windowResult.value }
          }
        };
      }
      const spanDays = windowSpanDays(windowResult.since, windowResult.until);
      if (spanDays < 0) {
        reply.code(400);
        reply.header("Cache-Control", "private, no-store");
        return {
          ok: false,
          error: {
            code: "AUDIT_INVALID_TIME_RANGE",
            message: "since 不能晚于 until，请检查时间范围。",
            detail: {}
          }
        };
      }
      if (spanDays > AUDIT_MAX_WINDOW_DAYS) {
        const requestedDays = Math.ceil(spanDays * 10) / 10;
        reply.code(400);
        reply.header("Cache-Control", "private, no-store");
        return {
          ok: false,
          error: {
            code: "AUDIT_TIME_RANGE_EXCEEDED",
            message: "单次审计查询时间窗不能超过 31 天，请缩小时间范围后重试。",
            detail: { maxDays: 31, requestedDays }
          }
        };
      }
    }
    const schemaMode = traceSchemaMode(q as Record<string, any>);
    if (schemaMode === "unsupported") {
      const result = traceSchemaUnsupportedResult();
      reply.code(result.status);
      reply.header("Cache-Control", "private, no-store");
      return result.body;
    }
    if (schemaMode === "trace") {
      const traceDb = await getAuditDb();
      const result = await handleTraceTurnsList({
        query: q as Record<string, any>,
        database: traceDb,
        request
      });
      for (const [key, value] of Object.entries(result.headers ?? {})) reply.header(key, value);
      reply.code(result.status);
      reply.header("Cache-Control", "private, no-store");
      return result.body;
    }
    const toolParsed = parseToolModeQuery(q.tool, q.toolMode, q.includeAuthFailures, q.channel);
    if (!toolParsed.ok) return toolFilterErrorResponse(reply, toolParsed.reason);
    const limit = Math.min(parseInt(q.limit ?? "50", 10) || 50, 500);
    const offset = parseInt(q.offset ?? "0", 10) || 0;

    const database = await getAuditDb();
    const { enrichedTurnCount, ...result } = await listAuditTurnEntries(database, q, { limit, offset, paginate: true });
    // 审计同步延迟（投影落后账本的程度）。顶部元条在问询页签也要显示它，
    // 否则两个页签的「同步延迟」口径会不一致。
    const projection = await auditProjectionStatus(database);

    // REQ-0153 AAT-02：实验室档把本次列表请求的事实 enrich 集合大小按请求透出，
    // 供外部 UAT 脚本断言「只 enrich 当前页」；生产默认不带该头。
    // 值来自本次请求的返回对象（enrichedTurnCount），不读跨请求共享的全局探针。
    if (process.env.LUCY_AUDIT_LIST_PROBE_HEADERS === "1" && enrichedTurnCount != null) {
      reply.header("X-Audit-Enriched-Turns", String(enrichedTurnCount));
      reply.header("X-Lucy-Audit-Enriched-Turns", String(enrichedTurnCount));
    }

    return {
      ok: true,
      data: {
        ...result,
        projection,
        inferredRebuild: inferredRebuildStatus(),
        ...toolFilterResponseFields(toolParsed)
      }
    };
  });

  // GET /api/admin/audit/facets — trace mode bounded facet counts (REQ-0220 Appendix A.1/A.2).
  app.get<{ Querystring: Record<string, any> }>("/api/admin/audit/facets", async (request, reply) => {
    notePublicEntryHeavyWork("heavyAuditScans");
    const q = request.query as Record<string, any>;
    const schemaMode = traceSchemaMode(q);
    if (schemaMode !== "trace") {
      const result = traceSchemaUnsupportedResult();
      reply.code(result.status);
      reply.header("Cache-Control", "private, no-store");
      return result.body;
    }
    const facetDb = await getAuditDb();
    const result = await handleTraceFacets({ query: q, database: facetDb, request });
    for (const [key, value] of Object.entries(result.headers ?? {})) reply.header(key, value);
    reply.code(result.status);
    reply.header("Cache-Control", "private, no-store");
    return result.body;
  });

  // GET /api/admin/audit/turns/export — 问询记录 CSV (Spec 140 / 141)
  app.get<{
    Querystring: TurnFilterQuery;
  }>("/api/admin/audit/turns/export", async (request, reply) => {
    return runAuditExportHeavy(request, async () => {
      const q = request.query;
      const rawQuery = q as Record<string, any>;
      const declaredSchema = traceSchemaMode(rawQuery);
      if (declaredSchema === "unsupported") {
        const result = traceSchemaUnsupportedResult();
        reply.code(result.status);
        reply.header("Cache-Control", "private, no-store");
        return result.body;
      }
      const schemaMode = declaredSchema === "legacy" && rawQuery.readToken !== undefined
        ? "trace"
        : declaredSchema;
      if (schemaMode === "trace") {
        // REQ-0378 F05 / S5 \u2014 turns CSV bound to the list readToken snapshot.
        const prepared = await prepareTraceExportReadScope({
          view: "turns",
          query: q as Record<string, any>,
          request
        });
        if (!prepared.ok) {
          reply.code(prepared.result.status);
          for (const [key, value] of Object.entries(prepared.result.headers ?? {})) {
            reply.header(key, value);
          }
          reply.header("Cache-Control", "private, no-store");
          return prepared.result.body;
        }
        const database = await getAuditDb();
        const scope = prepared.scope;
        const stateError = verifyTraceExportScopeState(scope, database);
        if (stateError) {
          reply.code(stateError.status);
          for (const [key, value] of Object.entries(stateError.headers ?? {})) reply.header(key, value);
          reply.header("Cache-Control", "private, no-store");
          return stateError.body;
        }
        const toolBinding = toolEchoBindingFromFilters(scope.filters as Record<string, unknown>);
        const pageLimit = 200;
        const runPage = (offset: number) =>
          runTraceTurnsQueryCore({
            database,
            reader: prepared.reader as ReadonlySecurityReader | null,
            filters: scope.filters as CanonicalFilters,
            watermark: scope.watermark,
            fresh: false,
            liveOperationIds: scope.liveOperationIds,
            asOfMs: scope.asOfMs,
            asOfIso: scope.asOfIso,
            writeHealthFailures: null,
            inferredRebuild: null,
            limit: pageLimit,
            offset,
            token: scope.token,
            maxRows: traceWindowMaxRows()
          });
        const first = runPage(0);
        if (first.kind === "view_invalidated") {
          return exportErrorResponse(reply, 409, "AUDIT_READ_VIEW_INVALIDATED");
        }
        if (first.kind === "read_unavailable") {
          return exportErrorResponse(reply, 503, "AUDIT_TRACE_READ_UNAVAILABLE");
        }
        if (first.kind === "window_too_large") {
          reply.code(first.result.status);
          reply.header("Cache-Control", "private, no-store");
          return first.result.body;
        }
        if (first.kind !== "ok") {
          return exportErrorResponse(reply, 503, "AUDIT_TRACE_READ_UNAVAILABLE");
        }
        const firstEntries = ((first.data as { entries?: TurnEntry[] }).entries ?? []) as TurnEntry[];
        const firstHasMore = Boolean((first.data as { hasMore?: boolean }).hasMore);
        // SC-13 — re-check the read scope after the first page is read and
        // before any CSV headers/bytes are committed.
        const preSendStateError = verifyTraceExportScopeState(scope, database);
        if (preSendStateError) {
          reply.code(preSendStateError.status);
          for (const [key, value] of Object.entries(preSendStateError.headers ?? {})) reply.header(key, value);
          reply.header("Cache-Control", "private, no-store");
          return preSendStateError.body;
        }
        const withBom = q.bom === "1" || q.bom === "true";
        const header = TURN_CSV_HEADERS.join(",");
        const headerLen = header.length;
        const stream = Readable.from(
          (async function* () {
            if (withBom) yield "\uFEFF";
            yield header;
            let entries = firstEntries;
            let hasMore = firstHasMore;
            let offset = 0;
            while (true) {
              if (entries.length > 0) {
                const rendered = renderTurnCsv(entries);
                yield `\n${rendered.slice(headerLen + 1)}`;
                await yieldToEventLoop();
              }
              offset += entries.length;
              if (entries.length < pageLimit || !hasMore) break;
              // SC-13 — never keep reading past an expired/invalidated scope.
              const midStateError = verifyTraceExportScopeState(scope, database);
              if (midStateError) {
                throw Object.assign(new Error("trace export scope invalidated"), {
                  code: "AUDIT_READ_VIEW_INVALIDATED",
                  statusCode: midStateError.status
                });
              }
              const next = runPage(offset);
              if (next.kind !== "ok") {
                throw Object.assign(new Error("trace export page unavailable"), {
                  code: next.kind === "view_invalidated"
                    ? "AUDIT_READ_VIEW_INVALIDATED"
                    : next.kind === "window_too_large"
                      ? "AUDIT_TRACE_WINDOW_TOO_LARGE"
                      : "AUDIT_TRACE_READ_UNAVAILABLE",
                  statusCode: next.kind === "view_invalidated"
                    ? 409
                    : next.kind === "window_too_large"
                      ? next.result.status
                      : 503
                });
              }
              entries = ((next.data as { entries?: TurnEntry[] }).entries ?? []) as TurnEntry[];
              hasMore = Boolean((next.data as { hasMore?: boolean }).hasMore);
              if (entries.length === 0) break;
            }
          })()
        );
        reply.header("Content-Type", "text/csv; charset=utf-8");
        reply.header("Content-Disposition", `attachment; filename="${auditExportFilename("turns", "csv")}"`);
        reply.header("Cache-Control", "private, no-store");
        applyToolEchoHeadersFromBinding(reply, toolBinding);
        return reply.send(stream);
      }
      const toolParsed = parseToolModeQuery(q.tool, q.toolMode, q.includeAuthFailures, q.channel);
      if (!toolParsed.ok) return toolFilterErrorResponse(reply, toolParsed.reason);
      const database = await getAuditDb();
      const withBom = q.bom === "1" || q.bom === "true";
      const header = TURN_CSV_HEADERS.join(",");
      const headerLen = header.length;
      // REQ-0314 T8: keyset batched chunked HTTP stream (no paginate:false load).
      const stream = Readable.from(
        (async function* () {
          if (withBom) yield "\uFEFF";
          yield header;
          for await (const batch of auditTurnExportBatches(database, q, TURN_EXPORT_BATCH_SIZE)) {
            if (batch.length === 0) continue;
            const rendered = renderTurnCsv(batch);
            yield `\n${rendered.slice(headerLen + 1)}`;
            await yieldToEventLoop();
          }
        })()
      );
      reply.header("Content-Type", "text/csv; charset=utf-8");
      reply.header("Content-Disposition", `attachment; filename="${auditExportFilename("turns", "csv")}"`);
      reply.header("Cache-Control", "private, no-store");
      applyToolEchoHeaders(reply, toolParsed);
      return reply.send(stream);
    });
  });

  // GET /api/admin/audit/export-inquiry-pack — 问询 CSV 与调用 CSV 同一次查询 (Spec 172)
  app.get<{
    Querystring: TurnFilterQuery;
  }>("/api/admin/audit/export-inquiry-pack", async (request, reply) => {
    return runAuditExportHeavy(request, async () => {
      const q = request.query;
      const toolParsed = parseToolModeQuery(q.tool, q.toolMode, q.includeAuthFailures, q.channel);
      if (!toolParsed.ok) return toolFilterErrorResponse(reply, toolParsed.reason);
      const database = await getAuditDb();
      const maxBytes = auditExportMaxBytes();
      const tmpPath = newAuditExportTempZipPath();
      let writer: Awaited<ReturnType<typeof createStreamingStoredZip>> | null = null;
      try {
        writer = await createStreamingStoredZip(tmpPath, { maxBytes });
        const turnIds: string[] = [];
        const turnHeader = TURN_CSV_HEADERS.join(",");
        await writer.beginFile("turns.csv");
        await writer.appendChunk(`\uFEFF${turnHeader}`);
        for await (const batch of auditTurnExportBatches(database, q, TURN_EXPORT_BATCH_SIZE)) {
          if (batch.length === 0) continue;
          for (const entry of batch) turnIds.push(entry.id);
          const rendered = renderTurnCsv(batch);
          await writer.appendChunk(`\n${rendered.slice(turnHeader.length + 1)}`);
          await yieldToEventLoop();
        }
        await writer.endFile();
        await yieldToEventLoop();

        const callFilter: AccessLogFilterQuery = {
          user: q.user,
          since: q.since,
          until: q.until,
          outcome: q.outcome,
          tableSearch: q.tableSearch,
          tool: q.tool,
          toolMode: q.toolMode,
          includeProtocol: "true"
        };
        const { conditions, params } = buildAccessLogFilter(callFilter, {
          applyAccessGrade: false,
          database,
          parsedTool: toolParsed
        });
        const callHeader = ACCESS_LOG_CSV_HEADERS.join(",");
        await writer.beginFile("calls.csv");
        await writer.appendChunk(`\uFEFF${callHeader}`);
        // Set-based selection (P1-32 / F-1) streamed in keyset batches.
        for (const rawBatch of iterateInquiryPackCallRowsBatches(
          database,
          { conditions, params },
          turnIds,
          AUDIT_EXPORT_BATCH_SIZE
        )) {
          const presented = presentCallRows(database, rawBatch as unknown as QueryRow[]);
          if (presented.length > 0) {
            const rendered = renderAccessLogCsv(presented);
            await writer.appendChunk(`\n${rendered.slice(callHeader.length + 1)}`);
          }
          await yieldToEventLoop();
        }
        await writer.endFile();
        await writer.finish();

        reply.header("Content-Type", "application/zip");
        reply.header("Content-Disposition", `attachment; filename="${auditExportFilename("inquiry-pack", "csv").replace(/\.csv$/, ".zip")}"`);
        reply.header("Cache-Control", "private, no-store");
        applyToolEchoHeaders(reply, toolParsed);
        return sendTempZipStream(reply, tmpPath);
      } catch (error) {
        await writer?.abort().catch(() => undefined);
        await unlink(tmpPath).catch(() => undefined);
        if (error instanceof ZipSizeLimitExceededError) {
          reply.code(413);
          reply.header("Cache-Control", "private, no-store");
          return {
            ok: false,
            error: {
              code: "ERR_AUDIT_EXPORT_TOO_LARGE",
              message: `\u5BFC\u51FA\u5185\u5BB9\u8D85\u8FC7 ${maxBytes} \u5B57\u8282\u4E0A\u9650\uFF08\u7EA6 ${Math.round(maxBytes / (1024 * 1024))} MiB\uFF09\uFF0C\u8BF7\u6309\u65F6\u95F4\u5207\u7247\u7F29\u5C0F\u7B5B\u9009\u8303\u56F4\u540E\u91CD\u8BD5`
            }
          };
        }
        throw error;
      }
    });
  });

  // GET /api/admin/audit/turns/:turnId — single turn detail (inferred or reported).
  app.get<{ Params: { turnId: string }; Querystring: Record<string, any> }>("/api/admin/audit/turns/:turnId", async (request, reply) => {
    const schemaMode = traceSchemaMode(request.query as Record<string, any>);
    if (schemaMode === "unsupported") {
      const result = traceSchemaUnsupportedResult();
      reply.code(result.status);
      reply.header("Cache-Control", "private, no-store");
      return result.body;
    }
    if (schemaMode === "trace") {
      const traceDb = await getAuditDb();
      const result = await handleTraceTurnDetail({
        query: request.query as Record<string, any>,
        params: request.params,
        database: traceDb,
        request
      });
      for (const [key, value] of Object.entries(result.headers ?? {})) reply.header(key, value);
      reply.code(result.status);
      reply.header("Cache-Control", "private, no-store");
      return result.body;
    }
    const windowHours = parseWindowHours(request.query.hours);
    const database = await getAuditDb();
    const turnId = resolveTurnCorrelationKey(database, request.params.turnId);
    if (!turnId) {
      reply.code(404);
      return { ok: false, error: "not found" };
    }
    // REQ-0153 review: the drawer path (SC-05/06) shares the cached p95 with the list path.
    const p95Ms = await queryP95LatencyMsAsync(database, windowHours);

    const mapAccessLogRow = (
      row: {
        id: number;
        ts: string;
        tool: string;
        outcome: string;
        decision_reason: string | null;
        duration_ms: number;
        trace_id: string | null;
        tables: string | null;
        args_summary: string | null;
        error_detail: string | null;
        generated_sql: string | null;
        response_row_count: number | null;
        response_column_count: number | null;
        response_bytes: number | null;
        timeout_diagnostics_json?: string | null;
      },
      connectionByLogId: Map<number, string>
    ) => {
      let argsSummary: Record<string, unknown> | undefined;
      if (row.args_summary) {
        try {
          argsSummary = redactSensitive(JSON.parse(row.args_summary)) as Record<string, unknown>;
        } catch {
          argsSummary = undefined;
        }
      }
      return {
        id: row.id,
        ts: row.ts,
        tool: row.tool,
        outcome: row.outcome,
        decisionReason: row.decision_reason ?? undefined,
        durationMs: row.duration_ms,
        isSlowCall: p95Ms > 0 && row.duration_ms > p95Ms,
        traceId: row.trace_id ?? undefined,
        tables: row.tables ? (JSON.parse(row.tables) as string[]) : undefined,
        connectionId: connectionByLogId.get(row.id),
        accessGrade: accessGrade(row.tool),
        argsSummary,
        errorDetail: row.error_detail ? redactJsonString(row.error_detail) ?? undefined : undefined,
        generatedSql: redactGeneratedSqlForAudit(row.generated_sql, argsSummary),
        responseRowCount: row.response_row_count ?? undefined,
        responseColumnCount: row.response_column_count ?? undefined,
        responseBytes: row.response_bytes ?? undefined,
        timeout_diagnostics: hydrateTimeoutDiagnostics({
          rawJson: row.timeout_diagnostics_json,
          auditRowId: row.id,
          traceId: row.trace_id,
          outcome: row.outcome,
          errorDetail: row.error_detail,
          tool: row.tool,
          durationMs: row.duration_ms,
          ts: row.ts
        })
      };
    };

    const connectionByLogId = (ids: number[]): Map<number, string> => {
      const map = new Map<number, string>();
      if (ids.length === 0) return map;
      const rows = database.prepare(`
        SELECT access_log_id, connection_id FROM access_log_sources
        WHERE access_log_id IN (${ids.map(() => "?").join(",")}) AND connection_id IS NOT NULL
        GROUP BY access_log_id
      `).all(...ids) as Array<{ access_log_id: number; connection_id: string }>;
      for (const row of rows) {
        if (!map.has(row.access_log_id)) map.set(row.access_log_id, row.connection_id);
      }
      return map;
    };

    if (turnId.startsWith("inf_")) {
      const row = database.prepare(`SELECT * FROM inferred_turns WHERE inferred_turn_id = ?`).get(turnId) as Record<string, unknown> | undefined;
      if (!row) {
        reply.code(404);
        return { ok: false, error: "not found" };
      }
      const links = database.prepare(`SELECT access_log_id FROM inferred_turn_access_logs WHERE inferred_turn_id = ?`).all(turnId) as Array<{ access_log_id: number }>;
      const accessLogIds = links.map((l) => l.access_log_id);
      const accessLogs = accessLogIds.length > 0
        ? database.prepare(`
            SELECT id, ts, tool, outcome, decision_reason, duration_ms, trace_id, tables,
                   args_summary, error_detail, generated_sql,
                   response_row_count, response_column_count, response_bytes, timeout_diagnostics_json
            FROM access_log WHERE id IN (${accessLogIds.map(() => "?").join(",")}) ORDER BY ts ASC
          `).all(...accessLogIds) as Array<{
            id: number;
            ts: string;
            tool: string;
            outcome: string;
            decision_reason: string | null;
            duration_ms: number;
            trace_id: string | null;
            tables: string | null;
            args_summary: string | null;
            error_detail: string | null;
            generated_sql: string | null;
            response_row_count: number | null;
            response_column_count: number | null;
            response_bytes: number | null;
            timeout_diagnostics_json: string | null;
          }>
        : [];
      const connMap = connectionByLogId(accessLogIds);
      const { toolCallCount, forbiddenTables } = loadTurnToolCallStats(database, accessLogIds);
      const baseSources = JSON.parse(row.source_summary as string) as TurnEntry["sources"];
      const identity = displayedTurnIdentity(database, accessLogIds, {
        client: (row.client as string | null) ?? undefined,
        questionSummary: (row.question_summary as string | null) ?? undefined
      });
      const summaryText = (identity.questionSummary ?? row.question_summary) as string | null | undefined;
      return {
        ok: true,
        data: {
          id: row.inferred_turn_id,
          source: "inferred",
          inquiryNo: lookupInquiryNo(database, turnId) ?? undefined,
          correlationKey: turnId,
          inquiryKind: inquiryKindOfTurn({ source: "inferred", questionSummary: summaryText }),
          userId: row.user_id,
          client: identity.client,
          reportedClient: identity.reportedClient,
          reportedClientVersion: identity.reportedClientVersion,
          sessionId: (row.session_id as string | null) ?? undefined,
          startedAt: row.started_at,
          endedAt: row.ended_at,
          callCount: row.call_count,
          businessCallCount: toolCallCount,
          linkedCallCount: accessLogIds.length,
          confidence: row.confidence,
          tools: JSON.parse(row.tool_summary as string),
          sources: mergeTurnSources(baseSources, forbiddenTables),
          questionSummary: identity.questionSummary ?? row.question_summary,
          evidence: JSON.parse(row.evidence_json as string),
          accessLogs: accessLogs.map((logRow) => mapAccessLogRow(logRow, connMap)),
          referenceLatency: { windowHours, p95Ms }
        }
      };
    }

    const row = database.prepare(`SELECT * FROM conversation_turns WHERE turn_id = ?`).get(turnId) as Record<string, unknown> | undefined;
    if (!row) {
      reply.code(404);
      return { ok: false, error: "not found" };
    }
    const accessLogs = database.prepare(`
      SELECT id, ts, tool, outcome, decision_reason, duration_ms, trace_id, tables,
             args_summary, error_detail, generated_sql,
             response_row_count, response_column_count, response_bytes, timeout_diagnostics_json
      FROM access_log
      WHERE lucy_turn_id = ?
      ORDER BY ts ASC
    `).all(turnId) as Array<{
      id: number;
      ts: string;
      tool: string;
      outcome: string;
      decision_reason: string | null;
      duration_ms: number;
      trace_id: string | null;
      tables: string | null;
      args_summary: string | null;
      error_detail: string | null;
      generated_sql: string | null;
      response_row_count: number | null;
      response_column_count: number | null;
      response_bytes: number | null;
      timeout_diagnostics_json: string | null;
    }>;
    const accessLogIds = accessLogs.map((l) => l.id);
    const sources = accessLogIds.length > 0
      ? database.prepare(`SELECT DISTINCT connection_id, schema_name, source_name, physical_table FROM access_log_sources WHERE access_log_id IN (${accessLogIds.map(() => "?").join(",")})`).all(...accessLogIds) as Array<{
          connection_id: string | null;
          schema_name: string | null;
          source_name: string | null;
          physical_table: string;
        }>
      : [];
    const { forbiddenTables } = loadTurnToolCallStats(database, accessLogIds);
    const mappedSources = mergeTurnSources(
      sources.map((s) => ({
        connectionId: s.connection_id ?? undefined,
        schema: s.schema_name ?? undefined,
        sourceName: s.source_name ?? undefined,
        physicalTable: s.physical_table
      })),
      forbiddenTables
    );
    const connMap = connectionByLogId(accessLogIds);
    const identity = displayedTurnIdentity(database, accessLogIds, {
      client: (row.client as string | null) ?? undefined,
      questionSummary: (row.question_summary as string | null) ?? undefined
    });
    const summaryText = (identity.questionSummary ?? row.question_summary) as string | null | undefined;
    return {
      ok: true,
      data: {
        id: row.turn_id,
        source: "reported",
        inquiryNo: lookupInquiryNo(database, turnId) ?? undefined,
        correlationKey: turnId,
        inquiryKind: inquiryKindOfTurn({
          source: "reported",
          questionSource: row.question_source as string | null | undefined,
          questionSummary: summaryText
        }),
        userId: row.user_id,
        client: identity.client,
        reportedClient: identity.reportedClient,
        reportedClientVersion: identity.reportedClientVersion,
        sessionId: (row.session_id as string | null) ?? undefined,
        questionSummary: identity.questionSummary ?? row.question_summary,
        questionPreview: row.question_preview,
        questionSource: row.question_source,
        // REQ-0218 detail read model — read-only consumption of capture metadata
        // and the immutable creation-time base class (legacy rows stay null/absent).
        questionText: row.question_text,
        capturePath: row.capture_path,
        questionTruncated: row.question_truncated == null ? null : row.question_truncated === 1,
        questionOriginalLength: row.question_original_length,
        questionScrubHits: row.question_scrub_hits,
        questionTextSuppressed: row.question_text_suppressed == null ? null : row.question_text_suppressed === 1,
        compareKey: row.compare_key,
        prevInquiryId: row.prev_inquiry_id,
        prevInquiryNo: row.prev_inquiry_no,
        relation: row.relation,
        followUpOf: row.follow_up_of,
        inquiryAccessClass: row.inquiry_access_class,
        inquiryBaseAccessClass: row.inquiry_base_access_class,
        createdAt: row.created_at,
        businessCallCount: accessLogIds.length,
        linkedCallCount: accessLogIds.length,
        accessLogs: accessLogs.map((logRow) => mapAccessLogRow(logRow, connMap)),
        sources: mappedSources,
        referenceLatency: { windowHours, p95Ms }
      }
    };
  });

  // POST /api/admin/audit/conversation-turns/purge — manual retention trigger (spec §8.4).
  app.post<{ Body: { retentionDays?: number; dryRun?: boolean } }>("/api/admin/audit/conversation-turns/purge", async (request) => {
    const body = request.body ?? {};
    const result = await purgeExpiredConversationTurns({ retentionDays: body.retentionDays, dryRun: body.dryRun });
    return { ok: true, data: result };
  });

  // ─── 202608-01 Trace / Evidence Kernel — read-only admin API ────────────
  // The kernel is append-only; this surface is intentionally minimal so it
  // doesn't accidentally become a write path. It only exposes ordered spans
  // and evidence refs for a single trace / turn, with sensitive fields
  // already redacted by `sanitizeMetadata` at write time.
  app.get<{
    Querystring: { traceId?: string; turnId?: string; spanType?: string; status?: string; limit?: string };
  }>("/api/admin/trace/events", async (request, reply) => {
    const q = request.query;
    if (!q.traceId && !q.turnId) {
      reply.code(400);
      return { ok: false, error: "traceId or turnId is required" };
    }
    const filter: ListTraceEventsFilter = {};
    if (q.traceId) filter.traceId = q.traceId;
    if (q.turnId) filter.turnId = q.turnId;
    if (q.spanType) filter.spanType = q.spanType as LucySpanType;
    if (q.status) filter.status = q.status as LucySpanStatus;
    if (q.limit) {
      const parsed = Number.parseInt(q.limit, 10);
      if (Number.isFinite(parsed) && parsed > 0) filter.limit = parsed;
    }
    const database = await getAuditDb();
    if (filter.turnId && /^\d+$/.test(filter.turnId.trim())) {
      const resolvedTurnId = correlationKeyForAdminTurn(database, filter.turnId);
      if (!resolvedTurnId) {
        return { ok: true, data: { events: [], evidence: [] } };
      }
      filter.turnId = resolvedTurnId;
    }
    const { events, evidence } = listTraceEvents(database, filter);
    return {
      ok: true,
      data: {
        events: events.map(serializeTraceEvent),
        evidence: evidence.map(serializeEvidenceEvent)
      }
    };
  });

  // T03b — POST /api/admin/audit/association-revisions
  // 追加一条关联修订（append-only）。actor 来自 request.lucyAdmin
  // （trustedActorFromRequest）；body.actor / UA 不被读。
  // Meta-audit write to security_events is REQUIRED for success — without
  // it we return 503 (EA-11 closure: meta-audit failure must not release
  // a sensitive audit mutation).
  app.post<{
    Body: {
      originalTurnId?: string;
      effectiveTurnId?: string;
      originalAssociationStatus?: string;
      effectiveAssociationStatus?: string;
      reason?: string;
      referenceDoc?: string;
      attributionRuleVersion?: string;
      classificationVersion?: string;
      expectedRevision?: string;
    };
  }>("/api/admin/audit/association-revisions", async (request, reply) => {
    let actor;
    try {
      actor = resolveActorOr401(request);
    } catch (err) {
      reply.code(401);
      return { ok: false, error: { code: "ACTOR_UNRESOLVED", message: String(err) } };
    }

    const body = request.body ?? {};
    const required = ["originalTurnId", "effectiveAssociationStatus", "reason", "attributionRuleVersion", "classificationVersion"] as const;
    for (const field of required) {
      if (!body[field] || typeof body[field] !== "string") {
        reply.code(400);
        return { ok: false, error: { code: "MISSING_FIELD", field } };
      }
    }

    // Meta-audit precondition: refuse the sensitive write if the security
    // store is unavailable. We refuse BEFORE appending the revision so the
    // audit row and its canonical ledger entry succeed or fail together.
    const securityPrecheck = await getSecurityStore();
    if (!securityPrecheck.ok) {
      reply.code(503);
      return {
        ok: false,
        error: {
          code: "META_AUDIT_STORE_UNAVAILABLE",
          message: "security store unavailable; refusing to record sensitive audit write (EA-11)"
        }
      };
    }

    const database = await getAuditDb();
    const originalTurnId = correlationKeyForAdminTurn(database, body.originalTurnId!);
    if (!originalTurnId) {
      reply.code(404);
      return { ok: false, error: { code: "TURN_NOT_FOUND", message: "问询不存在" } };
    }
    let row;
    try {
      row = appendAssociationRevision(database, {
        originalTurnId,
        effectiveTurnId: body.effectiveTurnId ?? null,
        originalAssociationStatus: body.originalAssociationStatus ?? null,
        effectiveAssociationStatus: body.effectiveAssociationStatus!,
        reason: body.reason!,
        referenceDoc: body.referenceDoc ?? null,
        attributionRuleVersion: body.attributionRuleVersion!,
        classificationVersion: body.classificationVersion!,
        expectedRevision: body.expectedRevision ?? null,
        // Server-resolved actor — body.actor / UA cannot override (EA-11).
        actorKind: actor.actorType === "ui_admin" ? "person" : "automation",
        actorId: actor.actorId,
        instanceId: null,
        instanceStartGeneration: null
      });
    } catch (err) {
      const message = String((err as Error).message ?? err);
      if (message.includes("UNIQUE constraint failed")) {
        reply.code(409);
        return {
          ok: false,
          error: {
            code: "REVISION_DUPLICATE",
            message: "a revision already exists for (original_turn_id, attribution_rule_version)"
          }
        };
      }
      if (message.includes("actorKind")) {
        reply.code(400);
        return { ok: false, error: { code: "INVALID_ACTOR_KIND", message } };
      }
      reply.code(500);
      return { ok: false, error: { code: "INTERNAL", message } };
    }

    // T03b EA-11: meta-audit write persisted to security_events canonical ledger.
    // Use the per-revision row id as the operationId so distinct revisions
    // don't collapse into one projection operation.
    const meta = await securityPrecheck.value.appendEvent({
      eventId: `audit-association-revision-${row.id}`,
      operationId: `association-revision-${row.id}`,
      phase: "commit",
      actor: actor.actorId,
      actorType: actor.actorType,
      auditEventKind: "association_revision",
      objectHash: sha256Hex(Buffer.from(JSON.stringify(row), "utf8")),
      resultSummary: `original=${row.originalTurnId} effective=${row.effectiveAssociationStatus}`
    });
    if (!meta.ok) {
      // Roll back: delete the just-written revision so the audit row and its
      // canonical ledger entry remain consistent. EA-11 closure.
      database
        .prepare(`DELETE FROM association_revisions WHERE id = ?`)
        .run(row.id);
      reply.code(503);
      return {
        ok: false,
        error: {
          code: "META_AUDIT_WRITE_FAILED",
          message: `security_events write failed: ${meta.reason ?? "unknown"}`
        }
      };
    }
    return { ok: true, data: serializeAssociationRevision(row) };
  });

  // T03b — GET /api/admin/audit/association-revisions
  // T03c: meta-audit (EA-11): actor from request.lucyAdmin, body never read.
  // Precheck security store; refuse (503) if unavailable so the audit trail
  // always records who saw it.
  app.get<{
    Querystring: { originalTurnId?: string; limit?: string };
  }>("/api/admin/audit/association-revisions", async (request, reply) => {
    let actor;
    try {
      actor = resolveActorOr401(request);
    } catch (err) {
      reply.code(401);
      return { ok: false, error: { code: "ACTOR_UNRESOLVED", message: String(err) } };
    }

    const securityPrecheck = await getSecurityStore();
    if (!securityPrecheck.ok) {
      reply.code(503);
      return {
        ok: false,
        error: {
          code: "META_AUDIT_STORE_UNAVAILABLE",
          message: "security store unavailable; refusing sensitive read (EA-11)"
        }
      };
    }

    const database = await getAuditDb();
    const limit = Math.min(parseInt(request.query.limit ?? "50", 10) || 50, 500);
    const requestedTurnId = request.query.originalTurnId ?? null;
    const filterTurnId = requestedTurnId && /^\d+$/.test(requestedTurnId.trim())
      ? correlationKeyForAdminTurn(database, requestedTurnId)
      : requestedTurnId;
    if (requestedTurnId && /^\d+$/.test(requestedTurnId.trim()) && !filterTurnId) {
      return { ok: true, data: [] };
    }
    const rows = listAssociationRevisions(database, {
      originalTurnId: filterTurnId ?? undefined,
      limit
    });

    // Meta-audit. operationId includes the filter so list investigations can be
    // tied back to a single operation; failures here are logged but do NOT block
    // the read response — the audit trail loses fidelity, not the data.
    const opId = `audit-list-association-revisions-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    const meta = await securityPrecheck.value.appendEvent({
      eventId: `${opId}-read`,
      operationId: opId,
      phase: "result",
      actor: actor.actorId,
      actorType: actor.actorType,
      auditEventKind: "audit_management",
      objectHash: sha256Hex(
        Buffer.from(JSON.stringify({ filterTurnId, limit, rowCount: rows.length }), "utf8")
      ),
      resultSummary: `list-association-revisions rows=${rows.length} filter=${filterTurnId ?? "*"}`
    });
    if (!meta.ok) {
      // Surface as a degraded response header; the data is still returned but
      // marked unverified. EA-11 closure: never silently drop the meta-audit.
      reply.header("x-audit-trust-meta", "degraded");
    }

    return { ok: true, data: rows.map(serializeAssociationRevision) };
  });

  // T03b — GET /api/admin/audit/:id/effective-association
  // 返回单条 access_log 的 original / effective 双视图。
  // T03c: meta-audit at single-row detail (EA-11 closure).
  app.get<{ Params: { id: string } }>(
    "/api/admin/audit/:id/effective-association",
    async (request, reply) => {
      const id = Number(request.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        reply.code(400);
        return { ok: false, error: { code: "INVALID_ID" } };
      }

      let actor;
      try {
        actor = resolveActorOr401(request);
      } catch (err) {
        reply.code(401);
        return { ok: false, error: { code: "ACTOR_UNRESOLVED", message: String(err) } };
      }

      const securityPrecheck = await getSecurityStore();
      if (!securityPrecheck.ok) {
        reply.code(503);
        return {
          ok: false,
          error: {
            code: "META_AUDIT_STORE_UNAVAILABLE",
            message: "security store unavailable; refusing sensitive detail (EA-11)"
          }
        };
      }

      const database = await getAuditDb();
      const view = effectiveAssociationFor(database, id);
      if (!view) {
        reply.code(404);
        return { ok: false, error: { code: "NOT_FOUND" } };
      }

      const opId = `audit-effective-association-${id}-${Date.now()}`;
      const meta = await securityPrecheck.value.appendEvent({
        eventId: `${opId}-read`,
        operationId: opId,
        phase: "result",
        actor: actor.actorId,
        actorType: actor.actorType,
        auditEventKind: "audit_management",
        objectHash: sha256Hex(Buffer.from(JSON.stringify(view), "utf8")),
        resultSummary: `effective-association access_log_id=${id} rev=${view.revisionCount}`
      });
      if (!meta.ok) {
        reply.header("x-audit-trust-meta", "degraded");
      }

      return { ok: true, data: view };
    }
  );

  // ─── B19 / E-3：v2 导出正式路径 ────────────────────────────────────────────
  //
  // 此前 `performExportV2` / `buildExportPackV2` **没有任何 HTTP 路由**，只有测试
  // 能调用（E-3）。这里把 v2 导出接成正式路径。
  //
  // 关键点（B19 / E-2 / B21）：
  //   - `S` 取 canonical ledger 的**已提交上界**（`security/store.ts` 的
  //     `maxEventSeq()`），**不取**投影自身的序号。
  //   - T3 = 60s，自**捕获 S 那一刻**起算；等待重试不重置计时。
  //   - 正式导出失败时**不发布**半成品包；诊断包必须显式标 partial。
  app.get<{
    Querystring: {
      mode?: string;
      confirmDiagnostic?: string;
      from?: string;
      until?: string;
      userId?: string;
      tool?: string;
      toolMode?: string;
      includeAuthFailures?: string;
      exportedBy?: string;
      exportReason?: string;
      exportApprovalRef?: string;
      prevExportId?: string;
    };
  }>("/api/admin/audit/export-v2", async (request, reply) => {
    const query = request.query;
    const mode = query.mode === "diagnostic" ? "diagnostic" : "complete";
    if (mode === "diagnostic" && query.confirmDiagnostic !== "true") {
      reply.code(400);
      return {
        ok: false,
        error: { code: "DIAGNOSTIC_REQUIRES_CONFIRM", message: "confirmDiagnostic=true is required" }
      };
    }
    const toolParsed = parseToolModeQuery(query.tool, query.toolMode, query.includeAuthFailures);
    if (!toolParsed.ok) return toolFilterErrorResponse(reply, toolParsed.reason);

    // N26-6 / P1-62: T3 starts at request arrival so capacity wait counts into the deadline.
    const catchUpStartedAt = Date.now();
    const deadlineMs = DEFAULT_CATCH_UP_DEADLINE_MS;
    return runAuditExportHeavy(
      request,
      async () => {
        const store = await getSecurityStore();
        if (!store.ok) {
          reply.code(503);
          return { ok: false, error: { code: "SECURITY_STORE_UNAVAILABLE", message: "security store unavailable" } };
        }
        // B19 / E-2：`S` 的唯一正确来源是账本已提交上界。
        const upperSeq = store.value.maxEventSeq();
        if (!upperSeq.ok) {
          reply.code(503);
          return { ok: false, error: { code: "SECURITY_STORE_UNAVAILABLE", message: "ledger watermark unavailable" } };
        }

        const database = await getAuditDb();
        // N26: waitForProjectionCatchUp returns { caughtUp, lag } relative to S.
        const catchUp = await waitForProjectionCatchUp(database, upperSeq.value, deadlineMs, catchUpStartedAt);
        const forcedLag = forcedUatProjectionLag(request.headers);
        const projectionLag = Math.max(catchUp.lag, forcedLag);
        const caughtUp = catchUp.caughtUp && forcedLag === 0;

        try {
          const result = await performExportV2({
            mode,
            confirmDiagnostic: query.confirmDiagnostic === "true",
            fixedFilter: {
              from: query.from,
              until: query.until,
              userId: query.userId,
              tool: toolParsed.active ? toolParsed.input : undefined,
              toolMode: toolParsed.active && toolParsed.explicitMode ? toolParsed.mode : undefined
            },
            fixedZone: "UTC",
            projectionLag,
            auditStoreAvailable: true,
            securityStoreAvailable: true,
            backupOk: true,
            snapshotDb: database,
            sourceDb: database,
            classificationVersion: CLASSIFICATION_VERSION_V2P5,
            digestVersion: DIGEST_VERSION_V2P5,
            ledgerUpperSeq: upperSeq.value,
            catchUpStartedAt,
            catchUpDeadlineMs: deadlineMs,
            provenance: {
              exportedBy: query.exportedBy ?? null,
              exportReason: query.exportReason ?? null,
              exportApprovalRef: query.exportApprovalRef ?? null
            },
            prevExportId: query.prevExportId ?? null
          });
          if (mode === "complete" && !caughtUp) {
            reply.code(409);
            return {
              ok: false,
              error: { code: "PROJECTION_NOT_CAUGHT_UP", message: "projection did not reach the captured ledger watermark" }
            };
          }
          reply.header("content-type", "text/csv; charset=utf-8");
          reply.header("X-Audit-Upper-Seq", String(result.upperSeq));
          reply.header("x-lucy-audit-upper-seq", String(result.upperSeq));
          applyToolEchoHeaders(reply, toolParsed);
          return result.csv;
        } catch (err) {
          const message = String((err as Error).message ?? err);
          reply.code(409);
          return { ok: false, error: { code: "EXPORT_FAILED", message } };
        }
      },
      { deadlineMs: Math.max(0, deadlineMs - (Date.now() - catchUpStartedAt)) }
    );
  });

  app.get<{
    Querystring: {
      mode?: string;
      confirmDiagnostic?: string;
      from?: string;
      until?: string;
      userId?: string;
      tool?: string;
      toolMode?: string;
      includeAuthFailures?: string;
      exportedBy?: string;
      exportReason?: string;
      exportApprovalRef?: string;
      prevExportId?: string;
    };
  }>("/api/admin/audit/export-pack-v2", async (request, reply) => {
    const query = request.query;
    const mode = query.mode === "diagnostic" ? "diagnostic" : "complete";
    if (mode === "diagnostic" && query.confirmDiagnostic !== "true") {
      reply.code(400);
      return {
        ok: false,
        error: { code: "DIAGNOSTIC_REQUIRES_CONFIRM", message: "confirmDiagnostic=true is required" }
      };
    }
    const toolParsed = parseToolModeQuery(query.tool, query.toolMode, query.includeAuthFailures);
    if (!toolParsed.ok) return toolFilterErrorResponse(reply, toolParsed.reason);

    // N26-6 / P1-62: T3 starts at request arrival so capacity wait counts into the deadline.
    const catchUpStartedAt = Date.now();
    const deadlineMs = DEFAULT_CATCH_UP_DEADLINE_MS;
    return runAuditExportHeavy(
      request,
      async () => {
        const store = await getSecurityStore();
        if (!store.ok) {
          reply.code(503);
          return { ok: false, error: { code: "SECURITY_STORE_UNAVAILABLE", message: "security store unavailable" } };
        }
        const upperSeq = store.value.maxEventSeq();
        if (!upperSeq.ok) {
          reply.code(503);
          return { ok: false, error: { code: "SECURITY_STORE_UNAVAILABLE", message: "ledger watermark unavailable" } };
        }

        const database = await getAuditDb();
        // N26: waitForProjectionCatchUp returns { caughtUp, lag } relative to S.
        const catchUp = await waitForProjectionCatchUp(database, upperSeq.value, deadlineMs, catchUpStartedAt);
        const forcedLag = forcedUatProjectionLag(request.headers);
        const projectionLag = Math.max(catchUp.lag, forcedLag);
        const caughtUp = catchUp.caughtUp && forcedLag === 0;
        // REQ-0127 UAT-AEC-02：强制 lag 的 complete 在进入导出构造前直接闭包为
        // PROJECTION_NOT_CAUGHT_UP；performExportV2/buildExportPackV2 对 lag>0
        // 会先抛 projection_lag_exceeded，若不提前返回钉死错误码不可达。
        if (mode === "complete" && forcedLag > 0) {
          reply.code(409);
          return {
            ok: false,
            error: { code: "PROJECTION_NOT_CAUGHT_UP", message: "projection did not reach the captured ledger watermark" }
          };
        }

        try {
          const pack = await buildExportPackV2ToFile({
            mode,
            confirmDiagnostic: query.confirmDiagnostic === "true",
            fixedFilter: {
              from: query.from,
              until: query.until,
              userId: query.userId,
              tool: toolParsed.active ? toolParsed.input : undefined,
              toolMode: toolParsed.active && toolParsed.explicitMode ? toolParsed.mode : undefined
            },
            fixedZone: "UTC",
            projectionLag,
            auditStoreAvailable: true,
            securityStoreAvailable: true,
            backupOk: true,
            snapshotDb: database,
            sourceDb: database,
            classificationVersion: CLASSIFICATION_VERSION_V2P5,
            digestVersion: DIGEST_VERSION_V2P5,
            ledgerUpperSeq: upperSeq.value,
            catchUpStartedAt,
            catchUpDeadlineMs: deadlineMs,
            provenance: {
              exportedBy: query.exportedBy ?? null,
              exportReason: query.exportReason ?? null,
              exportApprovalRef: query.exportApprovalRef ?? null
            },
            prevExportId: query.prevExportId ?? null
          });
          if (mode === "complete" && !caughtUp) {
            await unlink(pack.tmpPath).catch(() => undefined);
            reply.code(409);
            return {
              ok: false,
              error: { code: "PROJECTION_NOT_CAUGHT_UP", message: "projection did not reach the captured ledger watermark" }
            };
          }
          reply.header("content-type", "application/zip");
          reply.header("X-Audit-Upper-Seq", String(pack.manifest.ledgerUpperSeq));
          reply.header("x-lucy-audit-upper-seq", String(pack.manifest.ledgerUpperSeq));
          applyToolEchoHeaders(reply, toolParsed);
          return sendTempZipStream(reply, pack.tmpPath);
        } catch (err) {
          if (err instanceof ZipSizeLimitExceededError) {
            reply.code(413);
            reply.header("Cache-Control", "private, no-store");
            return {
              ok: false,
              error: {
                code: "ERR_AUDIT_EXPORT_TOO_LARGE",
                message: `导出内容超过 ${err.limitBytes} 字节上限（约 ${Math.round(err.limitBytes / (1024 * 1024))} MiB），请按时间切片缩小筛选范围后重试`
              }
            };
          }
          const message = String((err as Error).message ?? err);
          reply.code(409);
          return { ok: false, error: { code: "EXPORT_FAILED", message } };
        }
      },
      { deadlineMs: Math.max(0, deadlineMs - (Date.now() - catchUpStartedAt)) }
    );
  });
}

function serializeTraceEvent(row: TraceEventRow) {
  return {
    id: row.id,
    traceId: row.traceId,
    spanId: row.spanId,
    parentSpanId: row.parentSpanId ?? undefined,
    spanType: row.spanType,
    actorKind: row.actorKind,
    actorId: row.actorId ?? undefined,
    status: row.status,
    startedAt: row.startedAt,
    endedAt: row.endedAt ?? undefined,
    sessionId: row.sessionId ?? undefined,
    turnId: row.turnId ?? undefined,
    requestId: row.requestId ?? undefined,
    policyDecision: row.policyDecision ?? undefined,
    artifactHashes: row.artifactHashes,
    metadata: row.metadata,
    createdAt: row.createdAt
  };
}

function serializeEvidenceEvent(row: EvidenceEventRow) {
  return {
    id: row.id,
    traceEventId: row.traceEventId ?? undefined,
    traceId: row.traceId,
    evidenceKind: row.evidenceKind,
    evidenceRef: row.evidenceRef,
    evidenceVersion: row.evidenceVersion ?? undefined,
    evidenceHash: row.evidenceHash ?? undefined,
    relation: row.relation,
    reviewer: row.reviewer ?? undefined,
    metadata: row.metadata,
    createdAt: row.createdAt
  };
}

// ─── T03b: association_revisions endpoints (audit-trust-2026-10-19-r1) ──────
//
// Contract §2.6 / §4.2. Actor is resolved from the verified session context
// (`request.lucyAdmin`) via `trustedActorFromRequest`. Body fields like
// `actor` / `actor_id` / User-Agent / forwarded headers are **never** consulted.
// This is the EA-11 closure: meta-audit writes are bound to server-resolved
// actors; body.actor and UA cannot impersonate.

import {
  appendAssociationRevision,
  effectiveAssociationFor,
  listAssociationRevisions,
  type AssociationRevisionRow
} from "../proxy/association-revision.js";

function resolveActorOr401(request: any): ReturnType<typeof trustedActorFromRequest> {
  return trustedActorFromRequest(request);
}

function serializeAssociationRevision(row: AssociationRevisionRow) {
  return {
    id: row.id,
    originalTurnId: row.originalTurnId,
    effectiveTurnId: row.effectiveTurnId,
    originalAssociationStatus: row.originalAssociationStatus,
    effectiveAssociationStatus: row.effectiveAssociationStatus,
    reason: row.reason,
    referenceDoc: row.referenceDoc,
    attributionRuleVersion: row.attributionRuleVersion,
    actorKind: row.actorKind,
    actorId: row.actorId,
    instanceId: row.instanceId,
    instanceStartGeneration: row.instanceStartGeneration,
    ts: row.ts,
    classificationVersion: row.classificationVersion,
    expectedRevision: row.expectedRevision
  };
}
