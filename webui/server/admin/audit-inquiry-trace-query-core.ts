/**
 * REQ-0301 — pure trace query/projection/filter/pagination core.
 *
 * Executed either in-process for `:memory:` unit fixtures or inside the
 * read-only `audit-trace-read-worker`. It must never import main-thread state
 * (SecurityStore write handle, HMAC signing key, Fastify, in-memory singletons).
 */
import type Database from "better-sqlite3";
import { createHash } from "node:crypto";
import {
  TRACE_ACCESS_CLASS_VALUES,
  TRACE_DELIVERY_STATE_VALUES,
  TRACE_FACET_BUDGET_MS,
  TRACE_FACET_VALUE_LIMIT,
  TRACE_FACET_VALUE_MAX_CODE_POINTS,
  TRACE_OUTCOME_VALUES,
  TRACE_QUESTION_STATE_VALUES,
  TRACE_QUERY_TOOL_SET,
  TRACE_SQL_EXEC_VALUES,
  TRACE_SQL_SENT_VALUES,
  TRACE_TRUNCATED_VALUES,
  type TraceAccessClass,
  type TraceAccessClassFilter,
  type TraceCallSummaryBlock,
  type TraceDeliveryOutcome,
  type TraceDeliveryState,
  type TraceErrorResponse,
  type TraceInquiryReference,
  type TraceOutputSummary,
  type TracePageInfo,
  type TraceQuestionState,
  type TraceReadBlock,
  type TraceReadCompleteness,
  type TraceReadFacetResponse,
  type TraceReadHiddenCounts,
  type TraceReadView,
  type TraceReadWatermark,
  type TraceResultShape,
  type TraceSqlExecValue,
  type TraceSqlSentValue,
  type TraceStepAttempt,
  type TraceStepDTO,
  type TraceStepEncodedValue,
  type TraceStepMissingReason,
  type TraceStepSql,
  type TraceTruncatedValue
} from "../../src/lib/audit-inquiry-trace-contract.js";
import type { SecurityEvent } from "../security/types.js";
import { AUDIT_PROJECTOR_NAME, type ProjectionStatus } from "../security/projector.js";
import { redactAuditSummary } from "../security/redaction.js";
import { hydrateTimeoutDiagnostics } from "../proxy/timeout-diagnostics.js";
import { canonicalAuditJson } from "../proxy/audit-privacy.js";
import { INGRESS_SETTLE_GRACE_MS, resolveIngressDeliveryTerminal } from "../proxy/ingress-reconcile.js";
import { shouldIncludeAuthFailures } from "./audit-auth-failure-filter.js";
import {
  MonitorSnapshotExpiredError,
  isMonitorSnapshotExpiredError,
  scanMonitorSnapshotRows,
  type MonitorSnapshotSelection
} from "../ops/monitor-snapshot-core.js";
import { readMembershipGeneration } from "./audit-inquiry-serial.js";
import { inquiryKindMatches, inquiryKindOfTurn, parseInquiryKindFilter } from "./audit-inquiry-kind.js";
import {
  accessGrade,
  accessGradeSql,
  isMcpProtocolMethod,
  protocolConditionSql
} from "../proxy/usage-classification.js";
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
import { presentStoredClient } from "../proxy/request-client-meta.js";
import { SESSION_VISIT_SUMMARY_PREFIX, sessionVisitSummary } from "../audit-session-visit-summary.js";
import {
  MCP_TOOL_MAPPING_VERSION,
  SUPPORTED_TOOL_SEARCH_MODES,
  isMcpAuditChannel,
  isValidToolSearchMode,
  projectAuditToolDisplay,
  resolveToolSearchFilter,
  type ResolvedToolSearchFilter,
  type ToolSearchMode
} from "../mcp/tool-name-projection.js";
import {
  EMPTY_ACCESS_LOG_TOOL_COLUMNS,
  buildMcpChannelSql,
  buildToolFilterSql,
  buildToolQueryMeta,
  detectAccessLogToolColumns,
  matchesToolFilterInMemory,
  parseToolModeQuery
} from "./audit-tool-filter-sql.js";

type AnyRow = Record<string, any>;

export type CanonicalFilters = Record<string, unknown> & {
  since: string | null;
  until: string | null;
  accessClass: TraceAccessClassFilter;
  tool?: string;
  toolMode?: string;
  /** REQ-0378 S5 — optional channel narrowing (`mcp` only narrows; `all` is a no-op). */
  channel?: string;
};

const TRACE_ACCESS_LOG_FIELDS = [
  "id",
  "ts",
  "user_id",
  "token_label",
  "token_hash_prefix",
  "lucy_session_id",
  "lucy_turn_id",
  "lucy_platform",
  "client",
  "client_version",
  "reported_client",
  "reported_client_version",
  "client_ip",
  "user_agent",
  "device_name",
  "tool",
  // REQ-0378 F03 — channel attribution columns (additive; NULL on legacy DBs).
  "endpoint_id",
  "channel",
  "tables",
  "args_summary",
  "args_exec",
  "attempts",
  "query_hash",
  "query_length",
  "query_operation",
  "query_preview",
  "query_artifact_ref",
  "generated_sql",
  "outcome",
  "error_detail",
  "duration_ms",
  "response_bytes",
  "response_row_count",
  "response_column_count",
  "response_truncated",
  "response_columns_json",
  "next_step_kind",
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
  "turn_attribution_mode",
  "turn_attribution_confidence",
  "turn_attribution_reason",
  "is_slow_call",
  "primary_status",
  "execution_status",
  "authorization_status",
  "association_status",
  "effective_association_status",
  "delivery_status",
  "null_reason",
  "usability_status",
  "client_event_id",
  "ingress_event_id",
  "credential_principal_id",
  "timeout_diagnostics_json",
  "operation_id",
  "direct_write",
  "reconstructed_from_ledger",
  "call_access_class",
  "sql_text",
  "sql_missing_reason",
  "sql_sent",
  "sql_exec",
  "capture_path",
  "question_text",
  "question_text_suppressed",
  "question_truncated",
  "question_original_length",
  "question_summary",
  // REQ-0378 F04 — MCP 名称取证列（additive；旧库缺列时按 NULL 读出）。
  "mcp_requested_name",
  "mcp_capability_id",
  "mcp_mapping_version",
  "mcp_execution_name",
] as const;

/**
 * REQ-0378 F04 — additive MCP evidence columns. Old SQLite snapshots may not
 * have them yet; the projection substitutes typed NULLs so reads never fail
 * with `no such column`.
 */
const TRACE_ACCESS_LOG_OPTIONAL_NULL_FIELDS = new Set<string>([
  "endpoint_id",
  "channel",
  "mcp_requested_name",
  "mcp_capability_id",
  "mcp_mapping_version",
  "mcp_execution_name"
]);

const accessLogProjectionCache = new WeakMap<Database.Database, string>();

function accessLogProjection(database: Database.Database): string {
  const cached = accessLogProjectionCache.get(database);
  if (cached) return cached;
  try {
    const available = new Set(
      (database.prepare("PRAGMA table_info(access_log)").all() as Array<{ name: string }>).map(
        (row) => row.name
      )
    );
    const selected = TRACE_ACCESS_LOG_FIELDS.flatMap((field) => {
      if (available.has(field)) return [field];
      return TRACE_ACCESS_LOG_OPTIONAL_NULL_FIELDS.has(field) ? [`NULL AS ${field}`] : [];
    });
    const projection = selected.length > 0 ? selected.join(", ") : "*";
    accessLogProjectionCache.set(database, projection);
    return projection;
  } catch {
    return "*";
  }
}

function qualifyAccessLogProjectionColumn(alias: string, column: string): string {
  // Substituted `NULL AS <field>` expressions are already self-contained.
  return column.includes(" AS ") ? column : `${alias}.${column}`;
}

function qualifiedAccessLogProjection(database: Database.Database, alias = "access_log"): string {
  const projection = accessLogProjection(database);
  if (projection === "*") return `${alias}.*`;
  return projection.split(", ").map((column) => qualifyAccessLogProjectionColumn(alias, column)).join(", ");
}

export class TraceUnavailableError extends Error {}

export class TraceWindowTooLargeError extends Error {
  constructor(readonly result: { status: number; body: unknown }) {
    super("trace_window_too_large");
  }
}

export interface ReadonlySecurityReader {
  firstSeqByOperations(operationIds: readonly string[]): Record<string, number>;
  listEventsByOperationsAt(
    operationIds: readonly string[],
    maxSeq: number
  ): Record<string, SecurityEvent[]>;
  projectionStatus(auditDb: Database.Database): ProjectionStatus;
}

function eventFromRow(row: AnyRow): SecurityEvent {
  return {
    seq: row.seq as number,
    eventId: row.event_id as string,
    operationId: row.operation_id as string,
    phase: row.phase as SecurityEvent["phase"],
    actor: row.actor as string,
    actorType: row.actor_type as string,
    networkInfo: row.network_info as string,
    sessionFingerprint: row.session_fingerprint as string,
    traceId: row.trace_id as string,
    policyVersion: row.policy_version as string,
    contextVersion: row.context_version as string,
    objectHash: row.object_hash as string,
    verdict: row.verdict as string,
    resultSummary: row.result_summary as string,
    auditEventKind: (row.audit_event_kind as string | null) ?? null,
    endpointId: (row.endpoint_id as string | null) ?? null,
    createdAt: row.created_at as number
  };
}

/**
 * Build the read-only security.db adapter used inside the worker. Only the
 * three read surfaces needed by trace reads are exposed; no writes, no schema
 * migration, no write handle.
 */
export function createReadonlySecurityReader(
  securityDb: Database.Database | null
): ReadonlySecurityReader | null {
  if (!securityDb) return null;
  return {
    firstSeqByOperations(operationIds) {
      try {
        const result: Record<string, number> = {};
        const chunk = 500;
        for (let offset = 0; offset < operationIds.length; offset += chunk) {
          const ids = operationIds.slice(offset, offset + chunk);
          const marks = ids.map(() => "?").join(", ");
          const rows = securityDb
            .prepare(
              `SELECT operation_id, MIN(seq) AS first_seq
                 FROM security_events
                WHERE operation_id IN (${marks})
                GROUP BY operation_id`
            )
            .all(...ids) as Array<{ operation_id: string; first_seq: number }>;
          for (const row of rows) result[row.operation_id] = row.first_seq;
        }
        return result;
      } catch {
        throw new TraceUnavailableError("first_seq_failed");
      }
    },
    listEventsByOperationsAt(operationIds, maxSeq) {
      try {
        const grouped: Record<string, SecurityEvent[]> = {};
        const chunk = 400;
        for (let offset = 0; offset < operationIds.length; offset += chunk) {
          const ids = operationIds.slice(offset, offset + chunk);
          const marks = ids.map(() => "?").join(", ");
          const rows = securityDb
            .prepare(
              `SELECT * FROM security_events
                WHERE operation_id IN (${marks}) AND seq <= ?
                ORDER BY seq ASC`
            )
            .all(...ids, maxSeq) as AnyRow[];
          for (const row of rows) {
            const event = eventFromRow(row);
            (grouped[event.operationId] ??= []).push(event);
          }
        }
        return grouped;
      } catch {
        throw new TraceUnavailableError("events_failed");
      }
    },
    projectionStatus(auditDb) {
      try {
        const latestRow = securityDb
          .prepare("SELECT COALESCE(MAX(seq), 0) AS m FROM security_events")
          .get() as { m: number } | undefined;
        const latest = Number(latestRow?.m ?? 0);
        let cursor = 0;
        if (tableExists(auditDb, "security_projection_cursor")) {
          const row = auditDb
            .prepare("SELECT last_seq FROM security_projection_cursor WHERE projector = ?")
            .get(AUDIT_PROJECTOR_NAME) as { last_seq: number } | undefined;
          cursor = Number(row?.last_seq ?? 0);
        }
        const lag = Math.max(0, latest - cursor);
        if (lag === 0) {
          return { complete: true, cursor, latestSeq: latest, lag: 0, delayMs: 0 };
        }
        const oldest = securityDb
          .prepare("SELECT created_at FROM security_events WHERE seq > ? ORDER BY seq ASC LIMIT 1")
          .get(cursor) as { created_at: number } | undefined;
        const delayMs = oldest ? Math.max(0, Date.now() - oldest.created_at) : 0;
        return { complete: false, cursor, latestSeq: latest, lag, delayMs, reason: "projection_lag" };
      } catch {
        throw new TraceUnavailableError("projection_status_failed");
      }
    }
  };
}

export function parseHoursWindow(raw: string | undefined): 1 | 24 | 168 | 720 {
  if (raw === "1") return 1;
  if (raw === "24") return 24;
  if (raw === "720") return 720;
  return 168;
}

export function tableExists(db: Database.Database, name: string): boolean {
  try {
    return db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name) !== undefined;
  } catch {
    return false;
  }
}

export function columnExists(db: Database.Database, table: string, column: string): boolean {
  try {
    const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    return rows.some((row) => row.name === column);
  } catch {
    return false;
  }
}

export function safeParseJson(value: unknown): unknown {
  if (typeof value !== "string" || value.length === 0) return undefined;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

export function readSopCursor(db: Database.Database): number {
  try {
    const row = db
      .prepare("SELECT last_seq FROM security_projection_cursor WHERE projector = ?")
      .get("audit.operations") as { last_seq: number } | undefined;
    return Number(row?.last_seq ?? 0);
  } catch {
    return 0;
  }
}

export function readMaxId(db: Database.Database, table: string): number {
  try {
    if (!tableExists(db, table)) return 0;
    const row = db.prepare(`SELECT COALESCE(MAX(id), 0) AS m FROM ${table}`).get() as { m: number };
    return Number(row?.m ?? 0);
  } catch {
    return 0;
  }
}

export function readMaxInquiryNo(db: Database.Database): number {
  try {
    if (!tableExists(db, "inquiry_correlation_serial")) return 0;
    const row = db.prepare("SELECT COALESCE(MAX(inquiry_no), 0) AS m FROM inquiry_correlation_serial").get() as { m: number };
    return Number(row?.m ?? 0);
  } catch {
    return 0;
  }
}

/**
 * Force the `(ts, duration_ms)` covering index on wide `access_log` tables.
 * SQLite 3.53's planner can otherwise pick `idx_al_ts` (non-covering) for
 * window scans that also read `duration_ms`, turning a few ms into a full
 * 4GB-table row lookup per request. Only emit the hint when the index exists.
 */
function tsDurationIndexHint(database: Database.Database): string {
  try {
    const indexes = database.prepare("PRAGMA index_list('access_log')").all() as Array<{ name?: string; partial?: number }>;
    const usable = indexes.some((row) => row.name === "idx_al_ts_duration" && Number(row.partial ?? 0) === 0);
    return usable ? "INDEXED BY idx_al_ts_duration" : "";
  } catch {
    return "";
  }
}

type DeliveryInfo = {
  outcome: TraceDeliveryOutcome;
  state: TraceDeliveryState;
  futureOnly: boolean;
  ledger: boolean;
};

const PROJECTION_STATE_RANK: Record<string, number> = {
  admitted: 1,
  pending: 1,
  recorded: 1,
  prepared: 2,
  delivered: 3,
  failed: 3,
  interrupted: 3,
  committed: 3,
  aborted: 3,
  needs_review: 2
};

function projectedStateOfEvent(event: SecurityEvent): string {
  switch (event.phase) {
    case "request_admitted":
      return "admitted";
    case "response_prepared":
      return "prepared";
    case "response_delivered":
      return "delivered";
    case "response_failed":
      return "failed";
    case "interrupted":
      return "interrupted";
    case "prepare":
      return "pending";
    case "commit":
      return "committed";
    case "abort":
      return "aborted";
    case "recovery":
      return event.verdict === "needs_review" ? "needs_review" : "recorded";
    default:
      return "recorded";
  }
}

function foldEventsAsOf(events: SecurityEvent[]): { state: string; detail: string } | null {
  if (events.length === 0) return null;
  let state = "";
  let rank = 0;
  let detail = "";
  for (const event of events) {
    const next = projectedStateOfEvent(event);
    const nextRank = PROJECTION_STATE_RANK[next] ?? 0;
    if (nextRank >= rank) {
      state = next;
      rank = nextRank;
    }
    let candidate = "";
    if (event.phase === "interrupted") candidate = event.verdict ?? "";
    else {
      const summary = safeParseJson(event.resultSummary) as Record<string, unknown> | undefined;
      candidate = typeof summary?.reason === "string" ? summary.reason : "";
    }
    if (candidate) detail = candidate;
  }
  return state ? { state, detail } : null;
}

type DeliveryEvaluator = {
  evaluate: (operationId: string | null, directWrite: boolean, reconstructed: boolean) => DeliveryInfo;
};

function deliveryUnknown(asOfIso: string): TraceDeliveryOutcome {
  return { state: "unknown", reason: "legacy", observedAt: asOfIso };
}

export function preparedDeliveryEvaluator(args: {
  database: Database.Database;
  reader: ReadonlySecurityReader | null;
  operationIds: string[];
  watermark: TraceReadWatermark;
  asOfMs: number;
  liveOperationIds: ReadonlySet<string>;
}): DeliveryEvaluator {
  const { database, reader, watermark, liveOperationIds, asOfMs } = args;
  const uniqueOps = [...new Set(args.operationIds.filter((op) => typeof op === "string" && op.length > 0))];

  let firstSeq: Record<string, number> = {};
  let eventsByOp: Record<string, SecurityEvent[]> = {};
  if (reader && uniqueOps.length > 0) {
    firstSeq = reader.firstSeqByOperations(uniqueOps);
    eventsByOp = reader.listEventsByOperationsAt(uniqueOps, watermark.maxLedgerSeq);
  }

  const sopRows = new Map<string, { state: string; detail: string; last_seq: number }>();
  if (uniqueOps.length > 0 && tableExists(database, "security_operation_projection")) {
    const chunk = 400;
    for (let offset = 0; offset < uniqueOps.length; offset += chunk) {
      const ids = uniqueOps.slice(offset, offset + chunk);
      const marks = ids.map(() => "?").join(",");
      const rows = database
        .prepare(
          `SELECT operation_id, state, detail, last_seq FROM security_operation_projection
            WHERE operation_id IN (${marks})`
        )
        .all(...ids) as Array<{ operation_id: string; state: string; detail: string; last_seq: number }>;
      for (const row of rows) {
        sopRows.set(row.operation_id, { state: row.state, detail: row.detail ?? "", last_seq: Number(row.last_seq) });
      }
    }
  }

  const minLC = Math.min(watermark.maxLedgerSeq, watermark.sopCursor);
  const cache = new Map<string, DeliveryInfo>();

  const compute = (operationId: string | null, directWrite: boolean, reconstructed: boolean): DeliveryInfo => {
    if (!operationId) {
      return {
        outcome: deliveryUnknown(watermark.asOfNow),
        state: "unknown",
        futureOnly: false,
        ledger: false
      };
    }
    const cached = cache.get(operationId);
    if (cached) return cached;
    const minSeq = firstSeq[operationId];
    const events = eventsByOp[operationId] ?? [];
    const futureOnly = minSeq !== undefined && minSeq > watermark.maxLedgerSeq && events.length === 0;
    if (futureOnly) {
      const info: DeliveryInfo = {
        outcome: deliveryUnknown(watermark.asOfNow),
        state: "unknown",
        futureOnly: true,
        ledger: false
      };
      cache.set(operationId, info);
      return info;
    }
    const ledger = events.length > 0;
    if (!ledger) {
      const info: DeliveryInfo = {
        outcome: deliveryUnknown(watermark.asOfNow),
        state: "unknown",
        futureOnly: false,
        ledger: false
      };
      cache.set(operationId, info);
      return info;
    }
    const lastLedgerSeq = events.reduce((max, event) => (event.seq > max ? event.seq : max), 0);
    const receivedEvent = events.find((event) => event.phase === "received");
    const receivedAt = receivedEvent?.createdAt ?? events[0]?.createdAt ?? null;
    const windowSettled = receivedAt !== null
      ? asOfMs >= Math.floor(receivedAt / 3_600_000) * 3_600_000 + 3_600_000 + INGRESS_SETTLE_GRACE_MS
      : false;

    let sopRow: { state: string; detail: string } | null = null;
    const projectedRow = sopRows.get(operationId);
    if (projectedRow && projectedRow.last_seq <= minLC) {
      sopRow = { state: projectedRow.state, detail: projectedRow.detail };
    } else {
      const asOfEvents = events.filter((event) => event.seq <= minLC);
      sopRow = foldEventsAsOf(asOfEvents);
    }

    const terminal = resolveIngressDeliveryTerminal({
      operationId,
      ledger: { lastLedgerSeq },
      accessRows: [{ operationId, directWrite, reconstructedFromLedger: reconstructed } as never],
      sopRow: sopRow ? ({ state: sopRow.state, detail: sopRow.detail } as never) : null,
      sopCursor: watermark.sopCursor,
      liveOperationIds,
      windowSettled
    });
    const reason = "reason" in terminal ? terminal.reason : null;
    const outcome: TraceDeliveryOutcome = {
      state: terminal.state,
      reason: reason ?? null,
      observedAt: watermark.asOfNow
    };
    const info: DeliveryInfo = {
      outcome,
      state: terminal.state,
      futureOnly: false,
      ledger: true
    };
    cache.set(operationId, info);
    return info;
  };

  return { evaluate: compute };
}

// ─── Call facts ─────────────────────────────────────────────────────────────

export type CallLite = {
  row: AnyRow;
  id: number;
  ts: string;
  tool: string;
  outcomeRaw: string;
  effectiveOutcome: (typeof TRACE_OUTCOME_VALUES)[number];
  primaryStatus: string | null;
  truncated: TraceTruncatedValue;
  sqlSentEffective: TraceSqlSentValue;
  sqlExecEffective: TraceSqlExecValue;
  sqlSentRaw: TraceSqlSentValue | null;
  sqlExecRaw: TraceSqlExecValue | null;
  accessClass: TraceAccessClass;
  questionState: TraceQuestionState;
  delivery: DeliveryInfo;
  deliveryOutcome: TraceDeliveryOutcome;
  deliveryState: (typeof TRACE_DELIVERY_STATE_VALUES)[number];
  isQueryTool: boolean;
  responseTruncatedBoolean: boolean | null;
  // REQ-0378 — MCP evidence + channel attribution carried for tool filtering/display.
  mcpRequestedName: string | null;
  mcpCapabilityId: string | null;
  mcpMappingVersion: string | null;
  mcpExecutionName: string | null;
  endpointId: string | null;
  channel: string | null;
};

/** Resolve the active canonical tool filter from trace filters (legacy `tool` ⇒ record). */
export function canonicalToolFilter(filters: CanonicalFilters): ResolvedToolSearchFilter | null {
  // Channel is validated in buildCanonicalFilters; the tool predicate itself
  // stays independent so a malformed channel never widens or drops the tool filter.
  const parsed = parseToolModeQuery(filters.tool, filters.toolMode);
  return parsed.ok && parsed.active ? parsed.resolved : null;
}

/** Additive tool metadata echoed on calls / turns / facets responses. */
export function buildTraceToolResponseMeta(filters: CanonicalFilters): {
  toolQueryMeta: ReturnType<typeof buildToolQueryMeta>;
  supportedToolModes: ToolSearchMode[];
  mappingVersion: string;
} {
  const resolved = canonicalToolFilter(filters);
  const explicitMode = resolved !== null && isValidToolSearchMode(filters.toolMode);
  return {
    toolQueryMeta: buildToolQueryMeta(
      resolved,
      explicitMode,
      typeof filters.channel === "string" ? filters.channel : null
    ),
    supportedToolModes: [...SUPPORTED_TOOL_SEARCH_MODES],
    mappingVersion: MCP_TOOL_MAPPING_VERSION
  };
}

function callToolMatcherRow(call: {
  tool: string;
  mcpRequestedName: string | null;
  mcpCapabilityId: string | null;
  endpointId: string | null;
  channel: string | null;
}) {
  return {
    tool: call.tool,
    mcp_requested_name: call.mcpRequestedName,
    mcp_capability_id: call.mcpCapabilityId,
    endpoint_id: call.endpointId,
    channel: call.channel
  };
}

/** Canonical display bucket for one call row (capability grouped before top-N). */
function callDisplayToolName(call: CallLite): string {
  return projectAuditToolDisplay(callToolMatcherRow(call)).displayName;
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value);
}

function effectiveOutcomeOf(row: AnyRow): (typeof TRACE_OUTCOME_VALUES)[number] {
  const raw = typeof row.outcome === "string" ? row.outcome : "";
  if (raw === "ok" || raw === "error" || raw === "denied" || raw === "budget_stop") return raw;
  if (row.primary_status === "budget_stopped") return "budget_stop";
  return "unknown";
}

function effectiveTruncated(row: AnyRow): TraceTruncatedValue {
  const value = row.response_truncated;
  if (value === 1 || value === true || value === "1") return "true";
  if (value === 0 || value === false || value === "0") return "false";
  return "unknown";
}

function effectiveCallAccessClass(row: AnyRow): TraceAccessClass {
  const raw = row.call_access_class;
  return isOneOf(raw, TRACE_ACCESS_CLASS_VALUES) ? raw : "unclassified";
}

export function effectiveQuestionStateOfRow(row: AnyRow): TraceQuestionState {
  const hasCapture = row.capture_path != null
    || row.question_text != null
    || row.question_text_suppressed != null
    || row.question_original_length != null
    || row.question_truncated != null;
  if (!hasCapture) return "legacy";
  if (Number(row.question_text_suppressed) === 1) return "suppressed";
  if (row.question_text != null) return "reported";
  return "unreported";
}

export function inferredQuestionState(row: AnyRow): TraceQuestionState {
  const questionSummary = typeof row.question_summary === "string" ? row.question_summary : "";
  if (questionSummary.length === 0) return "unreported";
  return "unreported";
}

export function buildCallLite(
  row: AnyRow,
  evaluator: DeliveryEvaluator,
  questionState: TraceQuestionState
): CallLite {
  const delivery = evaluator.evaluate(
    typeof row.operation_id === "string" && row.operation_id.length > 0 ? row.operation_id : null,
    Number(row.direct_write) === 1,
    Number(row.reconstructed_from_ledger) === 1
  );
  const sqlSentRaw = isOneOf(row.sql_sent, TRACE_SQL_SENT_VALUES) ? row.sql_sent : null;
  const sqlExecRaw = isOneOf(row.sql_exec, TRACE_SQL_EXEC_VALUES) ? row.sql_exec : null;
  return {
    row,
    id: Number(row.id),
    ts: String(row.ts),
    tool: String(row.tool ?? ""),
    outcomeRaw: String(row.outcome ?? ""),
    effectiveOutcome: effectiveOutcomeOf(row),
    primaryStatus: typeof row.primary_status === "string" ? row.primary_status : null,
    truncated: effectiveTruncated(row),
    sqlSentEffective: sqlSentRaw ?? "unknown",
    sqlExecEffective: sqlExecRaw ?? "unknown",
    sqlSentRaw,
    sqlExecRaw,
    accessClass: effectiveCallAccessClass(row),
    questionState,
    delivery,
    deliveryOutcome: delivery.outcome,
    deliveryState: delivery.state,
    isQueryTool: TRACE_QUERY_TOOL_SET.has(String(row.tool ?? "")),
    responseTruncatedBoolean: row.response_truncated === null || row.response_truncated === undefined
      ? null
      : (Number(row.response_truncated) === 1 || row.response_truncated === true),
    mcpRequestedName: typeof row.mcp_requested_name === "string" ? row.mcp_requested_name : null,
    mcpCapabilityId: typeof row.mcp_capability_id === "string" ? row.mcp_capability_id : null,
    mcpMappingVersion: typeof row.mcp_mapping_version === "string" ? row.mcp_mapping_version : null,
    mcpExecutionName: typeof row.mcp_execution_name === "string" ? row.mcp_execution_name : null,
    endpointId: typeof row.endpoint_id === "string" ? row.endpoint_id : null,
    channel: typeof row.channel === "string" ? row.channel : null
  };
}

// ─── Turns: bounded facts + shapes ──────────────────────────────────────────

type WindowTurn = {
  id: string;
  source: "reported" | "inferred";
  userId: string;
  client: string | null;
  sessionId: string | null;
  startedAt: string;
  endedAt: string;
  inquiryNo: number | null;
  questionSummary: string | null;
  questionPreview: string | null;
  questionSource: string | null;
  confidence: string;
  toolSummary: string | null;
  sourceSummaryRaw: string | null;
  raw: AnyRow;
  questionState: TraceQuestionState;
  baseAccessClass: "interactive" | "integration" | null;
  calls: CallLite[];
  accessClass: TraceAccessClass;
  resultShapes: TraceResultShape[];
  sources: Array<{ connectionId?: string; schema?: string; sourceName?: string; physicalTable: string }>;
  businessCallCount: number;
  linkedCallCount: number;
  tools: string[];
  kind: ReturnType<typeof inquiryKindOfTurn>;
};

function loadLinkedCallsForTurns(
  database: Database.Database,
  maxCallId: number,
  reportedIds: string[],
  inferredIds: string[]
): { reported: Map<string, AnyRow[]>; inferred: Map<string, AnyRow[]> } {
  const reported = new Map<string, AnyRow[]>();
  const inferred = new Map<string, AnyRow[]>();
  const chunk = 300;
  const projection = accessLogProjection(database);
  for (let offset = 0; offset < reportedIds.length; offset += chunk) {
    const ids = reportedIds.slice(offset, offset + chunk);
    const rows = database
      .prepare(
        `SELECT ${projection} FROM access_log
          WHERE lucy_turn_id IN (SELECT value FROM json_each(?)) AND id <= ?
          ORDER BY ts ASC, id ASC`
      )
      .all(JSON.stringify(ids), maxCallId) as AnyRow[];
    for (const row of rows) {
      const key = String(row.lucy_turn_id);
      const list = reported.get(key);
      if (list) list.push(row);
      else reported.set(key, [row]);
    }
  }
  for (let offset = 0; offset < inferredIds.length; offset += chunk) {
    const ids = inferredIds.slice(offset, offset + chunk);
    const qualified = projection === "*"
      ? "al.*"
      : projection.split(", ").map((c) => qualifyAccessLogProjectionColumn("al", c)).join(", ");
    const rows = database
      .prepare(
        `SELECT ${qualified}, ital.inferred_turn_id AS __link_turn_id
           FROM inferred_turn_access_logs ital
           JOIN access_log al ON al.id = ital.access_log_id
          WHERE ital.inferred_turn_id IN (SELECT value FROM json_each(?)) AND al.id <= ?
          ORDER BY al.ts ASC, al.id ASC`
      )
      .all(JSON.stringify(ids), maxCallId) as AnyRow[];
    for (const row of rows) {
      const key = String(row.__link_turn_id);
      const list = inferred.get(key);
      if (list) list.push(row);
      else inferred.set(key, [row]);
    }
  }
  return { reported, inferred };
}

export function computeResultShapes(calls: CallLite[]): TraceResultShape[] {
  const queryCalls = calls.filter((call) => call.isQueryTool);
  if (queryCalls.length === 0) return [];
  const ordered = [...queryCalls].sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.id - b.id));
  const isBudget = (call: CallLite) => call.outcomeRaw === "budget_stop" || call.primaryStatus === "budget_stopped";
  const isErrorOrDenied = (call: CallLite) => call.outcomeRaw === "error" || call.outcomeRaw === "denied";
  const isSuccess = (call: CallLite) => call.outcomeRaw === "ok";
  const last = ordered[ordered.length - 1]!;
  const shapes: TraceResultShape[] = [];

  const failThenOk = isSuccess(last) && ordered.slice(0, -1).some(isErrorOrDenied);
  if (failThenOk) shapes.push("fail_then_ok");
  if (ordered.every(isErrorOrDenied)) shapes.push("all_failed");
  if (isBudget(last)) shapes.push("budget_stop");
  const truncatedDelivered = ordered.some(
    (call) => isSuccess(call)
      && call.responseTruncatedBoolean === true
      && call.deliveryOutcome.state === "delivered"
  );
  if (truncatedDelivered) shapes.push("truncated_delivery");
  return shapes;
}

export function turnAccessClassOf(base: "interactive" | "integration" | null, calls: CallLite[]): TraceAccessClass {
  if (calls.some((call) => call.accessClass === "probe")) return "probe";
  if (base === "interactive" || base === "integration") return base;
  return "unclassified";
}

type CallFilterSet = {
  tool?: string;
  toolMode?: ToolSearchMode;
  toolFilter?: ResolvedToolSearchFilter;
  channel?: "mcp";
  outcome?: string;
  truncated?: TraceTruncatedValue;
  sqlSent?: TraceSqlSentValue;
  sqlExec?: TraceSqlExecValue;
  deliveryState?: string;
};

const CALL_FILTER_KEYS = ["tool", "channel", "outcome", "truncated", "sqlSent", "sqlExec", "deliveryState"] as const;
type CallFilterKey = (typeof CALL_FILTER_KEYS)[number];

function omitCallFilter(set: CallFilterSet, key: string): void {
  if ((CALL_FILTER_KEYS as readonly string[]).includes(key)) {
    delete (set as Record<string, unknown>)[key];
  }
  if (key === "tool") {
    delete set.toolFilter;
    delete set.toolMode;
  }
}

function callMatchesFilters(call: CallLite, filters: CallFilterSet, omit?: string): boolean {
  if (omit !== "tool" && filters.toolFilter) {
    if (!matchesToolFilterInMemory(callToolMatcherRow(call), filters.toolFilter)) return false;
  }
  if (omit !== "channel" && filters.channel === "mcp") {
    if (!isMcpAuditChannel(callToolMatcherRow(call))) return false;
  }
  if (omit !== "outcome" && filters.outcome && call.effectiveOutcome !== filters.outcome) return false;
  if (omit !== "truncated" && filters.truncated && call.truncated !== filters.truncated) return false;
  if (omit !== "sqlSent" && filters.sqlSent && call.sqlSentEffective !== filters.sqlSent) return false;
  if (omit !== "sqlExec" && filters.sqlExec && call.sqlExecEffective !== filters.sqlExec) return false;
  if (omit !== "deliveryState" && filters.deliveryState && call.deliveryState !== filters.deliveryState) return false;
  return true;
}

export function turnCallFilterSet(filters: CanonicalFilters): CallFilterSet {
  const set: CallFilterSet = {};
  if (typeof filters.tool === "string" && filters.tool.trim()) {
    const resolved = canonicalToolFilter(filters);
    if (resolved) {
      set.tool = resolved.input;
      set.toolMode = resolved.mode;
      set.toolFilter = resolved;
    }
  }
  if (filters.channel === "mcp") set.channel = "mcp";
  if (typeof filters.outcome === "string" && filters.outcome) set.outcome = filters.outcome;
  if (isOneOf(filters.truncated, TRACE_TRUNCATED_VALUES)) set.truncated = filters.truncated;
  if (isOneOf(filters.sqlSent, TRACE_SQL_SENT_VALUES)) set.sqlSent = filters.sqlSent;
  if (isOneOf(filters.sqlExec, TRACE_SQL_EXEC_VALUES)) set.sqlExec = filters.sqlExec;
  if (isOneOf(filters.deliveryState, TRACE_DELIVERY_STATE_VALUES)) set.deliveryState = filters.deliveryState;
  return set;
}

function hasAnyCallFilter(set: CallFilterSet, omit?: string): boolean {
  return CALL_FILTER_KEYS.some((key) => key !== omit && set[key] !== undefined);
}

function turnMatchesCallFilters(turn: WindowTurn, set: CallFilterSet, omit?: string): boolean {
  if (!hasAnyCallFilter(set, omit)) return true;
  return turn.calls.some((call) => callMatchesFilters(call, set, omit));
}

export function turnLegacyFiltersPass(
  turn: WindowTurn,
  filters: CanonicalFilters,
  options: { tablesMap?: Map<string, Set<string>>; omit?: string } = {}
): boolean {
  const source = filters.source === "inferred" || filters.source === "reported" ? filters.source : "all";
  if (source !== "all" && turn.source !== source) return false;
  const turnIdRaw = String(filters.turnId ?? filters.key ?? "").trim();
  if (turnIdRaw) {
    if (/^\d+$/.test(turnIdRaw)) {
      if (turn.inquiryNo !== Number(turnIdRaw)) return false;
    } else if (turnIdRaw.startsWith("lucy_") || turnIdRaw.startsWith("inf_")) {
      if (turn.id !== turnIdRaw) return false;
    } else if (!turn.id.toLowerCase().includes(turnIdRaw.toLowerCase())) {
      return false;
    }
  }
  const summaryNeedle = String(filters.q ?? "").trim().toLowerCase();
  if (summaryNeedle) {
    const hay = [turn.questionSummary, turn.questionPreview, turn.userId]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    if (!hay.includes(summaryNeedle)) return false;
  }
  const tableNeedle = String(filters.tableSearch ?? "").trim().toLowerCase();
  if (tableNeedle) {
    const tables = new Set<string>();
    for (const sourceEntry of turn.sources) tables.add(sourceEntry.physicalTable);
    for (const table of options.tablesMap?.get(turn.id) ?? []) tables.add(table);
    const hay = [...tables].join(" ").toLowerCase();
    if (!hay.includes(tableNeedle)) return false;
  }
  const outcomeFilter = typeof filters.outcome === "string" ? filters.outcome : "";
  if (outcomeFilter && options.omit !== "outcome") {
    const matches = turn.calls.some((call) => call.effectiveOutcome === outcomeFilter);
    if (!matches) return false;
  }
  const kindFilter = parseInquiryKindFilter(typeof filters.inquiryKind === "string" ? filters.inquiryKind : undefined);
  if (!inquiryKindMatches(turn.kind, kindFilter)) return false;
  return true;
}

export function turnMatchesTraceFilters(
  turn: WindowTurn,
  filters: CanonicalFilters,
  callSet: CallFilterSet,
  omit?: string
): boolean {
  const accessClass = filters.accessClass as TraceAccessClassFilter;
  if (omit !== "accessClass" && accessClass !== "all" && turn.accessClass !== accessClass) return false;
  const questionState = filters.questionState as TraceQuestionState | undefined;
  if (omit !== "questionState" && questionState && turn.questionState !== questionState) return false;
  const shape = filters.shape as TraceResultShape | undefined;
  if (omit !== "shape" && shape && !turn.resultShapes.includes(shape)) return false;
  return turnMatchesCallFilters(turn, callSet, omit);
}

export function resolveCorrelationKeyReadOnly(db: Database.Database, raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (tableExists(db, "inquiry_correlation_serial")) {
    if (/^\d+$/.test(value)) {
      const row = db
        .prepare("SELECT correlation_key FROM inquiry_correlation_serial WHERE inquiry_no = ?")
        .get(Number(value)) as { correlation_key: string } | undefined;
      return row?.correlation_key ?? null;
    }
    const row = db
      .prepare("SELECT correlation_key FROM inquiry_correlation_serial WHERE correlation_key = ?")
      .get(value) as { correlation_key: string } | undefined;
    if (row) return row.correlation_key;
  }
  if (tableExists(db, "conversation_turns")) {
    const row = db.prepare("SELECT turn_id FROM conversation_turns WHERE turn_id = ?").get(value) as { turn_id: string } | undefined;
    if (row) return row.turn_id;
  }
  if (tableExists(db, "inferred_turns")) {
    const row = db.prepare("SELECT inferred_turn_id FROM inferred_turns WHERE inferred_turn_id = ?").get(value) as { inferred_turn_id: string } | undefined;
    if (row) return row.inferred_turn_id;
  }
  return null;
}

type DisplayedIdentity = {
  client: string | null;
  reportedClient: string | null;
  reportedClientVersion: string | null;
  questionSummary: string | null;
};

/** Same read-only identity resolution as `displayedTurnIdentity` in admin/audit.ts. */
export function resolveDisplayedIdentity(
  callRows: AnyRow[],
  fallback: { client?: string | null; questionSummary?: string | null }
): DisplayedIdentity {
  let source: Parameters<typeof presentStoredClient>[0] = { client: fallback.client ?? undefined };
  if (callRows.length > 0) {
    const sorted = [...callRows].sort((a, b) => {
      const rank = (tool: unknown) => (tool === "initialize" ? 0 : 1);
      const byTool = rank(a.tool) - rank(b.tool);
      if (byTool !== 0) return byTool;
      if (String(a.ts) < String(b.ts)) return -1;
      if (String(a.ts) > String(b.ts)) return 1;
      return Number(a.id) - Number(b.id);
    });
    const row = sorted[0]!;
    source = {
      client: row.client ?? null,
      client_version: row.client_version ?? null,
      user_agent: row.user_agent ?? null,
      reported_client: row.reported_client ?? null,
      reported_client_version: row.reported_client_version ?? null
    };
  }
  const shown = presentStoredClient(source);
  const client = shown.client ?? fallback.client ?? null;
  const summaryRaw = fallback.questionSummary ?? null;
  const questionSummary = summaryRaw && summaryRaw.startsWith(SESSION_VISIT_SUMMARY_PREFIX)
    ? sessionVisitSummary(client ?? undefined)
    : summaryRaw;
  return {
    client,
    reportedClient: shown.reportedClient ?? null,
    reportedClientVersion: shown.reportedClientVersion ?? null,
    questionSummary
  };
}

export function loadWindowCallCountsFor(
  database: Database.Database,
  totalSince: string,
  slowSince: string,
  p95Ms: number,
  user: string | null
): { totalCallsInWindow: number; slowCallsInFilter: number } {
  try {
    const indexHint = tsDurationIndexHint(database);
    if (p95Ms > 0 && slowSince === totalSince && !user) {
      // Single covering pass over idx_al_ts_duration(ts, duration_ms).
      const row = database
        .prepare(
          `SELECT COUNT(*) AS total_cnt,
                  COALESCE(SUM(CASE WHEN duration_ms > ? THEN 1 ELSE 0 END), 0) AS slow_cnt
             FROM access_log ${indexHint} WHERE ts >= ?`
        )
        .get(p95Ms, totalSince) as { total_cnt?: number; slow_cnt?: number } | undefined;
      return {
        totalCallsInWindow: Number(row?.total_cnt ?? 0),
        slowCallsInFilter: Number(row?.slow_cnt ?? 0)
      };
    }
    const totalRow = database
      .prepare(`SELECT COUNT(*) AS cnt FROM access_log ${indexHint} WHERE ts >= ?`)
      .get(totalSince) as { cnt: number };
    const totalCallsInWindow = Number(totalRow?.cnt ?? 0);
    if (p95Ms <= 0) return { totalCallsInWindow, slowCallsInFilter: 0 };
    if (user) {
      // Unary `+` keeps SQLite off idx_al_duration(duration_ms) so the
      // selective idx_al_user_ts(user_id, ts) drives the scan.
      const slowRow = database
        .prepare(
          `SELECT COUNT(*) AS cnt FROM access_log
            WHERE user_id = ? AND ts >= ? AND +duration_ms > ?`
        )
        .get(user, slowSince, p95Ms) as { cnt: number };
      return { totalCallsInWindow, slowCallsInFilter: Number(slowRow?.cnt ?? 0) };
    }
    // Real UI requests pass an explicit `since` that rarely equals the
    // clock-aligned window start. Keep `duration_ms` out of WHERE so SQLite
    // cannot pick non-covering idx_al_duration(duration_ms) and is forced onto
    // COVERING INDEX idx_al_ts_duration(ts, duration_ms).
    const slowRow = database
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN duration_ms > ? THEN 1 ELSE 0 END), 0) AS cnt
           FROM access_log ${indexHint} WHERE ts >= ?`
      )
      .get(p95Ms, slowSince) as { cnt: number };
    return { totalCallsInWindow, slowCallsInFilter: Number(slowRow?.cnt ?? 0) };
  } catch {
    return { totalCallsInWindow: 0, slowCallsInFilter: 0 };
  }
}

export function loadTurnsBase(
  database: Database.Database,
  filters: CanonicalFilters,
  watermark: TraceReadWatermark,
  evaluator: DeliveryEvaluator
): { turns: WindowTurn[]; tablesMap: Map<string, Set<string>> } {
  const since = filters.since;
  const until = filters.until;
  const user = typeof filters.user === "string" && filters.user ? filters.user : null;
  const sourceFilter = filters.source === "inferred" || filters.source === "reported" ? filters.source : "all";

  const reportedHasBase = columnExists(database, "conversation_turns", "inquiry_base_access_class");
  const inferredHasBase = columnExists(database, "inferred_turns", "inquiry_base_access_class");

  const reportedRows: AnyRow[] = [];
  if (sourceFilter !== "inferred" && tableExists(database, "conversation_turns")) {
    const conditions = ["(inquiry_no IS NULL OR inquiry_no <= @maxInquiryNo)"];
    const params: Record<string, unknown> = { maxInquiryNo: watermark.maxInquiryNo };
    if (since) { conditions.push("created_at >= @since"); params.since = since; }
    if (until) { conditions.push("created_at <= @until"); params.until = until; }
    if (user) { conditions.push("user_id = @user"); params.user = user; }
    const baseCol = reportedHasBase ? "inquiry_base_access_class" : "NULL AS inquiry_base_access_class";
    reportedRows.push(
      ...(database.prepare(
        `SELECT turn_id, user_id, client, session_id, created_at, question_summary, question_preview,
                question_source, inquiry_no, capture_path, question_text, question_text_suppressed,
                question_truncated, question_original_length, prev_inquiry_id, prev_inquiry_no,
                relation, follow_up_of, association_status, ${baseCol}
           FROM conversation_turns WHERE ${conditions.join(" AND ")}`
      ).all(params) as AnyRow[])
    );
  }

  const inferredRows: AnyRow[] = [];
  if (sourceFilter !== "reported" && tableExists(database, "inferred_turns")) {
    const conditions = ["(inquiry_no IS NULL OR inquiry_no <= @maxInquiryNo)"];
    const params: Record<string, unknown> = { maxInquiryNo: watermark.maxInquiryNo };
    if (since) { conditions.push("started_at >= @since"); params.since = since; }
    if (until) { conditions.push("started_at <= @until"); params.until = until; }
    if (user) { conditions.push("user_id = @user"); params.user = user; }
    const baseCol = inferredHasBase ? "inquiry_base_access_class" : "NULL AS inquiry_base_access_class";
    inferredRows.push(
      ...(database.prepare(
        `SELECT inferred_turn_id, user_id, client, session_id, started_at, ended_at, business_call_count,
                tool_summary, source_summary, question_summary, confidence, inquiry_no,
                created_at, updated_at, ${baseCol}
           FROM inferred_turns WHERE ${conditions.join(" AND ")}`
      ).all(params) as AnyRow[])
    );
  }

  const reportedIds = reportedRows.map((row) => String(row.turn_id));
  const inferredIds = inferredRows.map((row) => String(row.inferred_turn_id));
  const links = loadLinkedCallsForTurns(database, watermark.maxCallId, reportedIds, inferredIds);

  const pending: PendingTurn[] = [];
  for (const row of reportedRows) pending.push({ row, source: "reported" });
  for (const row of inferredRows) pending.push({ row, source: "inferred" });
  return buildWindowTurns(database, pending, links, evaluator);
}

type PendingTurn = { row: AnyRow; source: "reported" | "inferred" };

function buildWindowTurns(
  database: Database.Database,
  pending: PendingTurn[],
  links: { reported: Map<string, AnyRow[]>; inferred: Map<string, AnyRow[]> },
  evaluator: DeliveryEvaluator
): { turns: WindowTurn[]; tablesMap: Map<string, Set<string>> } {
  const callRowsFor = (item: PendingTurn): AnyRow[] => {
    const id = item.source === "reported" ? String(item.row.turn_id) : String(item.row.inferred_turn_id);
    return (item.source === "reported" ? links.reported : links.inferred).get(id) ?? [];
  };

  // Load access_log_sources for all linked calls and table_forbidden tables.
  const allCallIds = pending.flatMap((item) => callRowsFor(item).map((row) => Number(row.id)));
  const sourcesByCall = new Map<number, Array<{ connectionId?: string; schema?: string; sourceName?: string; physicalTable: string }>>();
  const tablesMap = new Map<string, Set<string>>();
  if (allCallIds.length > 0) {
    const chunk = 400;
    for (let offset = 0; offset < allCallIds.length; offset += chunk) {
      const ids = allCallIds.slice(offset, offset + chunk);
      const rows = database
        .prepare(
          `SELECT access_log_id, connection_id, schema_name, source_name, physical_table
             FROM access_log_sources WHERE access_log_id IN (SELECT value FROM json_each(?))`
        )
        .all(JSON.stringify(ids)) as AnyRow[];
      for (const row of rows) {
        const id = Number(row.access_log_id);
        const list = sourcesByCall.get(id) ?? [];
        list.push({
          connectionId: row.connection_id ?? undefined,
          schema: row.schema_name ?? undefined,
          sourceName: row.source_name ?? undefined,
          physicalTable: String(row.physical_table)
        });
        sourcesByCall.set(id, list);
      }
    }
  }

  const turns: WindowTurn[] = [];
  for (const item of pending) {
    const questionState = item.source === "reported"
      ? effectiveQuestionStateOfRow(item.row)
      : inferredQuestionState(item.row);
    const calls = callRowsFor(item)
      .map((row) => buildCallLite(row, evaluator, questionState))
      .filter((call) => !call.delivery.futureOnly)
      .sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.id - b.id));
    const baseRaw = item.row.inquiry_base_access_class;
    const baseAccessClass = baseRaw === "interactive" || baseRaw === "integration" ? baseRaw : null;
    const id = item.source === "reported" ? String(item.row.turn_id) : String(item.row.inferred_turn_id);
    const storedSources = safeParseJson(item.source === "inferred" ? item.row.source_summary : null);
    const sources: WindowTurn["sources"] = [];
    if (Array.isArray(storedSources)) {
      for (const entry of storedSources) {
        if (entry && typeof entry === "object" && typeof (entry as AnyRow).physicalTable === "string") {
          sources.push(entry as WindowTurn["sources"][number]);
        }
      }
    }
    for (const call of calls) {
      const callSources = sourcesByCall.get(call.id) ?? [];
      for (const source of callSources) {
        const key = `${source.connectionId ?? "unknown"}.${source.schema ?? "unknown"}.${source.sourceName ?? source.physicalTable}`;
        if (!sources.some((existing) => `${existing.connectionId ?? "unknown"}.${existing.schema ?? "unknown"}.${existing.sourceName ?? existing.physicalTable}` === key)) {
          sources.push(source);
        }
      }
      const forbidden = typeof call.row.decision_reason === "string" && call.row.decision_reason.startsWith("table_forbidden:")
        ? call.row.decision_reason.slice("table_forbidden:".length).split(";")[0]?.trim()
        : null;
      if (forbidden) {
        if (!sources.some((existing) => existing.physicalTable === forbidden)) {
          sources.push({ physicalTable: forbidden });
        }
      }
    }
    const tableSet = tablesMap.get(id) ?? new Set<string>();
    for (const source of sources) tableSet.add(source.physicalTable);
    tablesMap.set(id, tableSet);

    const startedAt = item.source === "reported"
      ? String(item.row.created_at)
      : (calls.length > 0 ? calls[0]!.ts : String(item.row.started_at));
    const endedAt = item.source === "reported"
      ? (calls.length > 0 ? calls[calls.length - 1]!.ts : String(item.row.created_at))
      : (calls.length > 0 ? calls[calls.length - 1]!.ts : String(item.row.ended_at));
    const questionSummary = typeof item.row.question_summary === "string" ? item.row.question_summary : null;
    const questionSource = typeof item.row.question_source === "string" ? item.row.question_source : null;
    const kind = inquiryKindOfTurn({ source: item.source, questionSource, questionSummary });
    const tools = [...new Set(calls.map((call) => call.tool))];
    const businessCallCount = item.source === "reported"
      ? calls.length
      : calls.filter((call) => {
          const tablesValue = call.row.tables;
          const hasTables = typeof tablesValue === "string" && tablesValue.trim() && tablesValue !== "null" && tablesValue !== "[]";
          const forbidden = typeof call.row.decision_reason === "string" && call.row.decision_reason.startsWith("table_forbidden:");
          return Boolean(hasTables || forbidden);
        }).length;
    const accessClass = turnAccessClassOf(baseAccessClass, calls);
    turns.push({
      id,
      source: item.source,
      userId: String(item.row.user_id),
      client: typeof item.row.client === "string" ? item.row.client : null,
      sessionId: typeof item.row.session_id === "string" ? item.row.session_id : null,
      startedAt,
      endedAt,
      inquiryNo: item.row.inquiry_no == null ? null : Number(item.row.inquiry_no),
      questionSummary,
      questionPreview: typeof item.row.question_preview === "string" ? item.row.question_preview : null,
      questionSource,
      confidence: typeof item.row.confidence === "string" ? item.row.confidence : "high",
      toolSummary: typeof item.row.tool_summary === "string" ? item.row.tool_summary : null,
      sourceSummaryRaw: typeof item.row.source_summary === "string" ? item.row.source_summary : null,
      raw: item.row,
      questionState,
      baseAccessClass,
      calls,
      accessClass,
      resultShapes: computeResultShapes(calls),
      sources,
      businessCallCount,
      linkedCallCount: calls.length,
      tools,
      kind
    });
  }

  return { turns, tablesMap };
}

// ─── Facet helpers ──────────────────────────────────────────────────────────

function facetDomain(facet: string): readonly string[] | null {
  switch (facet) {
    case "accessClass":
      return TRACE_ACCESS_CLASS_VALUES;
    case "questionState":
      return TRACE_QUESTION_STATE_VALUES;
    case "truncated":
      return TRACE_TRUNCATED_VALUES;
    case "sqlSent":
      return TRACE_SQL_SENT_VALUES;
    case "sqlExec":
      return TRACE_SQL_EXEC_VALUES;
    case "deliveryState":
      return TRACE_DELIVERY_STATE_VALUES;
    case "outcome":
      return TRACE_OUTCOME_VALUES;
    default:
      return null;
  }
}

export type FacetComputeResult =
  | { status: "ready"; values: Array<{ value: string; count: number }> }
  | { status: "unavailable"; reason: string };

function checkToolCardinality(values: string[]): boolean {
  if (values.length > TRACE_FACET_VALUE_LIMIT) return false;
  return values.every((value) => Array.from(value).length <= TRACE_FACET_VALUE_MAX_CODE_POINTS);
}

function countFacetFromTurns(
  turns: WindowTurn[],
  filters: CanonicalFilters,
  facet: string,
  legacyPass: (turn: WindowTurn) => boolean,
  deadline: number
): FacetComputeResult {
  if (performance.now() > deadline) return { status: "unavailable", reason: "timeout" };
  const callSet = turnCallFilterSet(filters);
  const base = turns.filter((turn) => legacyPass(turn) && turnMatchesTraceFilters(turn, filters, callSet, facet));
  if (performance.now() > deadline) return { status: "unavailable", reason: "timeout" };
  const domain = facetDomain(facet);
  if (domain) {
    const counts = new Map<string, number>();
    for (const value of domain) counts.set(value, 0);
    for (const turn of base) {
      if (facet === "accessClass") {
        counts.set(turn.accessClass, (counts.get(turn.accessClass) ?? 0) + 1);
      } else if (facet === "questionState") {
        counts.set(turn.questionState, (counts.get(turn.questionState) ?? 0) + 1);
      } else {
        const seen = new Set<string>();
        for (const call of turn.calls) {
          if (!callMatchesFilters(call, callSet, facet)) continue;
          const value = facet === "outcome" ? call.effectiveOutcome
            : facet === "truncated" ? call.truncated
              : facet === "sqlSent" ? call.sqlSentEffective
                : facet === "sqlExec" ? call.sqlExecEffective
                  : call.deliveryState;
          seen.add(value);
        }
        for (const value of seen) counts.set(value, (counts.get(value) ?? 0) + 1);
      }
    }
    return {
      status: "ready",
      values: domain.map((value) => ({ value, count: counts.get(value) ?? 0 }))
    };
  }
  if (facet === "tool") {
    const counts = new Map<string, number>();
    let tick = 0;
    for (const turn of base) {
      if ((tick++ & 63) === 0 && performance.now() > deadline) {
        return { status: "unavailable", reason: "timeout" };
      }
      const seen = new Set<string>();
      for (const call of turn.calls) {
        if (!callMatchesFilters(call, callSet, "tool")) continue;
        // REQ-0378 — group by capability bucket; a multi-alias turn counts at most once.
        seen.add(callDisplayToolName(call));
      }
      for (const value of seen) counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    const values = [...counts.keys()];
    if (!checkToolCardinality(values)) return { status: "unavailable", reason: "cardinality_limit" };
    return {
      status: "ready",
      values: values
        .map((value) => ({ value, count: counts.get(value) ?? 0 }))
        .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
    };
  }
  return { status: "unavailable", reason: "read_failed" };
}

// ─── SQL pushdown expressions (Implements §3.1/§3.2/§3.3 of REQ-0314) ───────

type SqlJoinBag = { clauses: string[]; keys: Set<string> };

function emptyJoinBag(): SqlJoinBag {
  return { clauses: [], keys: new Set() };
}

function ensureSqlJoin(bag: SqlJoinBag, key: string, clause: string): void {
  if (bag.keys.has(key)) return;
  bag.keys.add(key);
  bag.clauses.push(clause);
}

function sqlStringLiterals(values: readonly string[]): string {
  return values.map((value) => `'${value.replaceAll("'", "''")}'`).join(", ");
}

const EFFECTIVE_OUTCOME_VALUES = ["ok", "error", "denied", "budget_stop"] as const;

function effectiveCallAccessClassSql(alias: string): string {
  const col = `${alias}.call_access_class`;
  return `CASE WHEN (typeof(${col}) = 'text' AND ${col} IN (${sqlStringLiterals(TRACE_ACCESS_CLASS_VALUES)})) THEN ${col} ELSE 'unclassified' END`;
}

function effectiveOutcomeSql(alias: string): string {
  return `CASE WHEN (typeof(${alias}.outcome) = 'text' AND ${alias}.outcome IN (${sqlStringLiterals(EFFECTIVE_OUTCOME_VALUES)})) THEN ${alias}.outcome WHEN ${alias}.primary_status = 'budget_stopped' THEN 'budget_stop' ELSE 'unknown' END`;
}

function effectiveTruncatedSql(alias: string): string {
  const col = `${alias}.response_truncated`;
  return `CASE WHEN ${col} IN (1, '1') THEN 'true' WHEN ${col} IN (0, '0') THEN 'false' ELSE 'unknown' END`;
}

function effectiveSqlSentSql(alias: string): string {
  const col = `${alias}.sql_sent`;
  return `CASE WHEN (typeof(${col}) = 'text' AND ${col} IN (${sqlStringLiterals(TRACE_SQL_SENT_VALUES)})) THEN ${col} ELSE 'unknown' END`;
}

function effectiveSqlExecSql(alias: string): string {
  const col = `${alias}.sql_exec`;
  return `CASE WHEN (typeof(${col}) = 'text' AND ${col} IN (${sqlStringLiterals(TRACE_SQL_EXEC_VALUES)})) THEN ${col} ELSE 'unknown' END`;
}

function callIsLegacySql(alias: string): string {
  return `(${alias}.operation_id IS NULL AND ${alias}.call_access_class IS NULL AND ${alias}.sql_sent IS NULL AND ${alias}.sql_exec IS NULL AND ${alias}.args_exec IS NULL AND ${alias}.attempts IS NULL)`;
}

/**
 * Effective call questionState, mirroring `loadTurnQuestionStates` +
 * `prepareCallLites`: conversation_turns wins, then inferred_turns
 * (always "unreported"), then the legacy-call fallback.
 */
function callQuestionStateSql(
  database: Database.Database,
  alias: string,
  bag: SqlJoinBag
): string {
  const hasCt = tableExists(database, "conversation_turns");
  const hasIt = tableExists(database, "inferred_turns");
  const idCol = `${alias}.lucy_turn_id`;
  const activeId = `(${idCol} IS NOT NULL AND ${idCol} != '')`;
  if (hasCt) {
    ensureSqlJoin(
      bag,
      "ct",
      `LEFT JOIN conversation_turns ct ON ct.turn_id = ${idCol} AND ${activeId}`
    );
  }
  if (hasIt) {
    ensureSqlJoin(
      bag,
      "it",
      `LEFT JOIN inferred_turns it ON it.inferred_turn_id = ${idCol} AND ${activeId}`
    );
  }
  const branches: string[] = [];
  if (hasCt) {
    const ctState = `CASE
      WHEN ct.capture_path IS NULL AND ct.question_text IS NULL AND ct.question_text_suppressed IS NULL AND ct.question_original_length IS NULL AND ct.question_truncated IS NULL THEN 'legacy'
      WHEN CAST(ct.question_text_suppressed AS REAL) = 1 THEN 'suppressed'
      WHEN ct.question_text IS NOT NULL THEN 'reported'
      ELSE 'unreported'
    END`;
    branches.push(`WHEN ct.turn_id IS NOT NULL THEN (${ctState})`);
  }
  if (hasIt) {
    branches.push(`WHEN it.inferred_turn_id IS NOT NULL THEN 'unreported'`);
  }
  return `CASE ${branches.join(" ")} WHEN ${callIsLegacySql(alias)} THEN 'legacy' ELSE 'unreported' END`;
}

function callsFromSql(bag: SqlJoinBag): string {
  return bag.clauses.length > 0 ? `access_log ${bag.clauses.join(" ")}` : "access_log";
}

function buildCallFilterConditions(
  alias: string,
  set: CallFilterSet,
  params: Record<string, unknown>,
  prefix: string,
  database?: Database.Database
): string[] {
  const conditions: string[] = [];
  if (set.toolFilter) {
    const cols = database
      ? detectAccessLogToolColumns(database)
      : EMPTY_ACCESS_LOG_TOOL_COLUMNS;
    const built = buildToolFilterSql({ alias, resolved: set.toolFilter, cols, paramPrefix: prefix });
    conditions.push(...built.conditions);
    Object.assign(params, built.params);
  } else if (set.tool !== undefined) {
    conditions.push(`${alias}.tool = @${prefix}Tool`);
    params[`${prefix}Tool`] = set.tool;
  }
  if (set.channel === "mcp") {
    const cols = database
      ? detectAccessLogToolColumns(database)
      : EMPTY_ACCESS_LOG_TOOL_COLUMNS;
    conditions.push(buildMcpChannelSql(alias, cols));
  }
  if (set.outcome !== undefined) {
    conditions.push(`(${effectiveOutcomeSql(alias)}) = @${prefix}Outcome`);
    params[`${prefix}Outcome`] = set.outcome;
  }
  if (set.truncated !== undefined) {
    conditions.push(`(${effectiveTruncatedSql(alias)}) = @${prefix}Truncated`);
    params[`${prefix}Truncated`] = set.truncated;
  }
  if (set.sqlSent !== undefined) {
    conditions.push(`(${effectiveSqlSentSql(alias)}) = @${prefix}SqlSent`);
    params[`${prefix}SqlSent`] = set.sqlSent;
  }
  if (set.sqlExec !== undefined) {
    conditions.push(`(${effectiveSqlExecSql(alias)}) = @${prefix}SqlExec`);
    params[`${prefix}SqlExec`] = set.sqlExec;
  }
  // deliveryState requires cross-database as-of settlement and never enters SQL.
  return conditions;
}

function buildCallsWhere(
  database: Database.Database,
  filters: CanonicalFilters,
  watermark: TraceReadWatermark,
  omit?: string,
  bag: SqlJoinBag = emptyJoinBag()
): { conditions: string[]; params: Record<string, unknown>; joins: SqlJoinBag } {
  // Unary `+` prevents SQLite from preferring an INTEGER PRIMARY KEY rowid
  // range (a full heap scan) over the covering trace index when ANALYZE stats
  // are present; `id <= maxCallId` is still enforced as a residual filter.
  const conditions: string[] = ["+access_log.id <= @maxCallId"];
  const params: Record<string, unknown> = { maxCallId: watermark.maxCallId };

  if (filters.since) { conditions.push("access_log.ts >= @since"); params.since = filters.since; }
  if (filters.until) { conditions.push("access_log.ts <= @until"); params.until = filters.until; }
  if (typeof filters.user === "string" && filters.user) { conditions.push("access_log.user_id = @user"); params.user = filters.user; }
  if (typeof filters.tokenHashPrefix === "string" && filters.tokenHashPrefix) {
    conditions.push("access_log.token_hash_prefix = @tokenHashPrefix");
    params.tokenHashPrefix = filters.tokenHashPrefix;
  }
  if (omit !== "tool") {
    const toolFilter = canonicalToolFilter(filters);
    if (toolFilter) {
      const cols = detectAccessLogToolColumns(database);
      const built = buildToolFilterSql({
        alias: "access_log",
        resolved: toolFilter,
        cols,
        paramPrefix: "toolF"
      });
      conditions.push(...built.conditions);
      Object.assign(params, built.params);
    }
  }
  if (filters.channel === "mcp") {
    const channelCols = detectAccessLogToolColumns(database);
    conditions.push(buildMcpChannelSql("access_log", channelCols));
  }
  if (typeof filters.primaryStatus === "string" && filters.primaryStatus) {
    conditions.push(
      filters.primaryStatus === "unknown"
        ? "(access_log.primary_status IS NULL OR access_log.primary_status = 'unknown')"
        : "access_log.primary_status = @primaryStatus"
    );
    params.primaryStatus = filters.primaryStatus;
  }
  if (omit !== "outcome" && typeof filters.outcome === "string" && filters.outcome) {
    conditions.push(`(${effectiveOutcomeSql("access_log")}) = @outcome`);
    params.outcome = filters.outcome;
  }
  if (omit !== "accessClass") {
    const accessClass = filters.accessClass;
    if (accessClass !== "all") {
      if (typeof accessClass === "string") {
        conditions.push(`(${effectiveCallAccessClassSql("access_log")}) = @accessClass`);
        params.accessClass = accessClass;
      } else {
        conditions.push("0");
      }
    }
  }
  if (omit !== "truncated" && typeof filters.truncated === "string" && filters.truncated) {
    conditions.push(`(${effectiveTruncatedSql("access_log")}) = @truncated`);
    params.truncated = filters.truncated;
  }
  if (omit !== "sqlSent" && typeof filters.sqlSent === "string" && filters.sqlSent) {
    conditions.push(`(${effectiveSqlSentSql("access_log")}) = @sqlSent`);
    params.sqlSent = filters.sqlSent;
  }
  if (omit !== "sqlExec" && typeof filters.sqlExec === "string" && filters.sqlExec) {
    conditions.push(`(${effectiveSqlExecSql("access_log")}) = @sqlExec`);
    params.sqlExec = filters.sqlExec;
  }
  if (omit !== "questionState" && typeof filters.questionState === "string" && filters.questionState) {
    conditions.push(`(${callQuestionStateSql(database, "access_log", bag)}) = @questionState`);
    params.questionState = filters.questionState;
  }
  if (typeof filters.tableSearch === "string" && filters.tableSearch) {
    conditions.push("access_log.tables LIKE @tableSearch");
    params.tableSearch = `%${filters.tableSearch}%`;
  }
  if (typeof filters.sessionId === "string" && filters.sessionId) {
    conditions.push("access_log.lucy_session_id = @sessionId");
    params.sessionId = filters.sessionId;
  }
  if (typeof filters.clientIp === "string" && filters.clientIp) {
    conditions.push("IFNULL(access_log.client_ip, '') LIKE @clientIp");
    params.clientIp = `%${filters.clientIp}%`;
  }
  if (typeof filters.deviceName === "string" && filters.deviceName) {
    conditions.push("IFNULL(access_log.device_name, '') LIKE @deviceName");
    params.deviceName = `%${filters.deviceName}%`;
  }
  if (typeof filters.key === "string" && filters.key) {
    conditions.push(
      `(CAST(access_log.id AS TEXT) LIKE @key OR IFNULL(access_log.lucy_turn_id, '') LIKE @key OR EXISTS (
        SELECT 1 FROM inferred_turn_access_logs ital
        WHERE ital.access_log_id = access_log.id AND ital.inferred_turn_id LIKE @key
      ))`
    );
    params.key = `%${filters.key}%`;
  }
  const turnRaw = typeof filters.turnId === "string" ? filters.turnId.trim() : "";
  if (turnRaw) {
    const resolved = /^\d+$/.test(turnRaw)
      ? (resolveCorrelationKeyReadOnly(database, turnRaw) ?? "\u0000missing-inquiry-serial")
      : turnRaw;
    if (resolved.startsWith("lucy_") || resolved.startsWith("inf_") || resolved === "\u0000missing-inquiry-serial") {
      conditions.push(
        `(IFNULL(access_log.lucy_turn_id, '') = @turnIdExact OR EXISTS (
          SELECT 1 FROM inferred_turn_access_logs ital
          WHERE ital.access_log_id = access_log.id AND ital.inferred_turn_id = @turnIdExact
        ))`
      );
      params.turnIdExact = resolved;
    } else {
      conditions.push(
        `(IFNULL(access_log.lucy_turn_id, '') LIKE @turnId OR EXISTS (
          SELECT 1 FROM inferred_turn_access_logs ital
          WHERE ital.access_log_id = access_log.id AND ital.inferred_turn_id LIKE @turnId
        ))`
      );
      params.turnId = `%${resolved}%`;
    }
  }
  const eventRaw = typeof filters.eventId === "string" ? filters.eventId.trim() : "";
  if (eventRaw) {
    if (/^\d+$/.test(eventRaw)) {
      conditions.push("access_log.id = @eventIdExact");
      params.eventIdExact = eventRaw;
    } else {
      conditions.push("CAST(access_log.id AS TEXT) LIKE @eventId");
      params.eventId = `%${eventRaw}%`;
    }
  }
  const callSource = typeof filters.callSource === "string" ? filters.callSource.trim() : "";
  const platform = typeof filters.platform === "string" ? filters.platform : "";
  if (callSource === "playground") {
    conditions.push("access_log.lucy_platform = @platform");
    params.platform = "mcp-playground";
  } else if (callSource === "agent") {
    conditions.push("(access_log.lucy_platform IS NULL OR access_log.lucy_platform != @playgroundPlatform)");
    params.playgroundPlatform = "mcp-playground";
    if (platform) conditions.push("access_log.lucy_platform = @platform");
    if (platform) params.platform = platform;
  } else if (platform) {
    conditions.push("access_log.lucy_platform = @platform");
    params.platform = platform;
  }

  const includeProtocol = filters.includeProtocol === "true" || callSource === "playground";
  const turnScoped = Boolean((typeof filters.turnId === "string" && filters.turnId.trim()) || (typeof filters.key === "string" && filters.key.trim()));
  if (!includeProtocol && !turnScoped) {
    conditions.push(`NOT ${protocolConditionSql("access_log").sql}`);
  }
  const gradeRaw = typeof filters.accessGrade === "string" ? filters.accessGrade : "";
  let grade = gradeRaw && gradeRaw !== "all" ? gradeRaw : "exclude_connect";
  if (grade !== "all") {
    const expr = accessGradeSql("access_log").sql;
    if (grade === "exclude_connect") conditions.push(`(${expr}) <> 'connect'`);
    else conditions.push(`(${expr}) = '${grade.replace(/'/g, "''")}'`);
  }
  return { conditions, params, joins: bag };
}

// Kept for backward compatibility (REQ-0301 env override assertions). The
// main trace paths no longer refuse windows by row count.
const TRACE_WINDOW_MAX_ROWS_DEFAULT = 50_000;

export function traceWindowMaxRows(): number {
  const raw = Number(process.env.LUCY_AUDIT_TRACE_MAX_ROWS);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : TRACE_WINDOW_MAX_ROWS_DEFAULT;
}

/**
 * REQ-0378 F05 / S5 — filtered CSV export shares the exact calls predicate and
 * watermark bounds used by the trace calls list. Returns the qualified
 * projection, FROM clause (with any required joins), WHERE conditions and bound
 * params so the exporter can keyset-paginate the same row set.
 */
export function buildTraceCallsExportQuery(
  database: Database.Database,
  filters: CanonicalFilters,
  watermark: TraceReadWatermark
): {
  selectSql: string;
  fromSql: string;
  conditions: string[];
  params: Record<string, unknown>;
} {
  const bag = emptyJoinBag();
  const where = buildCallsWhere(database, filters, watermark, undefined, bag);
  // REQ-0378 S5 — filtered list export must keep the original columns and
  // values of the legacy calls CSV. The trace read projection omits six
  // columns the legacy CSV already emits, so the export uses its own explicit
  // whitelist (never `SELECT *`). Old DBs without these columns read as NULL.
  const exportOnlyFields = [
    "derivation_version",
    "legacy_outcome",
    "digest_kind",
    "preview_version",
    "ledger_seq",
    "error_category"
  ] as const;
  let selectSql: string;
  try {
    const available = new Set(
      (database.prepare("PRAGMA table_info(access_log)").all() as Array<{ name: string }>).map(
        (row) => row.name
      )
    );
    const columns: string[] = [];
    for (const field of TRACE_ACCESS_LOG_FIELDS) {
      if (available.has(field)) columns.push(`access_log.${field}`);
      else if (TRACE_ACCESS_LOG_OPTIONAL_NULL_FIELDS.has(field)) columns.push(`NULL AS ${field}`);
    }
    for (const field of exportOnlyFields) {
      columns.push(available.has(field) ? `access_log.${field}` : `NULL AS ${field}`);
    }
    selectSql = columns.length > 0 ? columns.join(", ") : qualifiedAccessLogProjection(database);
  } catch {
    selectSql = qualifiedAccessLogProjection(database);
  }
  return {
    selectSql,
    fromSql: callsFromSql(bag),
    conditions: where.conditions,
    params: where.params
  };
}

export function loadCallRows(
  database: Database.Database,
  filters: CanonicalFilters,
  watermark: TraceReadWatermark,
  omit?: string
): AnyRow[] {
  if (!tableExists(database, "access_log")) return [];
  const bag = emptyJoinBag();
  const { conditions, params } = buildCallsWhere(database, filters, watermark, omit, bag);
  return database
    .prepare(
      `SELECT ${qualifiedAccessLogProjection(database)} FROM ${callsFromSql(bag)} WHERE ${conditions.join(" AND ")} ORDER BY access_log.ts DESC, access_log.id DESC`
    )
    .all(params) as AnyRow[];
}

function loadTurnQuestionStates(
  database: Database.Database,
  callRows: AnyRow[]
): Map<string, TraceQuestionState> {
  const turnIds = new Set<string>();
  for (const row of callRows) {
    if (typeof row.lucy_turn_id === "string" && row.lucy_turn_id) turnIds.add(row.lucy_turn_id);
  }
  const states = new Map<string, TraceQuestionState>();
  const ids = [...turnIds];
  if (ids.length === 0) return states;
  if (tableExists(database, "conversation_turns")) {
    const rows = database
      .prepare(
        `SELECT turn_id, capture_path, question_text, question_text_suppressed,
                question_truncated, question_original_length
           FROM conversation_turns WHERE turn_id IN (SELECT value FROM json_each(?))`
      )
      .all(JSON.stringify(ids)) as AnyRow[];
    for (const row of rows) states.set(String(row.turn_id), effectiveQuestionStateOfRow(row));
  }
  if (tableExists(database, "inferred_turns")) {
    const rows = database
      .prepare(
        `SELECT inferred_turn_id, question_summary FROM inferred_turns
          WHERE inferred_turn_id IN (SELECT value FROM json_each(?))`
      )
      .all(JSON.stringify(ids)) as AnyRow[];
    for (const row of rows) {
      if (!states.has(String(row.inferred_turn_id))) {
        states.set(String(row.inferred_turn_id), inferredQuestionState(row));
      }
    }
  }
  return states;
}

function prepareCallLites(
  database: Database.Database,
  rows: AnyRow[],
  watermark: TraceReadWatermark,
  scope: { reader: ReadonlySecurityReader | null; liveOperationIds: ReadonlySet<string>; asOfIso: string }
): { lites: CallLite[]; rows: AnyRow[] } {
  const evaluator = preparedDeliveryEvaluator({
    database,
    reader: scope.reader,
    operationIds: rows
      .map((row) => (typeof row.operation_id === "string" ? row.operation_id : ""))
      .filter(Boolean),
    watermark,
    asOfMs: Date.parse(scope.asOfIso),
    liveOperationIds: scope.liveOperationIds
  });
  const turnStates = loadTurnQuestionStates(database, rows);
  const keptRows: AnyRow[] = [];
  const lites: CallLite[] = [];
  for (const row of rows) {
    const turnId = typeof row.lucy_turn_id === "string" && row.lucy_turn_id ? row.lucy_turn_id : "";
    const questionState = turnStates.get(turnId)
      ?? (isLegacyCallRow(row) ? "legacy" : "unreported");
    const lite = buildCallLite(row, evaluator, questionState);
    if (lite.delivery.futureOnly) continue;
    keptRows.push(row);
    lites.push(lite);
  }
  return { lites, rows: keptRows };
}

function isLegacyCallRow(row: AnyRow): boolean {
  return row.operation_id == null
    && row.call_access_class == null
    && row.sql_sent == null
    && row.sql_exec == null
    && row.args_exec == null
    && row.attempts == null;
}

function countFacetFromCalls(
  lites: CallLite[],
  filters: CanonicalFilters,
  facet: string,
  deadline: number
): FacetComputeResult {
  if (performance.now() > deadline) return { status: "unavailable", reason: "timeout" };
  if (facet === "tool") {
    const counts = new Map<string, number>();
    for (const lite of lites) {
      const value = callDisplayToolName(lite);
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    const values = [...counts.keys()];
    if (!checkToolCardinality(values)) return { status: "unavailable", reason: "cardinality_limit" };
    return {
      status: "ready",
      values: values
        .map((value) => ({ value, count: counts.get(value) ?? 0 }))
        .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
    };
  }
  const domain = facetDomain(facet);
  if (!domain) return { status: "unavailable", reason: "read_failed" };
  const counts = new Map<string, number>();
  for (const value of domain) counts.set(value, 0);
  for (const lite of lites) {
    const value = facet === "accessClass" ? lite.accessClass
      : facet === "questionState" ? lite.questionState
        : facet === "outcome" ? lite.effectiveOutcome
          : facet === "truncated" ? lite.truncated
            : facet === "sqlSent" ? lite.sqlSentEffective
              : facet === "sqlExec" ? lite.sqlExecEffective
                : lite.deliveryState;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return { status: "ready", values: domain.map((value) => ({ value, count: counts.get(value) ?? 0 })) };
}

function callMatchesTraceFilters(lite: CallLite, filters: CanonicalFilters, omit?: string): boolean {
  const accessClass = filters.accessClass as TraceAccessClassFilter;
  if (omit !== "accessClass" && accessClass !== "all" && lite.accessClass !== accessClass) return false;
  const questionState = filters.questionState as TraceQuestionState | undefined;
  if (omit !== "questionState" && questionState && lite.questionState !== questionState) return false;
  const truncated = filters.truncated as TraceTruncatedValue | undefined;
  if (omit !== "truncated" && truncated && lite.truncated !== truncated) return false;
  const sqlSent = filters.sqlSent as TraceSqlSentValue | undefined;
  if (omit !== "sqlSent" && sqlSent && lite.sqlSentEffective !== sqlSent) return false;
  const sqlExec = filters.sqlExec as TraceSqlExecValue | undefined;
  if (omit !== "sqlExec" && sqlExec && lite.sqlExecEffective !== sqlExec) return false;
  const deliveryState = filters.deliveryState as TraceDeliveryState | undefined;
  if (omit !== "deliveryState" && deliveryState && lite.deliveryState !== deliveryState) return false;
  const outcome = typeof filters.outcome === "string" && filters.outcome ? filters.outcome : undefined;
  if (omit !== "outcome" && outcome && lite.effectiveOutcome !== outcome) return false;
  if (omit !== "tool") {
    const toolFilter = canonicalToolFilter(filters);
    if (toolFilter && !matchesToolFilterInMemory(callToolMatcherRow(lite), toolFilter)) return false;
  }
  return true;
}

type EnrichScope = {
  reader: ReadonlySecurityReader | null;
  liveOperationIds: ReadonlySet<string>;
  asOfIso: string;
};

/** Enrich only the supplied rows (page/batch) and apply call-level filters. */
function enrichCallRows(
  database: Database.Database,
  rows: AnyRow[],
  watermark: TraceReadWatermark,
  scope: EnrichScope,
  filters?: CanonicalFilters,
  omit?: string
): { lites: CallLite[]; rows: AnyRow[] } {
  if (rows.length === 0) return { lites: [], rows: [] };
  const attributionRows = attachInquiryAttribution(database, rows);
  const prepared = prepareCallLites(database, attributionRows, watermark, scope);
  if (!filters) return prepared;
  const lites: CallLite[] = [];
  const keptRows: AnyRow[] = [];
  for (let index = 0; index < prepared.lites.length; index += 1) {
    const lite = prepared.lites[index]!;
    if (!callMatchesTraceFilters(lite, filters, omit)) continue;
    lites.push(lite);
    keptRows.push(prepared.rows[index]!);
  }
  return { lites, rows: keptRows };
}

function summarizeCallsSql(
  database: Database.Database,
  fromSql: string,
  conditions: string[],
  params: Record<string, unknown>
): { total: number; summary: AnyRow } {
  const where = conditions.join(" AND ");
  const proto = `COALESCE((${protocolConditionSql("access_log").sql}), 0)`;
  // Single GROUP BY scan; JS sums the <= 25 grouped rows (exact same totals
  // and primary-status breakdown as separate agg + groups queries).
  const groups = database
    .prepare(
      `SELECT
         CASE WHEN typeof(access_log.primary_status) = 'text' THEN access_log.primary_status ELSE NULL END AS primary_status,
         CASE WHEN typeof(access_log.outcome) = 'text' THEN access_log.outcome ELSE NULL END AS outcome,
         COUNT(*) AS cnt,
         COALESCE(SUM(CASE WHEN ${proto} THEN 1 ELSE 0 END), 0) AS protocol_calls,
         COALESCE(SUM(CASE WHEN ${proto} THEN 0 ELSE 1 END), 0) AS business_calls,
         COALESCE(SUM(CASE WHEN typeof(access_log.outcome) = 'text' AND access_log.outcome = 'denied' THEN 1 ELSE 0 END), 0) AS denied_calls,
         COALESCE(SUM(CASE WHEN NOT ${proto} AND access_log.tables IS NOT NULL THEN 1 ELSE 0 END), 0) AS data_bearing_calls
       FROM ${fromSql} WHERE ${where}
       GROUP BY 1, 2`
    )
    .all(params) as Array<{
      primary_status?: string | null;
      outcome?: string | null;
      cnt: number;
      protocol_calls?: number;
      business_calls?: number;
      denied_calls?: number;
      data_bearing_calls?: number;
    }>;
  let total = 0;
  let protocolCalls = 0;
  let businessCalls = 0;
  let deniedCalls = 0;
  let dataBearingCalls = 0;
  for (const group of groups) {
    total += Number(group.cnt ?? 0);
    protocolCalls += Number(group.protocol_calls ?? 0);
    businessCalls += Number(group.business_calls ?? 0);
    deniedCalls += Number(group.denied_calls ?? 0);
    dataBearingCalls += Number(group.data_bearing_calls ?? 0);
  }
  const ps = countPrimaryStatusesFromAggregates(groups);
  const summary = emptyCallsSummary();
  summary.protocolCalls = protocolCalls;
  summary.businessCalls = businessCalls;
  summary.deniedCalls = deniedCalls;
  summary.dataBearingCalls = dataBearingCalls;
  summary.primaryStatus = ps.counts;
  summary.primaryStatusClosed = ps.closed;
  summary.legacyOutcome = ps.legacyOutcomeCounts;
  return { total, summary };
}

function buildAuthFailureWhere(
  filters: CanonicalFilters,
  watermark: TraceReadWatermark
): { conditions: string[]; params: Record<string, unknown> } {
  const conditions = ["id <= @maxAuthFailureId"];
  const params: Record<string, unknown> = { maxAuthFailureId: watermark.maxAuthFailureId };
  if (filters.since) { conditions.push("ts >= @since"); params.since = filters.since; }
  if (filters.until) { conditions.push("ts <= @until"); params.until = filters.until; }
  if (typeof filters.user === "string" && filters.user) { conditions.push("user_id = @user"); params.user = filters.user; }
  if (typeof filters.clientIp === "string" && filters.clientIp) {
    conditions.push("IFNULL(client_ip, '') LIKE @clientIp");
    params.clientIp = `%${filters.clientIp}%`;
  }
  if (typeof filters.tokenHashPrefix === "string" && filters.tokenHashPrefix.length > 0) {
    conditions.push("token_hash_prefix = @tokenHashPrefix");
    params.tokenHashPrefix = filters.tokenHashPrefix;
  }
  return { conditions, params };
}

function mapAuthFailureRows(rows: AnyRow[]): AnyRow[] {
  return rows.map((row) => ({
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
  }));
}

function loadAuthFailuresPaged(
  database: Database.Database,
  filters: CanonicalFilters,
  watermark: TraceReadWatermark,
  limit: number,
  offset: number
): { count: number; entries: AnyRow[] } {
  if (!tableExists(database, "auth_failure_log")) return { count: 0, entries: [] };
  const { conditions, params } = buildAuthFailureWhere(filters, watermark);
  const where = conditions.join(" AND ");
  const countRow = database
    .prepare(`SELECT COUNT(*) AS cnt FROM auth_failure_log WHERE ${where}`)
    .get(params) as { cnt: number };
  const rows = database
    .prepare(
      `SELECT id, ts, reason, client_ip, user_agent, token_hash_prefix, user_id, token_label, request_id
         FROM auth_failure_log WHERE ${where} ORDER BY ts DESC, id DESC LIMIT @limit OFFSET @offset`
    )
    .all({ ...params, limit, offset }) as AnyRow[];
  return { count: Number(countRow?.cnt ?? 0), entries: mapAuthFailureRows(rows) };
}

function traceStreamMaxScanRows(): number {
  const raw = Number(process.env.LUCY_AUDIT_TRACE_STREAM_MAX_ROWS);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 50_000;
}

function traceStreamMaxScanMs(): number {
  const raw = Number(process.env.LUCY_AUDIT_TRACE_STREAM_MAX_MS);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 4_000;
}

function traceFacetMaxScanRows(): number {
  const raw = Number(process.env.LUCY_AUDIT_TRACE_FACET_MAX_ROWS);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 50_000;
}

const TRACE_STREAM_BATCH_CALLS = 500;
const TRACE_STREAM_BATCH_TURNS = 200;

export function buildCompleteness(
  database: Database.Database,
  since: string,
  until: string,
  asOfIso: string,
  writeHealthFailures: number | null
): TraceReadCompleteness {
  const observedAt = asOfIso;

  let currentWriteHealth: TraceReadCompleteness["currentWriteHealth"];
  if (writeHealthFailures === null) {
    currentWriteHealth = {
      observedAt,
      windowMinutes: 15,
      failures: null,
      unavailableReason: "read_failed"
    };
  } else {
    currentWriteHealth = {
      observedAt,
      windowMinutes: 15,
      failures: writeHealthFailures
    };
  }

  let historical: TraceReadCompleteness["historical"];
  try {
    const sinceMs = Date.parse(since);
    const untilMs = Date.parse(until);
    const hourlyStart = Math.floor(sinceMs / 3_600_000) * 3_600_000;
    const hourlyEnd = Math.floor(untilMs / 3_600_000) * 3_600_000 + 3_600_000;
    let missing = 0;
    let duplicate = 0;
    let noTerminal = 0;
    let metadataOnly = 0;
    const pendingWindows: TraceReadCompleteness["historical"]["pendingWindows"] = [];
    if (tableExists(database, "ingress_reconcile_window")) {
      const rows = database
        .prepare(
          `SELECT window_start_ms, window_end_ms, state, pending_reasons, missing_count,
                  duplicate_count, no_terminal_count, metadata_only_count, oldest_live_at_ms
             FROM ingress_reconcile_window
            WHERE window_end_ms > ? AND window_start_ms < ?
            ORDER BY window_start_ms ASC`
        )
        .all(hourlyStart, hourlyEnd) as AnyRow[];
      for (const row of rows) {
        missing += Number(row.missing_count ?? 0);
        duplicate += Number(row.duplicate_count ?? 0);
        noTerminal += Number(row.no_terminal_count ?? 0);
        metadataOnly += Number(row.metadata_only_count ?? 0);
        if (row.state === "pending") {
          const reasons = safeParseJson(row.pending_reasons);
          const list = Array.isArray(reasons) ? reasons.map(String) : [];
          const reason: "in_flight" | "cursor_lag" = list.includes("in_flight") ? "in_flight" : "cursor_lag";
          pendingWindows.push({
            since: new Date(Number(row.window_start_ms)).toISOString(),
            until: new Date(Number(row.window_end_ms)).toISOString(),
            reason,
            earliestIngressAt: row.oldest_live_at_ms == null
              ? null
              : new Date(Number(row.oldest_live_at_ms)).toISOString()
          });
        }
      }
    }
    historical = {
      observedAt,
      since,
      until,
      missing,
      duplicate,
      noTerminal,
      metadataOnly,
      pendingWindows
    };
  } catch {
    historical = {
      observedAt,
      since,
      until,
      missing: null,
      duplicate: null,
      noTerminal: null,
      metadataOnly: null,
      pendingWindows: [],
      unavailableReason: "read_failed"
    };
  }

  let evictions: TraceReadCompleteness["evictions"];
  try {
    const ranges: TraceReadCompleteness["evictions"]["ranges"] = [];
    if (tableExists(database, "audit_maintenance_log")) {
      const rows = database
        .prepare(
          `SELECT id, ts, reason FROM audit_maintenance_log
            WHERE event_type = 'trace_evidence_eviction'
            ORDER BY ts DESC, id DESC LIMIT 200`
        )
        .all() as AnyRow[];
      for (const row of rows) {
        const reason = String(row.reason ?? "");
        const rangeMatch = /range=(.*?)\.\.(.*?)(?:\s+traces=|$)/.exec(reason);
        const traceEventsMatch = /trace_events=(\d+)/.exec(reason);
        const from = rangeMatch?.[1] && rangeMatch[1] !== "-" ? rangeMatch[1] : null;
        const to = rangeMatch?.[2] && rangeMatch[2] !== "-" ? rangeMatch[2] : null;
        ranges.push({
          from,
          to,
          count: traceEventsMatch ? Number(traceEventsMatch[1]) : 0,
          maintenanceId: Number(row.id),
          observedAt: String(row.ts)
        });
      }
    }
    evictions = { observedAt, ranges };
  } catch {
    evictions = { observedAt, ranges: [], unavailableReason: "read_failed" };
  }

  return { currentWriteHealth, historical, evictions };
}

// ─── Step DTO mapper ────────────────────────────────────────────────────────

function buildMissingReasons(row: AnyRow, legacy: boolean): Record<string, TraceStepMissingReason> {
  const reasons: Record<string, TraceStepMissingReason> = {};
  const reasonFor = (): TraceStepMissingReason => (legacy ? "legacy" : "not_observed");
  if (row.args_exec == null) reasons.argsExec = reasonFor();
  if (row.attempts == null) reasons.attempts = reasonFor();
  if (row.sql_text == null && row.sql_missing_reason == null && row.sql_sent == null && row.sql_exec == null) {
    reasons.sql = reasonFor();
  }
  if (
    row.response_columns_json == null
    && row.response_row_count == null
    && row.response_bytes == null
    && row.response_truncated == null
    && row.next_step_kind == null
  ) {
    reasons.outputSummary = reasonFor();
  }
  return reasons;
}

function mapStepAttempts(raw: unknown): TraceStepAttempt[] | null {
  const parsed = safeParseJson(raw);
  if (!Array.isArray(parsed)) return null;
  const attempts: TraceStepAttempt[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const entry = item as AnyRow;
    attempts.push({
      attemptId: typeof entry.attemptId === "string"
        ? entry.attemptId
        : typeof entry.attempt_id === "string"
          ? entry.attempt_id
          : undefined,
      target: entry.target === "KTX" || entry.target === "Hive" ? entry.target : "none",
      via: entry.via === "direct" || entry.via === "internal_route" || entry.via === "local" ? entry.via : "local",
      sentAt: typeof entry.sent_at === "string" ? entry.sent_at : (typeof entry.sentAt === "string" ? entry.sentAt : null),
      args: mapAttemptArgs(entry.args),
      result: typeof entry.result === "string" ? entry.result : "unknown",
      reason: typeof entry.reason === "string" ? entry.reason : undefined,
      upstreamNotCalled: entry.upstream_not_called === true || entry.upstreamNotCalled === true || undefined
    });
  }
  return attempts;
}

function mapOutputSummary(row: AnyRow): TraceOutputSummary | null {
  const hasAny = row.response_columns_json != null
    || row.response_row_count != null
    || row.response_bytes != null
    || row.response_truncated != null
    || row.next_step_kind != null
    || row.error_detail != null;
  if (!hasAny) return null;
  let columns: TraceOutputSummary["columns"] = null;
  let columnCount: number | null = null;
  let columnsTruncated: boolean | null = null;
  if (row.response_columns_json != null) {
    const parsed = safeParseJson(row.response_columns_json);
    const normalizeColumns = (list: unknown[]): NonNullable<TraceOutputSummary["columns"]> =>
      list.map((item) => {
        const entry = (item && typeof item === "object" ? item : {}) as AnyRow;
        const typeValue = typeof entry.type === "string" ? entry.type : null;
        return {
          name: String(entry.name ?? ""),
          type: typeValue,
          missingReason: typeof entry.reason === "string"
            ? entry.reason
            : (typeValue === null ? "type_not_provided" : null)
        };
      });
    if (Array.isArray(parsed)) {
      columns = normalizeColumns(parsed);
      columnCount = columns.length;
      columnsTruncated = false;
    } else if (parsed && typeof parsed === "object") {
      const wrapper = parsed as AnyRow;
      if (Array.isArray(wrapper.columns)) {
        columns = normalizeColumns(wrapper.columns);
        columnsTruncated = wrapper.columns_truncated === true;
        columnCount = typeof wrapper.total_columns === "number" ? wrapper.total_columns : columns.length;
      }
    }
  }
  return {
    columns,
    columnCount,
    columnsTruncated,
    rowCount: row.response_row_count == null ? null : Number(row.response_row_count),
    truncated: row.response_truncated == null
      ? null
      : (Number(row.response_truncated) === 1 || row.response_truncated === true),
    limit: null,
    bytes: row.response_bytes == null ? null : Number(row.response_bytes),
    errorCode: null,
    errorText: typeof row.error_detail === "string" ? row.error_detail : null,
    nextStepKind: typeof row.next_step_kind === "string" ? row.next_step_kind : null
  };
}

function packageEncodedValue(value: unknown, canonical: string): TraceStepEncodedValue {
  const wrapper = value && typeof value === "object" && !Array.isArray(value) ? (value as AnyRow) : null;
  if (wrapper && wrapper._lucy_truncated === true && typeof wrapper.sha256 === "string") {
    const originalBytes = typeof wrapper.original_bytes === "number"
      ? wrapper.original_bytes
      : Buffer.byteLength(canonical, "utf8");
    return {
      json: value,
      valueBytes: originalBytes,
      sha256: wrapper.sha256,
      truncated: true,
      originalBytes
    };
  }
  return {
    json: value,
    valueBytes: Buffer.byteLength(canonical, "utf8"),
    sha256: createHash("sha256").update(canonical).digest("hex"),
    truncated: false
  };
}

/** REQ-0219 D7 value packaging; `args_exec` stores the canonical JSON text. */
function mapEncodedArgsExec(raw: unknown): TraceStepEncodedValue | null {
  if (typeof raw !== "string" || raw.length === 0) return null;
  const parsed = safeParseJson(raw);
  if (parsed === undefined) return null;
  return packageEncodedValue(parsed, raw);
}

function mapAttemptArgs(raw: unknown): TraceStepEncodedValue | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === "string") {
    const parsed = safeParseJson(raw);
    if (parsed === undefined) return null;
    return packageEncodedValue(parsed, raw);
  }
  let canonical: string;
  try {
    canonical = canonicalAuditJson(raw);
  } catch {
    return null;
  }
  return packageEncodedValue(raw, canonical);
}

export function buildStepDTO(row: AnyRow, lite: CallLite, asOfIso: string): TraceStepDTO {
  const legacy = isLegacyCallRow(row);
  const missingReasons = buildMissingReasons(row, legacy);
  const argsExecParsed = row.args_exec != null ? mapEncodedArgsExec(row.args_exec) : null;
  if (row.args_exec != null && argsExecParsed === null) missingReasons.argsExec = "write_failed";
  const attempts = mapStepAttempts(row.attempts);
  let upstreamStatus: TraceStepDTO["upstreamStatus"];
  if (attempts && attempts.length > 0) upstreamStatus = "recorded";
  else if (legacy) upstreamStatus = "legacy";
  else if (lite.effectiveOutcome === "denied" || lite.effectiveOutcome === "budget_stop") upstreamStatus = "not_called";
  else upstreamStatus = "not_observed";

  const hasSqlFields = row.sql_text != null
    || row.sql_missing_reason != null
    || row.sql_sent != null
    || row.sql_exec != null;
  const sql: TraceStepSql | null = hasSqlFields
    ? {
        text: typeof row.sql_text === "string" ? row.sql_text : null,
        missingReason: typeof row.sql_missing_reason === "string" ? row.sql_missing_reason : null,
        sent: isOneOf(row.sql_sent, TRACE_SQL_SENT_VALUES) ? row.sql_sent : null,
        execution: isOneOf(row.sql_exec, TRACE_SQL_EXEC_VALUES) ? row.sql_exec : null
      }
    : null;

  const timeoutDiagnostics = hydrateTimeoutDiagnostics({
    rawJson: row.timeout_diagnostics_json ?? null,
    auditRowId: Number(row.id),
    traceId: row.trace_id ?? null,
    outcome: row.outcome,
    errorDetail: row.error_detail ?? null,
    tool: row.tool,
    durationMs: Number(row.duration_ms ?? 0),
    ts: row.ts
  });

  return {
    schema_version: 1,
    accessLogId: lite.id,
    ts: lite.ts,
    tool: lite.tool,
    outcome: lite.outcomeRaw,
    accessClass: lite.accessClass,
    questionState: lite.questionState,
    argsExec: argsExecParsed,
    ...(missingReasons.argsExec ? { argsExecMissingReason: missingReasons.argsExec } : {}),
    upstreamStatus,
    attempts: upstreamStatus === "not_called" ? [] : attempts,
    sql,
    outputSummary: mapOutputSummary(row),
    timeout_diagnostics: timeoutDiagnostics as never,
    deliveryOutcome: lite.deliveryOutcome,
    missingReasons,
    observedAt: asOfIso
  };
}

// ─── Legacy call entry mapper ───────────────────────────────────────────────

function redactValue(value: unknown): unknown {
  return redactAuditSummary("audit_read", value);
}

function redactJsonStringSafe(value: string | null): string | null {
  if (!value) return null;
  try {
    return JSON.stringify(redactValue(JSON.parse(value)));
  } catch {
    return value;
  }
}

function redactTextSafe(value: string): string {
  const result = redactAuditSummary("audit_read", value);
  return typeof result === "string" ? result : value;
}

function parseJsonList(raw: unknown): string[] | undefined {
  if (typeof raw !== "string" || raw.length === 0) return undefined;
  const parsed = safeParseJson(raw);
  return Array.isArray(parsed) ? parsed.map(String) : undefined;
}

export function mapLegacyCallEntry(database: Database.Database, row: AnyRow): AnyRow {
  const liteArgsSummary = safeParseJson(row.args_summary);
  return {
    id: row.id,
    eventType: "call" as const,
    ts: row.ts,
    userId: row.user_id,
    tokenLabel: row.token_label ?? undefined,
    tokenHashPrefix: row.token_hash_prefix ?? undefined,
    lucySessionId: row.lucy_session_id ?? undefined,
    lucyTurnId: row.lucy_turn_id ?? undefined,
    inferredTurnId: row.__inferred_turn_id ?? row.inferred_turn_id ?? undefined,
    inquiryNo: row.inquiry_no ?? undefined,
    accessGrade: accessGrade(row.tool),
    turnAttributionMode: row.turn_attribution_mode ?? undefined,
    turnAttributionConfidence: row.turn_attribution_confidence ?? undefined,
    turnAttributionReason: row.turn_attribution_reason ?? undefined,
    lucyPlatform: row.lucy_platform ?? undefined,
    client: row.client ?? undefined,
    clientVersion: row.client_version ?? undefined,
    reportedClient: row.reported_client ?? undefined,
    reportedClientVersion: row.reported_client_version ?? undefined,
    clientIp: row.client_ip ?? undefined,
    userAgent: row.user_agent ?? undefined,
    deviceName: row.device_name ?? undefined,
    tool: row.tool,
    tables: row.tables ? safeParseJson(row.tables) ?? undefined : undefined,
    argsSummary: liteArgsSummary && typeof liteArgsSummary === "object"
      ? (redactValue(liteArgsSummary) as Record<string, unknown>)
      : undefined,
    queryHash: row.query_hash ?? undefined,
    queryLength: row.query_length ?? undefined,
    queryOperation: row.query_operation ?? undefined,
    queryPreview: row.query_preview ?? undefined,
    queryArtifactRef: row.query_artifact_ref ?? undefined,
    generatedSql: row.generated_sql ?? undefined,
    outcome: row.outcome as "ok" | "error" | "denied",
    errorDetail: row.error_detail ? redactJsonStringSafe(row.error_detail) ?? undefined : undefined,
    durationMs: row.duration_ms,
    responseBytes: row.response_bytes ?? undefined,
    responseRowCount: row.response_row_count ?? undefined,
    responseColumnCount: row.response_column_count ?? undefined,
    responseTruncated: row.response_truncated == null ? undefined : Number(row.response_truncated) === 1,
    requestId: row.request_id,
    traceId: row.trace_id ?? undefined,
    roleIds: parseJsonList(row.role_ids),
    permissionSnapshotHash: row.permission_snapshot_hash ?? undefined,
    effectiveTablesCount: row.effective_tables_count ?? undefined,
    decisionReason: row.decision_reason ?? undefined,
    policyVersion: row.policy_version ?? undefined,
    capabilityDigest: row.capability_digest ?? undefined,
    skillUri: row.skill_uri ?? undefined,
    skillVersion: row.skill_version ?? undefined,
    skillFileVersion: row.skill_file_version ?? undefined,
    skillAction: row.skill_action ?? undefined,
    skillRolesAllowed: parseJsonList(row.skill_roles_allowed),
    matchedRoleId: row.matched_role_id ?? undefined,
    usageSlowCall: row.is_slow_call === 1,
    primaryStatus: readPrimaryStatus(row as { primary_status?: string | null; outcome?: string | null }),
    executionStatus: readExecutionStatus(row as { execution_status?: string | null }),
    authorizationStatus: readAuthorizationStatus(row as { authorization_status?: string | null }),
    associationStatus: readAssociationStatus(row as {
      effective_association_status?: string | null;
      association_status?: string | null;
    }),
    deliveryStatus: readDeliveryStatus(row as { delivery_status?: string | null }),
    nullReason: readNullReason(row as { null_reason?: string | null }),
    usabilityStatus: row.usability_status ?? "unknown",
    clientEventId: row.client_event_id ?? undefined,
    ingressEventId: row.ingress_event_id ?? undefined,
    credentialPrincipalId: row.credential_principal_id ?? undefined,
    timeout_diagnostics: hydrateTimeoutDiagnostics({
      rawJson: row.timeout_diagnostics_json ?? null,
      auditRowId: Number(row.id),
      traceId: row.trace_id ?? null,
      outcome: row.outcome,
      errorDetail: row.error_detail ?? null,
      tool: row.tool,
      durationMs: Number(row.duration_ms ?? 0),
      ts: row.ts
    }),
    // REQ-0378 F04 — additive MCP evidence; legacy rows (and DBs lacking the
    // columns) read cleanly as null.
    mcpRequestedName: row.mcp_requested_name ?? null,
    mcpCapabilityId: row.mcp_capability_id ?? null,
    mcpMappingVersion: row.mcp_mapping_version ?? null,
    mcpExecutionName: row.mcp_execution_name ?? null,
    // REQ-0378 F05 — server-side display projection (recorded `tool` stays verbatim).
    toolDisplay: projectAuditToolDisplay({
      tool: row.tool,
      mcp_requested_name: row.mcp_requested_name ?? null,
      mcp_capability_id: row.mcp_capability_id ?? null,
      mcp_mapping_version: row.mcp_mapping_version ?? null,
      mcp_execution_name: row.mcp_execution_name ?? null,
      endpoint_id: row.endpoint_id ?? null,
      channel: row.channel ?? null
    })
  };
}

export function attachInquiryAttribution(database: Database.Database, rows: AnyRow[]): AnyRow[] {
  const result: AnyRow[] = [];
  const missing = rows.filter((row) => !row.lucy_turn_id).map((row) => Number(row.id));
  const inferredMap = new Map<number, string>();
  if (missing.length > 0 && tableExists(database, "inferred_turn_access_logs")) {
    const chunk = 400;
    for (let offset = 0; offset < missing.length; offset += chunk) {
      const ids = missing.slice(offset, offset + chunk);
      const links = database
        .prepare(
          `SELECT access_log_id, inferred_turn_id FROM inferred_turn_access_logs
            WHERE access_log_id IN (SELECT value FROM json_each(?))`
        )
        .all(JSON.stringify(ids)) as AnyRow[];
      for (const link of links) {
        if (!inferredMap.has(Number(link.access_log_id))) inferredMap.set(Number(link.access_log_id), String(link.inferred_turn_id));
      }
    }
  }
  const serials = new Map<string, number>();
  if (tableExists(database, "inquiry_correlation_serial")) {
    const keys = new Set<string>();
    for (const row of rows) {
      const key = row.lucy_turn_id || inferredMap.get(Number(row.id));
      if (key) keys.add(String(key));
    }
    const keyList = [...keys];
    const chunk = 400;
    for (let offset = 0; offset < keyList.length; offset += chunk) {
      const ids = keyList.slice(offset, offset + chunk);
      const found = database
        .prepare(
          `SELECT correlation_key, inquiry_no FROM inquiry_correlation_serial
            WHERE correlation_key IN (SELECT value FROM json_each(?))`
        )
        .all(JSON.stringify(ids)) as AnyRow[];
      for (const row of found) serials.set(String(row.correlation_key), Number(row.inquiry_no));
    }
  }
  for (const row of rows) {
    const inferredTurnId = row.lucy_turn_id ? undefined : inferredMap.get(Number(row.id));
    const key = row.lucy_turn_id || inferredTurnId || "";
    row.__inferred_turn_id = inferredTurnId;
    row.inquiry_no = key ? serials.get(String(key)) ?? null : null;
    result.push(row);
  }
  return result;
}

// ─── P95 helper ─────────────────────────────────────────────────────────────

const P95_CACHE_TTL_MS = 30_000;
const p95Cache = new Map<string, { value: number; expiresAt: number }>();

export function p95LatencyMs(database: Database.Database, hours: number, asOfMs: number): number {
  const dbPath = (database as unknown as { name?: string }).name ?? "";
  const cacheable = Boolean(dbPath) && dbPath !== ":memory:";
  const cacheKey = `${dbPath}|${hours}`;
  if (cacheable) {
    const cached = p95Cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.value;
  }
  let value = 0;
  try {
    const indexHint = tsDurationIndexHint(database);
    const since = new Date(asOfMs - hours * 3_600_000).toISOString();
    const countRow = database
      .prepare(`SELECT COUNT(*) AS count FROM access_log ${indexHint} WHERE ts >= ?`)
      .get(since) as { count: number };
    const count = countRow?.count ?? 0;
    if (count > 0) {
      const offset = Math.min(count - 1, Math.ceil(count * 0.95) - 1);
      const row = database
        .prepare(`SELECT duration_ms FROM access_log ${indexHint} WHERE ts >= ? ORDER BY duration_ms ASC LIMIT 1 OFFSET ?`)
        .get(since, offset) as { duration_ms: number } | undefined;
      value = row?.duration_ms ?? 0;
    }
  } catch {
    value = 0;
  }
  if (cacheable) {
    if (p95Cache.size >= 128) {
      const oldest = p95Cache.keys().next().value;
      if (oldest !== undefined) p95Cache.delete(oldest);
    }
    p95Cache.set(cacheKey, { value, expiresAt: Date.now() + P95_CACHE_TTL_MS });
  }
  return value;
}

// ─── Immutable snapshot aggregate cache (REQ-0314 readToken paging) ─────────
//
// Fresh page-0 requests always recompute from SQLite and store the snapshot
// keyed by db + frozen watermark + filter/query fingerprint. Continuation pages
// (readToken, `!fresh`) read the cached snapshot first so they skip the
// full-window aggregate scan entirely. File DBs only (workers run the core).
const AGGREGATE_CACHE_TTL_MS = 120_000;
const AGGREGATE_CACHE_MAX_ENTRIES = 64;

type CallsFastPathAggregate = { total: number; summary: AnyRow };
type TurnsFastPathAggregate = {
  total: number;
  kindCounts: { real: number; unreportedQuery: number; sessionVisit: number };
  reportedCount: number;
  inferredCount: number;
  hiddenCounts: TraceReadHiddenCounts;
};

const aggregateCache = new Map<string, { value: unknown; expiresAt: number }>();

function aggregateCacheDbPath(database: Database.Database): string | null {
  const dbPath = (database as unknown as { name?: string }).name ?? "";
  if (!dbPath || dbPath === ":memory:") return null;
  if ((database as unknown as { memory?: boolean }).memory) return null;
  return dbPath;
}

function aggregateCacheKey(
  dbPath: string,
  kind: "calls" | "turns" | "turns-call-counts",
  watermark: TraceReadWatermark,
  fingerprint: string
): string {
  const digest = createHash("sha256").update(fingerprint).digest("hex");
  return [
    dbPath,
    kind,
    watermark.issuedAt,
    watermark.maxCallId,
    watermark.maxInquiryNo,
    watermark.membershipGeneration,
    digest
  ].join("|");
}

function readCachedAggregate<T>(key: string | null): T | undefined {
  if (!key) return undefined;
  const entry = aggregateCache.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    aggregateCache.delete(key);
    return undefined;
  }
  return entry.value as T;
}

function writeCachedAggregate(key: string | null, value: unknown): void {
  if (!key) return;
  if (aggregateCache.size >= AGGREGATE_CACHE_MAX_ENTRIES && !aggregateCache.has(key)) {
    const oldest = aggregateCache.keys().next().value;
    if (oldest !== undefined) aggregateCache.delete(oldest);
  }
  aggregateCache.set(key, { value, expiresAt: Date.now() + AGGREGATE_CACHE_TTL_MS });
}

export function projectionStatusSafe(database: Database.Database, reader: ReadonlySecurityReader | null): ProjectionStatus {
  if (!reader) {
    return { complete: false, cursor: 0, latestSeq: 0, lag: 0, delayMs: 0, reason: "security_store_unavailable" };
  }
  try {
    return reader.projectionStatus(database);
  } catch {
    return { complete: false, cursor: 0, latestSeq: 0, lag: 0, delayMs: 0, reason: "security_store_unavailable" };
  }
}

// ─── Scope construction (fresh vs token) ────────────────────────────────────

export function emptyCallsSummary(): AnyRow {
  return {
    protocolCalls: 0,
    businessCalls: 0,
    deniedCalls: 0,
    dataBearingCalls: 0,
    primaryStatus: {
      succeeded: 0,
      failed: 0,
      denied: 0,
      budget_stopped: 0,
      cancelled: 0,
      timeout: 0,
      indeterminate: 0,
      unknown: 0
    },
    primaryStatusClosed: true,
    legacyOutcome: {}
  };
}

export function summarizeCalls(lites: CallLite[], totalOverride?: number): AnyRow {
  const summary = emptyCallsSummary();
  const ps = countPrimaryStatuses(
    lites.map((lite) => ({
      primary_status: lite.primaryStatus,
      outcome: typeof lite.row.outcome === "string" ? lite.row.outcome : null
    }))
  );
  summary.primaryStatus = ps.counts;
  summary.primaryStatusClosed = ps.closed;
  summary.legacyOutcome = ps.legacyOutcomeCounts;
  for (const lite of lites) {
    const isProtocol = isMcpProtocolMethod(lite.tool);
    if (isProtocol) summary.protocolCalls += 1;
    else summary.businessCalls += 1;
    if (lite.outcomeRaw === "denied") summary.deniedCalls += 1;
    if (!isProtocol && lite.row.tables != null) summary.dataBearingCalls += 1;
  }
  if (totalOverride !== undefined) summary.total = totalOverride;
  return summary;
}

export function loadAuthFailures(
  database: Database.Database,
  filters: CanonicalFilters,
  watermark: TraceReadWatermark
): AnyRow[] {
  if (!tableExists(database, "auth_failure_log")) return [];
  const { conditions, params } = buildAuthFailureWhere(filters, watermark);
  const rows = database
    .prepare(
      `SELECT id, ts, reason, client_ip, user_agent, token_hash_prefix, user_id, token_label, request_id
         FROM auth_failure_log WHERE ${conditions.join(" AND ")} ORDER BY ts DESC, id DESC`
    )
    .all(params) as AnyRow[];
  return mapAuthFailureRows(rows);
}

export function buildCallSummaryTrace(lite: CallLite, asOfIso: string): TraceCallSummaryBlock {
  const missingReasons: Record<string, TraceStepMissingReason> = {};
  if (lite.sqlSentRaw === null) missingReasons.sqlSent = isLegacyCallRow(lite.row) ? "legacy" : "not_observed";
  if (lite.sqlExecRaw === null) missingReasons.sqlExec = isLegacyCallRow(lite.row) ? "legacy" : "not_observed";
  return {
    schema_version: 1,
    accessClass: lite.accessClass,
    questionState: lite.questionState,
    sqlSent: lite.sqlSentRaw,
    sqlExec: lite.sqlExecRaw,
    deliveryOutcome: lite.deliveryOutcome,
    observedAt: asOfIso,
    missingReasons
  };
}

// ─── Turn detail handler ────────────────────────────────────────────────────

export function mapDetailCallLog(
  row: AnyRow,
  lite: CallLite,
  p95Ms: number,
  connectionId: string | undefined,
  asOfIso: string
): AnyRow {
  let argsSummary: Record<string, unknown> | undefined;
  if (row.args_summary) {
    try {
      argsSummary = redactValue(JSON.parse(row.args_summary)) as Record<string, unknown>;
    } catch {
      argsSummary = undefined;
    }
  }
  const durationMs = Number(row.duration_ms ?? 0);
  return {
    id: row.id,
    ts: row.ts,
    tool: row.tool,
    outcome: row.outcome,
    decisionReason: row.decision_reason ?? undefined,
    durationMs,
    isSlowCall: p95Ms > 0 && durationMs > p95Ms,
    traceId: row.trace_id ?? undefined,
    tables: row.tables ? safeParseJson(row.tables) ?? undefined : undefined,
    connectionId,
    accessGrade: accessGrade(row.tool),
    argsSummary,
    errorDetail: row.error_detail ? redactJsonStringSafe(row.error_detail) ?? undefined : undefined,
    generatedSql: row.generated_sql ?? undefined,
    responseRowCount: row.response_row_count ?? undefined,
    responseColumnCount: row.response_column_count ?? undefined,
    responseBytes: row.response_bytes ?? undefined,
    timeout_diagnostics: hydrateTimeoutDiagnostics({
      rawJson: row.timeout_diagnostics_json ?? null,
      auditRowId: Number(row.id),
      traceId: row.trace_id ?? null,
      outcome: row.outcome,
      errorDetail: row.error_detail ?? null,
      tool: row.tool,
      durationMs,
      ts: row.ts
    }),
    trace: buildCallSummaryTrace(lite, asOfIso)
  };
}

export function mergeSourcesWithForbidden(
  existing: Array<{ connectionId?: string; schema?: string; sourceName?: string; physicalTable: string }>,
  forbiddenTables: string[]
): Array<{ connectionId?: string; schema?: string; sourceName?: string; physicalTable: string }> {
  if (forbiddenTables.length === 0) return existing;
  const keyOf = (source: { connectionId?: string; schema?: string; sourceName?: string; physicalTable: string }) =>
    `${source.connectionId ?? "unknown"}.${source.schema ?? "unknown"}.${source.sourceName ?? source.physicalTable}`;
  const seen = new Set(existing.map(keyOf));
  const merged = [...existing];
  for (const physicalTable of forbiddenTables) {
    const entry = { physicalTable };
    if (seen.has(keyOf(entry))) continue;
    seen.add(keyOf(entry));
    merged.push(entry);
  }
  return merged;
}

export function lookupInquiryNoReadOnly(database: Database.Database, correlationKey: string): number | null {
  try {
    if (!tableExists(database, "inquiry_correlation_serial")) return null;
    const row = database
      .prepare("SELECT inquiry_no FROM inquiry_correlation_serial WHERE correlation_key = ?")
      .get(correlationKey) as { inquiry_no: number } | undefined;
    return row?.inquiry_no ?? null;
  } catch {
    return null;
  }
}

export type TraceCoreOutcome =
  | { kind: "ok"; data: unknown }
  | { kind: "window_too_large"; result: { status: number; body: unknown } }
  | { kind: "view_invalidated" }
  | { kind: "record_not_found" }
  | { kind: "monitor_snapshot_expired" }
  | { kind: "read_unavailable" };

export type TraceFreshWatermarkSeed = {
  maxLedgerSeq: number;
  bootId: string;
  liveReadSeq: number;
  asOfIso: string;
  issuedAt: string;
  expiresAt: string;
};

export function buildWatermarkFromFresh(args: {
  maxCallId: number;
  maxInquiryNo: number;
  maxAuthFailureId: number;
  sopCursor: number;
  membershipGeneration: number;
  maxLedgerSeq: number;
  bootId: string;
  liveReadSeq: number;
  asOfIso: string;
  issuedAt: string;
  expiresAt: string;
}): TraceReadWatermark {
  return {
    maxCallId: args.maxCallId,
    maxInquiryNo: args.maxInquiryNo,
    maxAuthFailureId: args.maxAuthFailureId,
    maxLedgerSeq: args.maxLedgerSeq,
    sopCursor: args.sopCursor,
    asOfNow: args.asOfIso,
    liveReadSeq: args.liveReadSeq,
    membershipGeneration: args.membershipGeneration,
    bootId: args.bootId,
    issuedAt: args.issuedAt,
    expiresAt: args.expiresAt
  };
}

function mapCoreError(error: unknown): TraceCoreOutcome {
  if (error instanceof TraceWindowTooLargeError) {
    return { kind: "window_too_large", result: error.result };
  }
  if ((error as { __traceConflict?: boolean })?.__traceConflict) {
    return { kind: "view_invalidated" };
  }
  if ((error as { __traceNotFound?: boolean })?.__traceNotFound) {
    return { kind: "record_not_found" };
  }
  if (isMonitorSnapshotExpiredError(error)) {
    return { kind: "monitor_snapshot_expired" };
  }
  if (error instanceof TraceUnavailableError) {
    return { kind: "read_unavailable" };
  }
  throw error;
}

function resolveCoreWatermark(
  database: Database.Database,
  input: {
    fresh: boolean;
    watermark: TraceReadWatermark;
    freshSeed?: TraceFreshWatermarkSeed;
    monitorSnapshot?: MonitorSnapshotSelection;
  }
): TraceReadWatermark {
  if (input.fresh) {
    const seed = input.freshSeed;
    if (!seed) throw new Error("fresh trace read requires a watermark seed");
    const currentGeneration = readMembershipGeneration(database);
    if (input.monitorSnapshot) {
      if (currentGeneration !== input.monitorSnapshot.membershipGeneration) {
        throw Object.assign(new Error("generation_changed"), { __traceConflict: true });
      }
      return buildWatermarkFromFresh({
        maxCallId: input.monitorSnapshot.maxAccessLogId,
        maxInquiryNo: readMaxInquiryNo(database),
        maxAuthFailureId: readMaxId(database, "auth_failure_log"),
        sopCursor: readSopCursor(database),
        membershipGeneration: currentGeneration,
        maxLedgerSeq: seed.maxLedgerSeq,
        bootId: seed.bootId,
        liveReadSeq: seed.liveReadSeq,
        asOfIso: seed.asOfIso,
        issuedAt: seed.issuedAt,
        expiresAt: seed.expiresAt
      });
    }
    return buildWatermarkFromFresh({
      maxCallId: readMaxId(database, "access_log"),
      maxInquiryNo: readMaxInquiryNo(database),
      maxAuthFailureId: readMaxId(database, "auth_failure_log"),
      sopCursor: readSopCursor(database),
      membershipGeneration: currentGeneration,
      maxLedgerSeq: seed.maxLedgerSeq,
      bootId: seed.bootId,
      liveReadSeq: seed.liveReadSeq,
      asOfIso: seed.asOfIso,
      issuedAt: seed.issuedAt,
      expiresAt: seed.expiresAt
    });
  }
  const currentGeneration = readMembershipGeneration(database);
  if (currentGeneration !== input.watermark.membershipGeneration) {
    throw Object.assign(new Error("generation_changed"), { __traceConflict: true });
  }
  if (input.monitorSnapshot && input.watermark.maxCallId !== input.monitorSnapshot.maxAccessLogId) {
    throw new MonitorSnapshotExpiredError("monitor snapshot watermark mismatch");
  }
  return input.watermark;
}

// ─── SQL-pushed Turns query helpers (REQ-0314 §3.2) ─────────────────────────

type TurnKey = { id: string; source: "reported" | "inferred" };

function loadTurnRowsForKeys(
  database: Database.Database,
  keys: TurnKey[]
): { reported: Map<string, AnyRow>; inferred: Map<string, AnyRow> } {
  const reported = new Map<string, AnyRow>();
  const inferred = new Map<string, AnyRow>();
  const reportedIds = [...new Set(keys.filter((key) => key.source === "reported").map((key) => key.id))];
  const inferredIds = [...new Set(keys.filter((key) => key.source === "inferred").map((key) => key.id))];
  const chunk = 400;
  if (reportedIds.length > 0 && tableExists(database, "conversation_turns")) {
    const baseCol = columnExists(database, "conversation_turns", "inquiry_base_access_class")
      ? "inquiry_base_access_class"
      : "NULL AS inquiry_base_access_class";
    const assocCol = columnExists(database, "conversation_turns", "association_status")
      ? "association_status"
      : "NULL AS association_status";
    for (let offset = 0; offset < reportedIds.length; offset += chunk) {
      const ids = reportedIds.slice(offset, offset + chunk);
      const rows = database
        .prepare(
          `SELECT turn_id, user_id, client, session_id, created_at, question_summary, question_preview,
                  question_source, inquiry_no, capture_path, question_text, question_text_suppressed,
                  question_truncated, question_original_length, prev_inquiry_id, prev_inquiry_no,
                  relation, follow_up_of, ${assocCol}, ${baseCol}
             FROM conversation_turns WHERE turn_id IN (SELECT value FROM json_each(?))`
        )
        .all(JSON.stringify(ids)) as AnyRow[];
      for (const row of rows) reported.set(String(row.turn_id), row);
    }
  }
  if (inferredIds.length > 0 && tableExists(database, "inferred_turns")) {
    const baseCol = columnExists(database, "inferred_turns", "inquiry_base_access_class")
      ? "inquiry_base_access_class"
      : "NULL AS inquiry_base_access_class";
    for (let offset = 0; offset < inferredIds.length; offset += chunk) {
      const ids = inferredIds.slice(offset, offset + chunk);
      const rows = database
        .prepare(
          `SELECT inferred_turn_id, user_id, client, session_id, started_at, ended_at, business_call_count,
                  tool_summary, source_summary, question_summary, confidence, inquiry_no,
                  created_at, updated_at, ${baseCol}
             FROM inferred_turns WHERE inferred_turn_id IN (SELECT value FROM json_each(?))`
        )
        .all(JSON.stringify(ids)) as AnyRow[];
      for (const row of rows) inferred.set(String(row.inferred_turn_id), row);
    }
  }
  return { reported, inferred };
}

function deliveryEvaluatorForLinkedCalls(
  database: Database.Database,
  scope: EnrichScope,
  links: { reported: Map<string, AnyRow[]>; inferred: Map<string, AnyRow[]> },
  watermark: TraceReadWatermark
): DeliveryEvaluator {
  const operationIds: string[] = [];
  for (const map of [links.reported, links.inferred]) {
    for (const rows of map.values()) {
      for (const row of rows) {
        if (typeof row.operation_id === "string" && row.operation_id) operationIds.push(row.operation_id);
      }
    }
  }
  return preparedDeliveryEvaluator({
    database,
    reader: scope.reader,
    operationIds,
    watermark,
    asOfMs: Date.parse(scope.asOfIso),
    liveOperationIds: scope.liveOperationIds
  });
}

/** Hydrate only the requested turn keys (<= limit / batch) + linked calls. */
function buildTurnPage(
  database: Database.Database,
  keys: TurnKey[],
  watermark: TraceReadWatermark,
  scope: EnrichScope
): { turns: WindowTurn[]; tablesMap: Map<string, Set<string>> } {
  if (keys.length === 0) return { turns: [], tablesMap: new Map() };
  const rows = loadTurnRowsForKeys(database, keys);
  const pending: PendingTurn[] = [];
  for (const key of keys) {
    const row = key.source === "reported" ? rows.reported.get(key.id) : rows.inferred.get(key.id);
    if (!row) continue;
    pending.push({ row, source: key.source });
  }
  const reportedIds = pending.filter((item) => item.source === "reported").map((item) => String(item.row.turn_id));
  const inferredIds = pending.filter((item) => item.source === "inferred").map((item) => String(item.row.inferred_turn_id));
  const links = loadLinkedCallsForTurns(database, watermark.maxCallId, reportedIds, inferredIds);
  const evaluator = deliveryEvaluatorForLinkedCalls(database, scope, links, watermark);
  return buildWindowTurns(database, pending, links, evaluator);
}

function reportedTurnQuestionStateSql(database: Database.Database): string {
  const captureColumns = [
    "capture_path",
    "question_text",
    "question_text_suppressed",
    "question_original_length",
    "question_truncated"
  ];
  const captureParts = captureColumns
    .filter((column) => columnExists(database, "conversation_turns", column))
    .map((column) => `ct.${column} IS NOT NULL`);
  const hasCapture = captureParts.length > 0 ? `(${captureParts.join(" OR ")})` : "0";
  const suppressed = columnExists(database, "conversation_turns", "question_text_suppressed")
    ? "CAST(ct.question_text_suppressed AS REAL) = 1"
    : "0";
  const hasText = columnExists(database, "conversation_turns", "question_text")
    ? "ct.question_text IS NOT NULL"
    : "0";
  return `CASE WHEN NOT (${hasCapture}) THEN 'legacy' WHEN ${suppressed} THEN 'suppressed' WHEN ${hasText} THEN 'reported' ELSE 'unreported' END`;
}

function turnSearchHaySql(alias: string): string {
  return `lower(
    (CASE WHEN typeof(${alias}.question_summary) = 'text' AND ${alias}.question_summary != '' THEN ${alias}.question_summary || ' ' ELSE '' END)
    || (CASE WHEN typeof(${alias}.question_preview) = 'text' AND ${alias}.question_preview != '' THEN ${alias}.question_preview || ' ' ELSE '' END)
    || COALESCE(${alias}.user_id, '')
  )`;
}

function turnForbiddenTableSql(alias: string): string {
  const start = "table_forbidden:".length + 1;
  const rest = `substr(${alias}.decision_reason, ${start})`;
  return `trim(CASE WHEN instr(${rest}, ';') > 0 THEN substr(${rest}, 1, instr(${rest}, ';') - 1) ELSE ${rest} END)`;
}

function turnTableSearchSql(alias: string, params: Record<string, unknown>): string {
  const callMatches = (callAlias: string): string => [
    `EXISTS (SELECT 1 FROM access_log_sources ast WHERE ast.access_log_id = ${callAlias}.id AND instr(lower(ast.physical_table), @tableNeedle) > 0)`,
    `(${callAlias}.decision_reason IS NOT NULL AND substr(${callAlias}.decision_reason, 1, ${"table_forbidden:".length}) = 'table_forbidden:' AND instr(lower(${turnForbiddenTableSql(callAlias)}), @tableNeedle) > 0)`
  ].join(" OR ");
  const reportedExists = `EXISTS (SELECT 1 FROM access_log al WHERE al.lucy_turn_id = ${alias}.id AND al.id <= @maxCallId AND (${callMatches("al")}))`;
  const inferredExists = `EXISTS (SELECT 1 FROM inferred_turn_access_logs ital JOIN access_log al ON al.id = ital.access_log_id WHERE ital.inferred_turn_id = ${alias}.id AND al.id <= @maxCallId AND (${callMatches("al")}))`;
  const storedSummaryExists = `(${alias}.source = 'inferred' AND typeof(${alias}.source_summary) = 'text' AND json_valid(${alias}.source_summary) AND substr(ltrim(${alias}.source_summary), 1, 1) = '[' AND EXISTS (
    SELECT 1 FROM json_each(${alias}.source_summary) j
     WHERE j.type = 'object'
       AND typeof(json_extract(j.value, '$.physicalTable')) = 'text'
       AND instr(lower(json_extract(j.value, '$.physicalTable')), @tableNeedle) > 0
  ))`;
  void params;
  return `(
    (${alias}.source = 'reported' AND ${reportedExists})
    OR (${alias}.source = 'inferred' AND (${inferredExists} OR ${storedSummaryExists}))
  )`;
}

function turnsLinkedCallFilterSql(
  database: Database.Database,
  alias: string,
  callSet: CallFilterSet,
  params: Record<string, unknown>
): string | null {
  if (!hasAnyCallFilter(callSet)) return null;
  const callConditions = buildCallFilterConditions("al", callSet, params, "tc", database);
  const whereCall = ["al.id <= @maxCallId", ...callConditions].join(" AND ");
  const reported = `${alias}.source = 'reported' AND EXISTS (SELECT 1 FROM access_log al WHERE al.lucy_turn_id = ${alias}.id AND ${whereCall})`;
  const inferred = `${alias}.source = 'inferred' AND EXISTS (
    SELECT 1 FROM inferred_turn_access_logs ital
      JOIN access_log al ON al.id = ital.access_log_id
     WHERE ital.inferred_turn_id = ${alias}.id AND ${whereCall}
  )`;
  return `((${reported}) OR (${inferred}))`;
}

type TurnsUnionResult = { sql: string; params: Record<string, unknown> };

function buildTurnsUnionSql(
  database: Database.Database,
  filters: CanonicalFilters,
  watermark: TraceReadWatermark,
  omit?: string,
  options?: { skipAccessClass?: boolean }
): TurnsUnionResult {
  const params: Record<string, unknown> = {
    maxCallId: watermark.maxCallId,
    maxInquiryNo: watermark.maxInquiryNo
  };
  const since = filters.since;
  const until = filters.until;
  const user = typeof filters.user === "string" && filters.user ? filters.user : null;
  if (since) params.since = since;
  if (until) params.until = until;
  if (user) params.user = user;
  const sourceFilter = filters.source === "inferred" || filters.source === "reported" ? filters.source : "all";

  const branchConds = (alias: string, timeCol: string): string[] => {
    const conds = [`(${alias}.inquiry_no IS NULL OR ${alias}.inquiry_no <= @maxInquiryNo)`];
    if (since) conds.push(`${alias}.${timeCol} >= @since`);
    if (until) conds.push(`${alias}.${timeCol} <= @until`);
    if (user) conds.push(`${alias}.user_id = @user`);
    return conds;
  };

  const branches: string[] = [];
  if (sourceFilter !== "inferred" && tableExists(database, "conversation_turns")) {
    const hasBase = columnExists(database, "conversation_turns", "inquiry_base_access_class");
    const baseIn = hasBase ? "ct.inquiry_base_access_class IN ('interactive', 'integration')" : "0";
    const baseVal = hasBase ? "ct.inquiry_base_access_class" : "NULL";
    const probeExists = tableExists(database, "access_log")
      ? `EXISTS (SELECT 1 FROM access_log al WHERE al.lucy_turn_id = ct.turn_id AND al.id <= @maxCallId AND al.call_access_class = 'probe')`
      : "0";
    const previewExpr = columnExists(database, "conversation_turns", "question_preview")
      ? "ct.question_preview"
      : "NULL";
    const accessClassExpr = options?.skipAccessClass
      ? "'unclassified' AS access_class"
      : `CASE WHEN ${probeExists} THEN 'probe' WHEN ${baseIn} THEN ${baseVal} ELSE 'unclassified' END AS access_class`;
    branches.push(`SELECT
      ct.turn_id AS id,
      'reported' AS source,
      ct.created_at AS started_at,
      ct.inquiry_no AS inquiry_no,
      ct.user_id AS user_id,
      ct.question_summary AS question_summary,
      ${previewExpr} AS question_preview,
      (${reportedTurnQuestionStateSql(database)}) AS question_state,
      ${accessClassExpr},
      'real' AS kind,
      NULL AS source_summary
    FROM conversation_turns ct WHERE ${branchConds("ct", "created_at").join(" AND ")}`);
  }
  if (sourceFilter !== "reported" && tableExists(database, "inferred_turns")) {
    const hasBase = columnExists(database, "inferred_turns", "inquiry_base_access_class");
    const baseIn = hasBase ? "it.inquiry_base_access_class IN ('interactive', 'integration')" : "0";
    const baseVal = hasBase ? "it.inquiry_base_access_class" : "NULL";
    const hasItal = tableExists(database, "inferred_turn_access_logs") && tableExists(database, "access_log");
    const probeExists = hasItal
      ? `EXISTS (SELECT 1 FROM inferred_turn_access_logs ital JOIN access_log al ON al.id = ital.access_log_id WHERE ital.inferred_turn_id = it.inferred_turn_id AND al.id <= @maxCallId AND al.call_access_class = 'probe')`
      : "0";
    const prefixLen = SESSION_VISIT_SUMMARY_PREFIX.length;
    const prefixLiteral = SESSION_VISIT_SUMMARY_PREFIX.replaceAll("'", "''");
    const kindExpr = `CASE WHEN substr(COALESCE(it.question_summary, ''), 1, ${prefixLen}) = '${prefixLiteral}' THEN 'session_visit' ELSE 'unreported_query' END`;
    const sourceSummaryExpr = columnExists(database, "inferred_turns", "source_summary")
      ? "it.source_summary"
      : "NULL";
    const accessClassExpr = options?.skipAccessClass
      ? "'unclassified' AS access_class"
      : `CASE WHEN ${probeExists} THEN 'probe' WHEN ${baseIn} THEN ${baseVal} ELSE 'unclassified' END AS access_class`;
    branches.push(`SELECT
      it.inferred_turn_id AS id,
      'inferred' AS source,
      it.started_at AS started_at,
      it.inquiry_no AS inquiry_no,
      it.user_id AS user_id,
      it.question_summary AS question_summary,
      NULL AS question_preview,
      'unreported' AS question_state,
      ${accessClassExpr},
      ${kindExpr} AS kind,
      ${sourceSummaryExpr} AS source_summary
    FROM inferred_turns it WHERE ${branchConds("it", "started_at").join(" AND ")}`);
  }

  const outer: string[] = [];
  const turnIdRaw = String(filters.turnId ?? filters.key ?? "").trim();
  if (turnIdRaw) {
    if (/^\d+$/.test(turnIdRaw)) {
      outer.push("q.inquiry_no = @turnInquiryNo");
      params.turnInquiryNo = Number(turnIdRaw);
    } else if (turnIdRaw.startsWith("lucy_") || turnIdRaw.startsWith("inf_")) {
      outer.push("q.id = @turnIdExact");
      params.turnIdExact = turnIdRaw;
    } else {
      outer.push("instr(lower(q.id), @turnIdNeedle) > 0");
      params.turnIdNeedle = turnIdRaw.toLowerCase();
    }
  }
  const qNeedle = String(filters.q ?? "").trim().toLowerCase();
  if (qNeedle) {
    outer.push(`instr(${turnSearchHaySql("q")}, @qNeedle) > 0`);
    params.qNeedle = qNeedle;
  }
  const tableNeedle = String(filters.tableSearch ?? "").trim().toLowerCase();
  if (tableNeedle) {
    params.tableNeedle = tableNeedle;
    outer.push(turnTableSearchSql("q", params));
  }
  const kindFilter = parseInquiryKindFilter(typeof filters.inquiryKind === "string" ? filters.inquiryKind : undefined);
  if (kindFilter === "management") {
    outer.push("q.kind != 'session_visit'");
  } else if (kindFilter !== "all") {
    outer.push("q.kind = @turnKind");
    params.turnKind = kindFilter;
  }

  const callSet = turnCallFilterSet(filters);
  delete callSet.deliveryState;
  if (omit) omitCallFilter(callSet, omit);
  const callExists = turnsLinkedCallFilterSql(database, "q", callSet, params);
  if (callExists) outer.push(callExists);

  if (omit !== "accessClass" && filters.accessClass !== "all") {
    const accessClass = filters.accessClass;
    if (typeof accessClass === "string") {
      outer.push("q.access_class = @accessClass");
      params.accessClass = accessClass;
    } else {
      outer.push("0");
    }
  }
  if (omit !== "questionState" && typeof filters.questionState === "string" && filters.questionState) {
    outer.push("q.question_state = @questionState");
    params.questionState = filters.questionState;
  }

  const unionSql = branches.length > 0
    ? branches.join(" UNION ALL ")
    : `SELECT NULL AS id, NULL AS source, NULL AS started_at, NULL AS inquiry_no, NULL AS user_id,
              NULL AS question_summary, NULL AS question_preview, NULL AS question_state,
              NULL AS access_class, NULL AS kind, NULL AS source_summary WHERE 0`;
  const outerWhere = outer.length > 0 ? ` WHERE ${outer.join(" AND ")}` : "";
  return { sql: `SELECT * FROM (${unionSql}) AS q${outerWhere}`, params };
}

function facetValueSql(facet: string, alias: string): string | null {
  switch (facet) {
    case "accessClass":
      return effectiveCallAccessClassSql(alias);
    case "outcome":
      return effectiveOutcomeSql(alias);
    case "truncated":
      return effectiveTruncatedSql(alias);
    case "sqlSent":
      return effectiveSqlSentSql(alias);
    case "sqlExec":
      return effectiveSqlExecSql(alias);
    case "tool":
      return `COALESCE(${alias}.tool, '')`;
    default:
      return null;
  }
}

function facetResultFromDomainCounts(facet: string, counts: Map<string, number>): FacetComputeResult {
  const domain = facetDomain(facet);
  if (!domain) return { status: "unavailable", reason: "read_failed" };
  return {
    status: "ready",
    values: domain.map((value) => ({ value, count: counts.get(value) ?? 0 }))
  };
}

function facetResultFromToolCounts(counts: Map<string, number>): FacetComputeResult {
  const values = [...counts.keys()];
  if (!checkToolCardinality(values)) return { status: "unavailable", reason: "cardinality_limit" };
  return {
    status: "ready",
    values: values
      .map((value) => ({ value, count: counts.get(value) ?? 0 }))
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
  };
}

function domainCountsFromRows(
  facet: string,
  rows: Array<{ value?: string | null; cnt?: number | null }>
): Map<string, number> {
  const domain = facetDomain(facet);
  const counts = new Map<string, number>();
  for (const value of domain ?? []) counts.set(value, 0);
  for (const row of rows) {
    if (row.value == null) continue;
    counts.set(row.value, (counts.get(row.value) ?? 0) + Number(row.cnt ?? 0));
  }
  return counts;
}

function toolCountsFromRows(rows: Array<{ value?: string | null; cnt?: number | null }>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const value = String(row.value ?? "");
    counts.set(value, (counts.get(value) ?? 0) + Number(row.cnt ?? 0));
  }
  return counts;
}

// ─── Turns query core (SQL fast path / bounded stream) ──────────────────────

function buildTraceReadBlock(
  database: Database.Database,
  filters: CanonicalFilters,
  watermark: TraceReadWatermark,
  asOfIso: string,
  writeHealthFailures: number | null,
  token: string,
  hiddenCounts: TraceReadHiddenCounts | null
): TraceReadBlock {
  return {
    schema_version: 1,
    readToken: token,
    filters: filters as Record<string, unknown>,
    watermark,
    hiddenCounts,
    completeness: buildCompleteness(
      database,
      filters.since ?? asOfIso,
      filters.until ?? asOfIso,
      asOfIso,
      writeHealthFailures
    )
  };
}

function mapTurnEntry(turn: WindowTurn, p95Ms: number): AnyRow {
  const callRows = turn.calls.map((call) => call.row);
  const identity = resolveDisplayedIdentity(callRows, {
    client: turn.client,
    questionSummary: turn.questionSummary
  });
  const ps = countPrimaryStatuses(
    turn.calls.map((call) => ({
      primary_status: call.primaryStatus,
      outcome: call.outcomeRaw
    }))
  );
  const outcomeSummary = turn.calls.reduce(
    (acc, call) => {
      if (call.outcomeRaw === "ok") acc.ok += 1;
      else if (call.outcomeRaw === "denied") acc.denied += 1;
      else if (call.outcomeRaw === "error") acc.error += 1;
      else if (call.outcomeRaw === "budget_stop" || call.primaryStatus === "budget_stopped") acc.budgetStop += 1;
      return acc;
    },
    { ok: 0, denied: 0, error: 0, budgetStop: 0 }
  );
  const totalCallDurationMs = turn.calls.reduce((sum, call) => sum + Number(call.row.duration_ms ?? 0), 0);
  const maxCallDurationMs = turn.calls.reduce((max, call) => Math.max(max, Number(call.row.duration_ms ?? 0)), 0);
  const slowCallCount = p95Ms > 0
    ? turn.calls.filter((call) => Number(call.row.duration_ms ?? 0) > p95Ms).length
    : 0;
  return {
    id: turn.id,
    source: turn.source,
    inquiryNo: turn.inquiryNo ?? undefined,
    correlationKey: turn.id,
    inquiryKind: turn.kind,
    userId: turn.userId,
    client: identity.client ?? undefined,
    reportedClient: identity.reportedClient ?? undefined,
    reportedClientVersion: identity.reportedClientVersion ?? undefined,
    sessionId: turn.sessionId ?? undefined,
    startedAt: turn.startedAt,
    endedAt: turn.endedAt,
    businessCallCount: turn.businessCallCount,
    linkedCallCount: turn.linkedCallCount,
    questionSummary: identity.questionSummary ?? undefined,
    ...(turn.source === "reported" ? { questionPreview: turn.questionPreview ?? undefined } : {}),
    ...(turn.source === "reported" ? { questionSource: turn.questionSource ?? undefined } : {}),
    confidence: turn.source === "reported" ? "high" : turn.confidence,
    tools: turn.tools,
    sources: turn.sources,
    turnSpanMs: Math.max(0, Date.parse(turn.endedAt) - Date.parse(turn.startedAt)),
    totalCallDurationMs,
    maxCallDurationMs,
    slowCallCount,
    outcomeSummary,
    primaryStatusSummary: ps.counts,
    trace: {
      schema_version: 1,
      accessClass: turn.accessClass,
      questionState: turn.questionState,
      resultShapes: turn.resultShapes
    }
  };
}

function turnStreamKeysSql(baseSql: string, withCursor: boolean): string {
  return `SELECT k.id AS id, k.source AS source, k.started_at AS started_at
            FROM (${baseSql}) AS k
            ${withCursor ? "WHERE (k.started_at < @cursorTs OR (k.started_at = @cursorTs AND k.id < @cursorId))" : ""}
           ORDER BY k.started_at DESC, k.id DESC
           LIMIT @probeLimit`;
}

type TurnsResultContext = {
  database: Database.Database;
  filters: CanonicalFilters;
  watermark: TraceReadWatermark;
  scope: EnrichScope;
  asOfMs: number;
  asOfIso: string;
  writeHealthFailures: number | null;
  inferredRebuild: unknown;
  reader: ReadonlySecurityReader | null;
  fresh: boolean;
};

function buildTurnsResultPayload(
  ctx: TurnsResultContext,
  args: {
    total: number;
    totalExact: boolean;
    partialScan: boolean;
    hasMore: boolean;
    scannedRows: number;
    pageTurns: WindowTurn[];
    hiddenCounts: TraceReadHiddenCounts;
    kindCounts: { real: number; unreportedQuery: number; sessionVisit: number };
    reportedCount: number;
    inferredCount: number;
    token: string;
  }
): AnyRow {
  const { database, filters, watermark, asOfMs, asOfIso, writeHealthFailures, inferredRebuild, reader } = ctx;
  const windowHours = parseHoursWindow(typeof filters.hours === "string" ? filters.hours : undefined);
  const p95Ms = p95LatencyMs(database, windowHours, asOfMs);
  const entries = args.pageTurns.map((turn) => mapTurnEntry(turn, p95Ms));
  const totalSince = new Date(asOfMs - windowHours * 3_600_000).toISOString();
  const slowSince = typeof filters.since === "string" && filters.since ? filters.since : totalSince;
  const userFilter = typeof filters.user === "string" && filters.user ? filters.user : null;
  const callCountsCachePath = aggregateCacheDbPath(database);
  const callCountsCacheKey = callCountsCachePath
    ? aggregateCacheKey(
        callCountsCachePath,
        "turns-call-counts",
        watermark,
        canonicalAuditJson({ filters, p95Ms, totalSince, slowSince, userFilter })
      )
    : null;
  let callCounts = ctx.fresh
    ? undefined
    : readCachedAggregate<{ totalCallsInWindow: number; slowCallsInFilter: number }>(callCountsCacheKey);
  if (!callCounts) {
    callCounts = loadWindowCallCountsFor(database, totalSince, slowSince, p95Ms, userFilter);
    writeCachedAggregate(callCountsCacheKey, callCounts);
  }
  return {
    total: args.total,
    totalExact: args.totalExact,
    partialScan: args.partialScan,
    hasMore: args.hasMore,
    scannedRows: args.scannedRows,
    entries,
    kindCounts: args.kindCounts,
    summary: {
      reportedCount: args.reportedCount,
      inferredCount: args.inferredCount,
      reportedShare: args.total > 0 ? args.reportedCount / args.total : 0
    },
    referenceLatency: {
      windowHours,
      p95Ms,
      totalCallsInWindow: callCounts.totalCallsInWindow,
      slowCallsInFilter: callCounts.slowCallsInFilter
    },
    projection: projectionStatusSafe(database, reader),
    inferredRebuild,
    traceRead: buildTraceReadBlock(
      database,
      filters,
      watermark,
      asOfIso,
      writeHealthFailures,
      args.token,
      args.hiddenCounts
    ),
    ...buildTraceToolResponseMeta(filters)
  };
}

function runTurnsFastPath(
  ctx: TurnsResultContext,
  args: { limit: number; offset: number; token: string }
): AnyRow {
  const { database, filters, watermark, scope } = ctx;
  const requestedAccessClass = filters.accessClass;
  const cachePath = aggregateCacheDbPath(database);
  const cacheKey = cachePath
    ? aggregateCacheKey(
        cachePath,
        "turns",
        watermark,
        canonicalAuditJson({
          filters,
          maxCallId: watermark.maxCallId,
          maxInquiryNo: watermark.maxInquiryNo
        })
      )
    : null;
  let aggregate = ctx.fresh ? undefined : readCachedAggregate<TurnsFastPathAggregate>(cacheKey);
  if (!aggregate) {
    // Single scan for total / kind / source counts and hidden access-class counts.
    // The access-class filter is applied in JS to mirror buildTurnsUnionSql's
    // handling of "all", string values and non-string values.
    const hiddenBuilt = buildTurnsUnionSql(database, filters, watermark, "accessClass");
    const aggRows = database
      .prepare(
        `SELECT k.source AS source, k.kind AS kind, k.access_class AS access_class, COUNT(*) AS cnt
           FROM (${hiddenBuilt.sql}) AS k
          GROUP BY k.source, k.kind, k.access_class`
      )
      .all(hiddenBuilt.params) as Array<{ source: string; kind: string; access_class: string; cnt: number }>;
    const hiddenCounts: TraceReadHiddenCounts = { interactive: 0, integration: 0, probe: 0, unclassified: 0 };
    const kindCounts = { real: 0, unreportedQuery: 0, sessionVisit: 0 };
    let total = 0;
    let reportedCount = 0;
    let inferredCount = 0;
    for (const row of aggRows) {
      const cnt = Number(row.cnt ?? 0);
      const accessKey = row.access_class as keyof TraceReadHiddenCounts;
      if (accessKey in hiddenCounts) hiddenCounts[accessKey] += cnt;
      const matchesAccessClass = requestedAccessClass === "all"
        || (typeof requestedAccessClass === "string" && row.access_class === requestedAccessClass);
      if (!matchesAccessClass) continue;
      total += cnt;
      if (row.kind === "real") kindCounts.real += cnt;
      else if (row.kind === "unreported_query") kindCounts.unreportedQuery += cnt;
      else kindCounts.sessionVisit += cnt;
      if (row.source === "reported") reportedCount += cnt;
      else inferredCount += cnt;
    }
    aggregate = { total, kindCounts, reportedCount, inferredCount, hiddenCounts };
    writeCachedAggregate(cacheKey, aggregate);
  }
  const hiddenCounts: TraceReadHiddenCounts = { ...aggregate.hiddenCounts };
  const kindCounts = { ...aggregate.kindCounts };

  // The key page only selects `id, source, started_at`; when accessClass is
  // "all" the outer WHERE has no access-class predicate, so skip the
  // correlated probeExists evaluation for every turn (buildTurnPage computes
  // exact accessClass for the <= limit returned turns).
  const built = buildTurnsUnionSql(database, filters, watermark, undefined, {
    skipAccessClass: requestedAccessClass === "all"
  });
  const keyRows = database
    .prepare(
      `SELECT k.id AS id, k.source AS source, k.started_at AS started_at
         FROM (${built.sql}) AS k ORDER BY k.started_at DESC, k.id DESC LIMIT @limit OFFSET @offset`
    )
    .all({ ...built.params, limit: args.limit, offset: args.offset }) as Array<{ id: string; source: "reported" | "inferred" }>;
  const keys: TurnKey[] = keyRows.map((row) => ({ id: String(row.id), source: row.source }));
  const { turns: pageTurns } = buildTurnPage(database, keys, watermark, scope);

  return buildTurnsResultPayload(ctx, {
    total: aggregate.total,
    totalExact: true,
    partialScan: false,
    hasMore: args.offset + pageTurns.length < aggregate.total,
    scannedRows: 0,
    pageTurns,
    hiddenCounts,
    kindCounts,
    reportedCount: aggregate.reportedCount,
    inferredCount: aggregate.inferredCount,
    token: args.token
  });
}

function runTurnsStream(
  ctx: TurnsResultContext,
  args: { limit: number; offset: number; token: string }
): AnyRow {
  const { database, filters, watermark, scope } = ctx;
  // Omit the access-class constraint in SQL so hiddenCounts covers every access
  // class; turnMatchesTraceFilters below still narrows `matched` to the filter.
  const built = buildTurnsUnionSql(database, filters, watermark, "accessClass");
  const maxRows = traceStreamMaxScanRows();
  const maxMs = traceStreamMaxScanMs();
  const startedAt = performance.now();
  const batchSize = TRACE_STREAM_BATCH_TURNS;
  const need = args.offset + args.limit + 1;
  const callSet = turnCallFilterSet(filters);
  const matched: WindowTurn[] = [];
  const hiddenCounts: TraceReadHiddenCounts = { interactive: 0, integration: 0, probe: 0, unclassified: 0 };
  let scanned = 0;
  let partialScan = false;
  let exhausted = false;
  let cursor: { ts: string; id: string } | null = null;

  while (matched.length < need) {
    if (scanned >= maxRows || performance.now() - startedAt >= maxMs) {
      partialScan = true;
      break;
    }
    const remaining = maxRows - scanned;
    const batchLimit = Math.min(batchSize, remaining);
    if (batchLimit <= 0) {
      partialScan = true;
      break;
    }
    const probeLimit = batchLimit + 1;
    const raw = database
      .prepare(turnStreamKeysSql(built.sql, cursor !== null))
      .all({
        ...built.params,
        probeLimit,
        ...(cursor ? { cursorTs: cursor.ts, cursorId: cursor.id } : {})
      }) as Array<{ id: string; source: "reported" | "inferred"; started_at: string }>;
    if (raw.length === 0) {
      exhausted = true;
      break;
    }
    const hasMoreRows = raw.length > batchLimit;
    const keys = hasMoreRows ? raw.slice(0, batchLimit) : raw;
    if (keys.length === 0) break;
    scanned += keys.length;
    const last = keys[keys.length - 1]!;
    cursor = { ts: String(last.started_at), id: String(last.id) };
    const { turns, tablesMap } = buildTurnPage(
      database,
      keys.map((row) => ({ id: String(row.id), source: row.source })),
      watermark,
      scope
    );
    for (const turn of turns) {
      const legacyFull = turnLegacyFiltersPass(turn, filters, { tablesMap });
      if (legacyFull && turnMatchesTraceFilters(turn, filters, callSet, "accessClass")) {
        hiddenCounts[turn.accessClass] += 1;
      }
      if (!legacyFull) continue;
      if (!turnMatchesTraceFilters(turn, filters, callSet)) continue;
      matched.push(turn);
    }
    if (performance.now() - startedAt >= maxMs && matched.length < need) {
      partialScan = true;
      break;
    }
    if (!hasMoreRows) {
      exhausted = true;
      break;
    }
    if (matched.length >= need) break;
  }

  const kindCounts = { real: 0, unreportedQuery: 0, sessionVisit: 0 };
  let reportedCount = 0;
  let inferredCount = 0;
  for (const turn of matched) {
    if (turn.kind === "real") kindCounts.real += 1;
    else if (turn.kind === "unreported_query") kindCounts.unreportedQuery += 1;
    else kindCounts.sessionVisit += 1;
    if (turn.source === "reported") reportedCount += 1;
    else inferredCount += 1;
  }
  const total = matched.length;
  const totalExact = exhausted && !partialScan;
  const hasMore = partialScan ? true : total > args.offset + args.limit;
  const pageTurns = matched.slice(args.offset, args.offset + args.limit);
  return buildTurnsResultPayload(ctx, {
    total,
    totalExact,
    partialScan,
    hasMore,
    scannedRows: scanned,
    pageTurns,
    hiddenCounts,
    kindCounts,
    reportedCount,
    inferredCount,
    token: args.token
  });
}

export type TraceTurnsQueryInput = {
  database: Database.Database;
  reader: ReadonlySecurityReader | null;
  filters: CanonicalFilters;
  watermark: TraceReadWatermark;
  fresh: boolean;
  freshSeed?: TraceFreshWatermarkSeed;
  liveOperationIds: ReadonlySet<string>;
  asOfMs: number;
  asOfIso: string;
  writeHealthFailures: number | null;
  inferredRebuild: unknown;
  limit: number;
  offset: number;
  token: string;
  maxRows?: number;
};

export function runTraceTurnsQueryCore(input: TraceTurnsQueryInput): TraceCoreOutcome {
  const {
    database,
    reader,
    filters,
    fresh,
    freshSeed,
    liveOperationIds,
    asOfMs,
    asOfIso,
    writeHealthFailures,
    inferredRebuild,
    limit,
    offset,
    token
  } = input;
  try {
    const computed = database.transaction(() => {
      const watermark = resolveCoreWatermark(database, {
        fresh,
        watermark: input.watermark,
        freshSeed
      });
      const scope: EnrichScope = { reader, liveOperationIds, asOfIso };
      const ctx: TurnsResultContext = {
        database,
        filters,
        watermark,
        scope,
        asOfMs,
        asOfIso,
        writeHealthFailures,
        inferredRebuild,
        reader,
        fresh
      };
      const hasDerivedFilter = Boolean(
        (typeof filters.shape === "string" && filters.shape)
        || (typeof filters.deliveryState === "string" && filters.deliveryState)
      );
      if (hasDerivedFilter) return runTurnsStream(ctx, { limit, offset, token });
      return runTurnsFastPath(ctx, { limit, offset, token });
    })();
    return { kind: "ok", data: computed };
  } catch (error) {
    return mapCoreError(error);
  }
}

// ─── Calls query core (SQL fast path / bounded stream) ──────────────────────

export type TraceCallsQueryInput = TraceTurnsQueryInput & {
  wantsStep: boolean;
  stepEventId: number | null;
  /** REQ-0397 — verified call-monitor snapshot selection (exact ranking set). */
  monitorSnapshot?: MonitorSnapshotSelection;
};

type CallsResultContext = {
  database: Database.Database;
  filters: CanonicalFilters;
  watermark: TraceReadWatermark;
  scope: EnrichScope;
  asOfIso: string;
  writeHealthFailures: number | null;
  reader: ReadonlySecurityReader | null;
  token: string;
  fresh: boolean;
};

function callsTraceRead(ctx: CallsResultContext): TraceReadBlock {
  return buildTraceReadBlock(
    ctx.database,
    ctx.filters,
    ctx.watermark,
    ctx.asOfIso,
    ctx.writeHealthFailures,
    ctx.token,
    null
  );
}

function mapCallsPage(
  database: Database.Database,
  lites: CallLite[],
  rows: AnyRow[],
  asOfIso: string
): AnyRow[] {
  return lites.map((lite, index) => {
    const entry = mapLegacyCallEntry(database, rows[index]!);
    entry.trace = buildCallSummaryTrace(lite, asOfIso);
    return entry;
  });
}

function mergeCallsWithAuthFailures(
  database: Database.Database,
  filters: CanonicalFilters,
  watermark: TraceReadWatermark,
  callEntries: AnyRow[],
  limit: number,
  offset: number
): { authFailureCount: number; entries: AnyRow[] } {
  // REQ-0378 R2-04 — any explicit tool mode excludes standalone 401 rows unconditionally.
  // S5 — channel=mcp narrowing also excludes unattributed 401 rows.
  if (isValidToolSearchMode(filters.toolMode) || filters.channel === "mcp") {
    return { authFailureCount: 0, entries: callEntries };
  }
  if (!shouldIncludeAuthFailures(filters, { mode: "trace" })) {
    return { authFailureCount: 0, entries: callEntries };
  }
  const auth = loadAuthFailuresPaged(database, filters, watermark, limit, offset);
  const merged = [...callEntries, ...auth.entries].sort((a, b) =>
    a.ts === b.ts ? 0 : a.ts < b.ts ? 1 : -1
  );
  return { authFailureCount: auth.count, entries: merged };
}

function runCallsStep(
  ctx: CallsResultContext,
  stepEventId: number | null
): AnyRow {
  const { database, filters, watermark, scope, asOfIso, reader } = ctx;
  const notFound = () => Object.assign(new Error("record_not_found"), { __traceNotFound: true });
  if (stepEventId == null || !Number.isFinite(stepEventId)) throw notFound();
  const bag = emptyJoinBag();
  const where = buildCallsWhere(database, filters, watermark, undefined, bag);
  where.conditions.push("access_log.id = @stepEventId");
  where.params.stepEventId = stepEventId;
  const row = database
    .prepare(
      `SELECT ${qualifiedAccessLogProjection(database)} FROM ${callsFromSql(bag)}
        WHERE ${where.conditions.join(" AND ")} LIMIT 1`
    )
    .get(where.params) as AnyRow | undefined;
  if (!row) throw notFound();
  const enriched = enrichCallRows(database, [row], watermark, scope, filters);
  if (enriched.lites.length === 0) throw notFound();
  const lite = enriched.lites[0]!;
  const matchedRow = enriched.rows[0]!;
  const entry = mapLegacyCallEntry(database, matchedRow);
  entry.trace = {
    ...buildCallSummaryTrace(lite, asOfIso),
    step: buildStepDTO(matchedRow, lite, asOfIso)
  };
  return {
    total: 1,
    entries: [entry],
    authFailureCount: 0,
    projection: projectionStatusSafe(database, reader),
    summary: summarizeCalls([], 0),
    traceRead: callsTraceRead(ctx),
    ...buildTraceToolResponseMeta(filters)
  };
}

function matchCallsRows(
  database: Database.Database,
  rows: AnyRow[],
  watermark: TraceReadWatermark,
  scope: EnrichScope,
  filters: CanonicalFilters
): { lites: CallLite[]; rows: AnyRow[] } {
  const enriched = enrichCallRows(database, rows, watermark, scope, filters);
  return { lites: enriched.lites, rows: enriched.rows };
}

function runCallsFastPath(
  ctx: CallsResultContext,
  args: { limit: number; offset: number }
): AnyRow {
  const { database, filters, watermark, scope, asOfIso, reader } = ctx;
  const bag = emptyJoinBag();
  const where = buildCallsWhere(database, filters, watermark, undefined, bag);
  const fromSql = callsFromSql(bag);
  const baseCond = where.conditions.join(" AND ");
  const projection = qualifiedAccessLogProjection(database);
  const cachePath = aggregateCacheDbPath(database);
  const cacheKey = cachePath
    ? aggregateCacheKey(
        cachePath,
        "calls",
        watermark,
        canonicalAuditJson({ fromSql, conditions: where.conditions, params: where.params })
      )
    : null;
  let aggregate = ctx.fresh ? undefined : readCachedAggregate<CallsFastPathAggregate>(cacheKey);
  if (!aggregate) {
    // The summary aggregate already computes COUNT(*) over the same window;
    // reuse its total instead of scanning the full window a second time.
    aggregate = summarizeCallsSql(database, fromSql, where.conditions, where.params);
    writeCachedAggregate(cacheKey, aggregate);
  }
  const rawTotal = aggregate.total;
  const summary: AnyRow = {
    ...aggregate.summary,
    primaryStatus: { ...(aggregate.summary.primaryStatus ?? {}) },
    legacyOutcome: { ...(aggregate.summary.legacyOutcome ?? {}) }
  };

  const pageLites: CallLite[] = [];
  const pageRows: AnyRow[] = [];
  let dropped = 0;
  let firstBatch = true;
  let cursor: { ts: string; id: number } | null = null;
  while (pageLites.length < args.limit) {
    const fetchLimit = args.limit - pageLites.length;
    let rows: AnyRow[];
    if (firstBatch) {
      firstBatch = false;
      rows = database
        .prepare(
          `SELECT ${projection} FROM ${fromSql} WHERE ${baseCond}
            ORDER BY access_log.ts DESC, access_log.id DESC LIMIT @fetchLimit OFFSET @offset`
        )
        .all({ ...where.params, fetchLimit, offset: args.offset }) as AnyRow[];
      if (rows.length === 0) break;
    } else {
      if (!cursor) break;
      const keyCond = "(access_log.ts < @cursorTs OR (access_log.ts = @cursorTs AND access_log.id < @cursorId))";
      rows = database
        .prepare(
          `SELECT ${projection} FROM ${fromSql} WHERE ${baseCond} AND ${keyCond}
            ORDER BY access_log.ts DESC, access_log.id DESC LIMIT @fetchLimit`
        )
        .all({ ...where.params, fetchLimit, cursorTs: cursor.ts, cursorId: cursor.id }) as AnyRow[];
      if (rows.length === 0) break;
    }
    const last = rows[rows.length - 1]!;
    cursor = { ts: String(last.ts), id: Number(last.id) };
    const matched = matchCallsRows(database, rows, watermark, scope, filters);
    dropped += rows.length - matched.lites.length;
    for (let index = 0; index < matched.lites.length && pageLites.length < args.limit; index += 1) {
      pageLites.push(matched.lites[index]!);
      pageRows.push(matched.rows[index]!);
    }
    if (rows.length < fetchLimit) break;
  }
  const total = Math.max(0, rawTotal - dropped);
  const callEntries = mapCallsPage(database, pageLites, pageRows, asOfIso);
  const { authFailureCount, entries } = mergeCallsWithAuthFailures(
    database,
    filters,
    watermark,
    callEntries,
    args.limit,
    args.offset
  );
  return {
    total,
    totalExact: true,
    partialScan: false,
    hasMore: args.offset + pageLites.length < total,
    entries,
    authFailureCount,
    projection: projectionStatusSafe(database, reader),
    summary,
    traceRead: callsTraceRead(ctx),
    ...buildTraceToolResponseMeta(filters)
  };
}

function runCallsStream(
  ctx: CallsResultContext,
  args: { limit: number; offset: number }
): AnyRow {
  const { database, filters, watermark, scope, asOfIso, reader } = ctx;
  const bag = emptyJoinBag();
  const where = buildCallsWhere(database, filters, watermark, undefined, bag);
  const fromSql = callsFromSql(bag);
  const baseCond = where.conditions.join(" AND ");
  const projection = qualifiedAccessLogProjection(database);
  const maxRows = traceStreamMaxScanRows();
  const maxMs = traceStreamMaxScanMs();
  const startedAt = performance.now();
  const batchSize = TRACE_STREAM_BATCH_CALLS;
  const need = args.offset + args.limit + 1;
  const matchedLites: CallLite[] = [];
  const matchedRows: AnyRow[] = [];
  let scanned = 0;
  let partialScan = false;
  let exhausted = false;
  let cursor: { ts: string; id: number } | null = null;

  while (matchedLites.length < need) {
    if (scanned >= maxRows || performance.now() - startedAt >= maxMs) {
      partialScan = true;
      break;
    }
    const remaining = maxRows - scanned;
    const batchLimit = Math.min(batchSize, remaining);
    if (batchLimit <= 0) {
      partialScan = true;
      break;
    }
    const probeLimit = batchLimit + 1;
    let raw: AnyRow[];
    if (cursor === null) {
      raw = database
        .prepare(
          `SELECT ${projection} FROM ${fromSql} WHERE ${baseCond}
            ORDER BY access_log.ts DESC, access_log.id DESC LIMIT @probeLimit`
        )
        .all({ ...where.params, probeLimit }) as AnyRow[];
    } else {
      const keyCond = "(access_log.ts < @cursorTs OR (access_log.ts = @cursorTs AND access_log.id < @cursorId))";
      raw = database
        .prepare(
          `SELECT ${projection} FROM ${fromSql} WHERE ${baseCond} AND ${keyCond}
            ORDER BY access_log.ts DESC, access_log.id DESC LIMIT @probeLimit`
        )
        .all({ ...where.params, probeLimit, cursorTs: cursor.ts, cursorId: cursor.id }) as AnyRow[];
    }
    if (raw.length === 0) {
      exhausted = true;
      break;
    }
    const hasMoreRows = raw.length > batchLimit;
    const rows = hasMoreRows ? raw.slice(0, batchLimit) : raw;
    if (rows.length === 0) break;
    scanned += rows.length;
    const last = rows[rows.length - 1]!;
    cursor = { ts: String(last.ts), id: Number(last.id) };
    const matched = matchCallsRows(database, rows, watermark, scope, filters);
    for (let index = 0; index < matched.lites.length; index += 1) {
      matchedLites.push(matched.lites[index]!);
      matchedRows.push(matched.rows[index]!);
    }
    if (performance.now() - startedAt >= maxMs && matchedLites.length < need) {
      partialScan = true;
      break;
    }
    if (!hasMoreRows) {
      exhausted = true;
      break;
    }
    if (matchedLites.length >= need) break;
  }

  const total = matchedLites.length;
  const totalExact = exhausted && !partialScan;
  const hasMore = partialScan ? true : total > args.offset + args.limit;
  const pageStart = Math.min(args.offset, matchedLites.length);
  const pageLites = matchedLites.slice(pageStart, pageStart + args.limit);
  const pageRows = matchedRows.slice(pageStart, pageStart + args.limit);
  const callEntries = mapCallsPage(database, pageLites, pageRows, asOfIso);
  const { authFailureCount, entries } = mergeCallsWithAuthFailures(
    database,
    filters,
    watermark,
    callEntries,
    args.limit,
    args.offset
  );
  return {
    total,
    totalExact,
    partialScan,
    hasMore,
    scannedRows: scanned,
    entries,
    authFailureCount,
    projection: projectionStatusSafe(database, reader),
    summary: summarizeCalls(matchedLites),
    traceRead: callsTraceRead(ctx),
    ...buildTraceToolResponseMeta(filters)
  };
}

/**
 * REQ-0397 — exact ranking-set drilldown. Replays the call-monitor predicate,
 * verifies the bound count + set digest, and pages in stable `ts DESC, id DESC`
 * order with no standalone auth-failure merge.
 */
function runMonitorCallsQuery(
  ctx: CallsResultContext,
  selection: MonitorSnapshotSelection,
  args: { limit: number; offset: number }
): AnyRow {
  const { database, filters, watermark, scope, asOfIso, reader } = ctx;
  const scanned = scanMonitorSnapshotRows(database, selection, {
    kind: "offset",
    offset: args.offset,
    limit: args.limit
  });
  const pageRows = scanned.rows as AnyRow[];
  const enriched = enrichCallRows(database, pageRows, watermark, scope, undefined);
  const callEntries = mapCallsPage(database, enriched.lites, enriched.rows, asOfIso);
  const ps = countPrimaryStatusesFromAggregates(scanned.groups);
  const summary = emptyCallsSummary();
  summary.protocolCalls = 0;
  summary.businessCalls = scanned.count;
  summary.deniedCalls = scanned.deniedCalls;
  summary.dataBearingCalls = scanned.dataBearingCalls;
  summary.primaryStatus = ps.counts;
  summary.primaryStatusClosed = ps.closed;
  summary.legacyOutcome = ps.legacyOutcomeCounts;
  const total = scanned.count;
  return {
    total,
    totalExact: true,
    partialScan: false,
    hasMore: args.offset + enriched.rows.length < total,
    entries: callEntries,
    authFailureCount: 0,
    projection: projectionStatusSafe(database, reader),
    summary,
    traceRead: callsTraceRead(ctx),
    ...buildTraceToolResponseMeta(filters)
  };
}

export function runTraceCallsQueryCore(input: TraceCallsQueryInput): TraceCoreOutcome {
  const {
    database,
    reader,
    filters,
    fresh,
    freshSeed,
    liveOperationIds,
    asOfIso,
    writeHealthFailures,
    limit,
    offset,
    token,
    wantsStep,
    stepEventId,
    monitorSnapshot
  } = input;
  try {
    const computed = database.transaction(() => {
      const watermark = resolveCoreWatermark(database, {
        fresh,
        watermark: input.watermark,
        freshSeed,
        monitorSnapshot
      });
      const ctx: CallsResultContext = {
        database,
        filters,
        watermark,
        scope: { reader, liveOperationIds, asOfIso },
        asOfIso,
        writeHealthFailures,
        reader,
        token,
        fresh
      };
      if (wantsStep) return runCallsStep(ctx, stepEventId);
      if (monitorSnapshot) return runMonitorCallsQuery(ctx, monitorSnapshot, { limit, offset });
      const hasDeliveryStateFilter = typeof filters.deliveryState === "string" && filters.deliveryState;
      if (hasDeliveryStateFilter) return runCallsStream(ctx, { limit, offset });
      return runCallsFastPath(ctx, { limit, offset });
    })();
    return { kind: "ok", data: computed };
  } catch (error) {
    return mapCoreError(error);
  }
}

// ─── Facets query core (SQL GROUP BY + bounded derived dimension) ───────────

export type TraceFacetsQueryInput = {
  database: Database.Database;
  reader: ReadonlySecurityReader | null;
  view: TraceReadView;
  facet: string;
  filters: CanonicalFilters;
  watermark: TraceReadWatermark;
  liveOperationIds: ReadonlySet<string>;
  asOfMs: number;
  asOfIso: string;
  maxRows?: number;
};

function toolFacetGroupingColumnsSql(
  alias: string,
  cols: { hasMcpCapability: boolean; hasEndpoint: boolean; hasChannel: boolean }
): string {
  const cap = cols.hasMcpCapability ? `${alias}.mcp_capability_id` : "NULL";
  const endpoint = cols.hasEndpoint ? `${alias}.endpoint_id` : "NULL";
  const channel = cols.hasChannel ? `${alias}.channel` : "NULL";
  return `COALESCE(${alias}.tool, '') AS value, ${cap} AS capability_id, ${endpoint} AS endpoint_id, ${channel} AS channel`;
}

function groupToolFacetRowsByCapability(
  rows: Array<{
    value?: string | null;
    capability_id?: string | null;
    endpoint_id?: string | null;
    channel?: string | null;
    cnt?: number | null;
  }>,
  byTurn: boolean
): Map<string, number> {
  const counts = new Map<string, number>();
  if (byTurn) {
    const buckets = new Map<string, Set<string>>();
    for (const row of rows) {
      const key = projectAuditToolDisplay({
        tool: typeof row.value === "string" && row.value.length > 0 ? row.value : null,
        mcp_capability_id: row.capability_id ?? null,
        endpoint_id: row.endpoint_id ?? null,
        channel: row.channel ?? null
      }).displayName;
      let set = buckets.get(key);
      if (!set) {
        set = new Set<string>();
        buckets.set(key, set);
      }
      set.add(String((row as { turn_id?: unknown }).turn_id ?? ""));
    }
    for (const [key, set] of buckets) counts.set(key, set.size);
    return counts;
  }
  for (const row of rows) {
    const key = projectAuditToolDisplay({
      tool: typeof row.value === "string" && row.value.length > 0 ? row.value : null,
      mcp_capability_id: row.capability_id ?? null,
      endpoint_id: row.endpoint_id ?? null,
      channel: row.channel ?? null
    }).displayName;
    counts.set(key, (counts.get(key) ?? 0) + Number(row.cnt ?? 0));
  }
  return counts;
}

function runCallsFacetSql(
  database: Database.Database,
  filters: CanonicalFilters,
  watermark: TraceReadWatermark,
  facet: string
): FacetComputeResult {
  const bag = emptyJoinBag();
  const where = buildCallsWhere(database, filters, watermark, facet, bag);
  if (facet === "tool") {
    const fromSql = callsFromSql(bag);
    const cols = detectAccessLogToolColumns(database);
    const rows = database
      .prepare(
        `SELECT ${toolFacetGroupingColumnsSql("access_log", cols)}, COUNT(*) AS cnt
           FROM ${fromSql} WHERE ${where.conditions.join(" AND ")} GROUP BY 1, 2, 3, 4`
      )
      .all(where.params) as Array<{
        value?: string | null;
        capability_id?: string | null;
        endpoint_id?: string | null;
        channel?: string | null;
        cnt?: number | null;
      }>;
    return facetResultFromToolCounts(groupToolFacetRowsByCapability(rows, false));
  }
  let expr: string | null;
  if (facet === "questionState") expr = callQuestionStateSql(database, "access_log", bag);
  else expr = facetValueSql(facet, "access_log");
  if (!expr) return { status: "unavailable", reason: "read_failed" };
  const fromSql = callsFromSql(bag);
  const rows = database
    .prepare(
      `SELECT ${expr} AS value, COUNT(*) AS cnt
         FROM ${fromSql} WHERE ${where.conditions.join(" AND ")} GROUP BY 1`
    )
    .all(where.params) as Array<{ value?: string | null; cnt?: number | null }>;
  if (facet === "tool") return facetResultFromToolCounts(toolCountsFromRows(rows));
  return facetResultFromDomainCounts(facet, domainCountsFromRows(facet, rows));
}

function accumulateCallFacetCounts(counts: Map<string, number>, lites: CallLite[], facet: string): void {
  for (const lite of lites) {
    let value: string;
    if (facet === "accessClass") value = lite.accessClass;
    else if (facet === "questionState") value = lite.questionState;
    else if (facet === "outcome") value = lite.effectiveOutcome;
    else if (facet === "truncated") value = lite.truncated;
    else if (facet === "sqlSent") value = lite.sqlSentEffective;
    else if (facet === "sqlExec") value = lite.sqlExecEffective;
    else if (facet === "tool") value = callDisplayToolName(lite);
    else value = lite.deliveryState;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
}

function runCallsFacetStream(
  database: Database.Database,
  filters: CanonicalFilters,
  watermark: TraceReadWatermark,
  facet: string,
  scope: EnrichScope,
  deadline: number
): FacetComputeResult {
  const bag = emptyJoinBag();
  const where = buildCallsWhere(database, filters, watermark, facet, bag);
  const fromSql = callsFromSql(bag);
  const baseCond = where.conditions.join(" AND ");
  const projection = qualifiedAccessLogProjection(database);
  const maxRows = traceFacetMaxScanRows();
  const batchSize = TRACE_STREAM_BATCH_CALLS;
  const counts = new Map<string, number>();
  const domain = facetDomain(facet);
  if (facet !== "tool" && !domain) return { status: "unavailable", reason: "read_failed" };
  if (domain) for (const value of domain) counts.set(value, 0);
  let scanned = 0;
  let cursor: { ts: string; id: number } | null = null;
  while (true) {
    if (performance.now() > deadline) return { status: "unavailable", reason: "timeout" };
    const remaining = maxRows - scanned;
    if (remaining <= 0) return { status: "unavailable", reason: "budget_exceeded" };
    const batchLimit = Math.min(batchSize, remaining);
    const probeLimit = batchLimit + 1;
    let raw: AnyRow[];
    if (cursor === null) {
      raw = database
        .prepare(
          `SELECT ${projection} FROM ${fromSql} WHERE ${baseCond}
            ORDER BY access_log.ts DESC, access_log.id DESC LIMIT @probeLimit`
        )
        .all({ ...where.params, probeLimit }) as AnyRow[];
    } else {
      const keyCond = "(access_log.ts < @cursorTs OR (access_log.ts = @cursorTs AND access_log.id < @cursorId))";
      raw = database
        .prepare(
          `SELECT ${projection} FROM ${fromSql} WHERE ${baseCond} AND ${keyCond}
            ORDER BY access_log.ts DESC, access_log.id DESC LIMIT @probeLimit`
        )
        .all({ ...where.params, probeLimit, cursorTs: cursor.ts, cursorId: cursor.id }) as AnyRow[];
    }
    if (raw.length === 0) break;
    const hasMoreRows = raw.length > batchLimit;
    const rows = hasMoreRows ? raw.slice(0, batchLimit) : raw;
    if (rows.length === 0) break;
    scanned += rows.length;
    const last = rows[rows.length - 1]!;
    cursor = { ts: String(last.ts), id: Number(last.id) };
    const enriched = enrichCallRows(database, rows, watermark, scope, filters, facet);
    accumulateCallFacetCounts(counts, enriched.lites, facet);
    if (performance.now() > deadline) return { status: "unavailable", reason: "timeout" };
    if (!hasMoreRows) break;
    if (scanned >= maxRows) return { status: "unavailable", reason: "budget_exceeded" };
  }
  if (facet === "tool") return facetResultFromToolCounts(counts);
  return facetResultFromDomainCounts(facet, counts);
}

function accumulateTurnFacetCounts(
  counts: Map<string, number>,
  turns: WindowTurn[],
  callSet: CallFilterSet,
  facet: string
): void {
  const domain = facetDomain(facet);
  for (const turn of turns) {
    if (facet === "accessClass") {
      counts.set(turn.accessClass, (counts.get(turn.accessClass) ?? 0) + 1);
      continue;
    }
    if (facet === "questionState") {
      counts.set(turn.questionState, (counts.get(turn.questionState) ?? 0) + 1);
      continue;
    }
    if (domain) {
      const seen = new Set<string>();
      for (const call of turn.calls) {
        if (!callMatchesFilters(call, callSet, facet)) continue;
        const value = facet === "outcome" ? call.effectiveOutcome
          : facet === "truncated" ? call.truncated
            : facet === "sqlSent" ? call.sqlSentEffective
              : facet === "sqlExec" ? call.sqlExecEffective
                : call.deliveryState;
        seen.add(value);
      }
      for (const value of seen) counts.set(value, (counts.get(value) ?? 0) + 1);
      continue;
    }
    if (facet === "tool") {
      const seen = new Set<string>();
      for (const call of turn.calls) {
        if (!callMatchesFilters(call, callSet, "tool")) continue;
        // REQ-0378 — capability bucket; multi-alias turns count at most once.
        seen.add(callDisplayToolName(call));
      }
      for (const value of seen) counts.set(value, (counts.get(value) ?? 0) + 1);
    }
  }
}

function runTurnsFacetSql(
  database: Database.Database,
  filters: CanonicalFilters,
  watermark: TraceReadWatermark,
  facet: string
): FacetComputeResult {
  const built = buildTurnsUnionSql(database, filters, watermark, facet);
  if (facet === "accessClass" || facet === "questionState") {
    const column = facet === "accessClass" ? "access_class" : "question_state";
    const rows = database
      .prepare(
        `SELECT k.${column} AS value, COUNT(*) AS cnt
           FROM (${built.sql}) AS k GROUP BY k.${column}`
      )
      .all(built.params) as Array<{ value?: string | null; cnt?: number | null }>;
    return facetResultFromDomainCounts(facet, domainCountsFromRows(facet, rows));
  }
  const params = { ...built.params };
  const callSet = turnCallFilterSet(filters);
  delete callSet.deliveryState;
  if ((CALL_FILTER_KEYS as readonly string[]).includes(facet)) {
    omitCallFilter(callSet, facet);
  }
  const otherConds = buildCallFilterConditions("al", callSet, params, "fc", database);
  const reportedWhere = ["bt.source = 'reported'", ...otherConds].join(" AND ");
  const inferredWhere = ["bt.source = 'inferred'", ...otherConds].join(" AND ");
  if (facet === "tool") {
    // REQ-0378 — group by capability bucket BEFORE top-N; DISTINCT (turn, raw
    // value) rows are folded per capability with one count per turn.
    const cols = detectAccessLogToolColumns(database);
    const valueExpr = toolFacetGroupingColumnsSql("al", cols);
    const query = `SELECT f.turn_id AS turn_id, f.value AS value, f.capability_id AS capability_id,
      f.endpoint_id AS endpoint_id, f.channel AS channel FROM (
      SELECT DISTINCT bt.id AS turn_id, ${valueExpr}
        FROM (${built.sql}) AS bt
        JOIN access_log al ON al.lucy_turn_id = bt.id AND al.id <= @maxCallId
       WHERE ${reportedWhere}
      UNION ALL
      SELECT DISTINCT bt.id AS turn_id, ${valueExpr}
        FROM (${built.sql}) AS bt
        JOIN inferred_turn_access_logs ital ON ital.inferred_turn_id = bt.id
        JOIN access_log al ON al.id = ital.access_log_id AND al.id <= @maxCallId
       WHERE ${inferredWhere}
    ) AS f`;
    const rows = database.prepare(query).all(params) as Array<{
      turn_id?: string | null;
      value?: string | null;
      capability_id?: string | null;
      endpoint_id?: string | null;
      channel?: string | null;
    }>;
    return facetResultFromToolCounts(groupToolFacetRowsByCapability(rows, true));
  }
  const valueExpr = facetValueSql(facet, "al");
  if (!valueExpr) return { status: "unavailable", reason: "read_failed" };
  const query = `SELECT f.value AS value, COUNT(*) AS cnt FROM (
    SELECT DISTINCT bt.id AS turn_id, ${valueExpr} AS value
      FROM (${built.sql}) AS bt
      JOIN access_log al ON al.lucy_turn_id = bt.id AND al.id <= @maxCallId
     WHERE ${reportedWhere}
    UNION ALL
    SELECT DISTINCT bt.id AS turn_id, ${valueExpr} AS value
      FROM (${built.sql}) AS bt
      JOIN inferred_turn_access_logs ital ON ital.inferred_turn_id = bt.id
      JOIN access_log al ON al.id = ital.access_log_id AND al.id <= @maxCallId
     WHERE ${inferredWhere}
  ) AS f GROUP BY f.value`;
  const rows = database.prepare(query).all(params) as Array<{ value?: string | null; cnt?: number | null }>;
  if (facet === "tool") return facetResultFromToolCounts(toolCountsFromRows(rows));
  return facetResultFromDomainCounts(facet, domainCountsFromRows(facet, rows));
}

function runTurnsFacetStream(
  database: Database.Database,
  filters: CanonicalFilters,
  watermark: TraceReadWatermark,
  facet: string,
  scope: EnrichScope,
  deadline: number
): FacetComputeResult {
  const built = buildTurnsUnionSql(database, filters, watermark, facet);
  const maxRows = traceFacetMaxScanRows();
  const batchSize = TRACE_STREAM_BATCH_TURNS;
  const counts = new Map<string, number>();
  const domain = facetDomain(facet);
  if (facet !== "tool" && !domain) return { status: "unavailable", reason: "read_failed" };
  if (domain) for (const value of domain) counts.set(value, 0);
  const callSet = turnCallFilterSet(filters);
  let scanned = 0;
  let cursor: { ts: string; id: string } | null = null;
  while (true) {
    if (performance.now() > deadline) return { status: "unavailable", reason: "timeout" };
    const remaining = maxRows - scanned;
    if (remaining <= 0) return { status: "unavailable", reason: "budget_exceeded" };
    const batchLimit = Math.min(batchSize, remaining);
    const probeLimit = batchLimit + 1;
    const raw = database
      .prepare(turnStreamKeysSql(built.sql, cursor !== null))
      .all({
        ...built.params,
        probeLimit,
        ...(cursor ? { cursorTs: cursor.ts, cursorId: cursor.id } : {})
      }) as Array<{ id: string; source: "reported" | "inferred"; started_at: string }>;
    if (raw.length === 0) break;
    const hasMoreRows = raw.length > batchLimit;
    const keys = hasMoreRows ? raw.slice(0, batchLimit) : raw;
    if (keys.length === 0) break;
    scanned += keys.length;
    const last = keys[keys.length - 1]!;
    cursor = { ts: String(last.started_at), id: String(last.id) };
    const { turns, tablesMap } = buildTurnPage(
      database,
      keys.map((row) => ({ id: String(row.id), source: row.source })),
      watermark,
      scope
    );
    const legacyPass = (turn: WindowTurn) => turnLegacyFiltersPass(turn, filters, { tablesMap, omit: facet });
    const base = turns.filter(
      (turn) => legacyPass(turn) && turnMatchesTraceFilters(turn, filters, callSet, facet)
    );
    accumulateTurnFacetCounts(counts, base, callSet, facet);
    if (performance.now() > deadline) return { status: "unavailable", reason: "timeout" };
    if (!hasMoreRows) break;
    if (scanned >= maxRows) return { status: "unavailable", reason: "budget_exceeded" };
  }
  if (facet === "tool") return facetResultFromToolCounts(counts);
  return facetResultFromDomainCounts(facet, counts);
}

export function runTraceFacetsQueryCore(input: TraceFacetsQueryInput): TraceCoreOutcome {
  const { database, reader, view, facet, filters, watermark, liveOperationIds, asOfIso } = input;
  const deadline = performance.now() + TRACE_FACET_BUDGET_MS;
  try {
    const result = database.transaction((): FacetComputeResult => {
      const currentGeneration = readMembershipGeneration(database);
      if (currentGeneration !== watermark.membershipGeneration) {
        throw Object.assign(new Error("generation_changed"), { __traceConflict: true });
      }
      const scope: EnrichScope = { reader, liveOperationIds, asOfIso };
      if (view === "turns") {
        const hasDerivedFilter = Boolean(
          (typeof filters.shape === "string" && filters.shape)
          || (typeof filters.deliveryState === "string" && filters.deliveryState)
        );
        if (facet !== "deliveryState" && !hasDerivedFilter) {
          return runTurnsFacetSql(database, filters, watermark, facet);
        }
        return runTurnsFacetStream(database, filters, watermark, facet, scope, deadline);
      }
      const hasDeliveryFilter = typeof filters.deliveryState === "string" && filters.deliveryState;
      if (facet !== "deliveryState" && !hasDeliveryFilter) {
        return runCallsFacetSql(database, filters, watermark, facet);
      }
      return runCallsFacetStream(database, filters, watermark, facet, scope, deadline);
    })();
    return { kind: "ok", data: result };
  } catch (error) {
    if (error instanceof TraceWindowTooLargeError) {
      return { kind: "ok", data: { status: "unavailable", reason: "window_too_large" } };
    }
    if ((error as { __traceConflict?: boolean })?.__traceConflict) {
      return { kind: "view_invalidated" };
    }
    if (error instanceof TraceUnavailableError) {
      return { kind: "read_unavailable" };
    }
    return { kind: "ok", data: { status: "unavailable", reason: "read_failed" } };
  }
}

// ─── Facets handler ─────────────────────────────────────────────────────────
