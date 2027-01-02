/**
 * REQ-0220 / Spec v1.3.1 Appendix A — server-side trace read model.
 *
 * Single-source SQL/mapper for the frozen read DTO: bounded scalar watermark
 * token (HMAC, subject/filter/boot bound, monotonic TTL), same-owner live
 * history adapter capture, authoritative as-of delivery reader, bounded
 * facets, inquiry question/chain/step DTO and completeness observation.
 *
 * All reads are read-only: no schema write, no inferred rebuild and no serial
 * backfill on GET. The audit database read and the security ledger as-of read
 * happen on separate short read snapshots (no cross-database transaction).
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type Database from "better-sqlite3";
import {
  TRACE_ACCESS_CLASS_VALUES,
  TRACE_DELIVERY_STATE_VALUES,
  TRACE_ERROR_CODES,
  TRACE_FACET_BUDGET_MS,
  TRACE_FACET_VALUE_LIMIT,
  TRACE_FACET_VALUE_MAX_CODE_POINTS,
  TRACE_OUTCOME_VALUES,
  TRACE_QUESTION_STATE_VALUES,
  TRACE_QUERY_TOOL_SET,
  TRACE_READ_SCHEMA_VERSION,
  TRACE_READ_TOKEN_MAX_BYTES,
  TRACE_READ_TOKEN_TTL_MS,
  TRACE_SQL_EXEC_VALUES,
  TRACE_SQL_SENT_VALUES,
  TRACE_TRUNCATED_VALUES,
  traceErrorBody,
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
  type TraceTruncatedValue,
  type TraceTurnDetailBlock
} from "../../src/lib/audit-inquiry-trace-contract.js";
import { getSecurityStore, securityStoreExists, securityStorePath } from "../security/instance.js";
import { projectionStatus, type ProjectionStatus } from "../security/projector.js";
import type { SecurityStore } from "../security/store.js";
import { trustedActorFromRequest } from "../security/request-actor.js";
import {
  observerBindingKeyOf,
  stableStringify,
  subjectHashOf,
  traceSubjectHashOf,
  type TraceObserverBinding
} from "./audit-observer-binding.js";
import {
  monitorSnapshotSelectionOf,
  verifyMonitorSnapshotRef,
  type MonitorSnapshotPayload
} from "../ops/monitor-snapshot.js";
import type { MonitorSnapshotSelection } from "../ops/monitor-snapshot-core.js";
import {
  captureIngressLiveSnapshot,
  isTraceReadOwnerAdapterReady,
  readLiveOperationIdsAt
} from "../proxy/audit.js";
import { readMembershipGeneration } from "./audit-inquiry-serial.js";
import { inquiryKindMatches, inquiryKindOfTurn, parseInquiryKindFilter } from "./audit-inquiry-kind.js";
import { readAuditWriteHealth } from "../proxy/audit-write-health.js";
import { inferredRebuildStatus } from "./inferred-turn-maintainer.js";
import { submitHeavyWork, WorkloadCapacityBusyError } from "../runtime/heavy-work-capacity.js";
import { reserveTraceReader } from "./trace-reader-admission.js";
import {
  AuditTraceReadOverloadedError,
  AuditTraceReadTimeoutError,
  spawnAuditTraceReadWorker
} from "./audit-trace-read-worker-client.js";
import { MCP_TOOL_MAPPING_VERSION } from "../mcp/tool-name-projection.js";
import { parseToolModeQuery } from "./audit-tool-filter-sql.js";
import {
  buildCallLite,
  buildCallSummaryTrace,
  buildCompleteness,
  buildTraceToolResponseMeta,
  buildStepDTO,
  buildWatermarkFromFresh,
  computeResultShapes,
  effectiveQuestionStateOfRow,
  inferredQuestionState,
  lookupInquiryNoReadOnly,
  mapDetailCallLog,
  mapLegacyCallEntry,
  mergeSourcesWithForbidden,
  parseHoursWindow,
  p95LatencyMs,
  preparedDeliveryEvaluator,
  readMaxId,
  readMaxInquiryNo,
  readSopCursor,
  resolveCorrelationKeyReadOnly,
  resolveDisplayedIdentity,
  runTraceCallsQueryCore,
  runTraceFacetsQueryCore,
  runTraceTurnsQueryCore,
  safeParseJson,
  tableExists,
  traceWindowMaxRows,
  turnAccessClassOf,
  TraceUnavailableError,
  type CallLite,
  type CanonicalFilters,
  type FacetComputeResult,
  type ReadonlySecurityReader,
  type TraceCoreOutcome,
  type TraceFreshWatermarkSeed
} from "./audit-inquiry-trace-query-core.js";

type AnyRow = Record<string, any>;

export type TraceHandlerResult = { status: number; body: unknown; headers?: Record<string, string> };

type RequestLike = {
  query: Record<string, any>;
  lucyAdmin?: unknown;
  signal?: AbortSignal;
};

// ─── Token: HMAC-signed scalar payload, monotonic TTL, subject/filter/boot ──

const TOKEN_SECRET = randomBytes(32);
const TOKEN_SEPARATOR = ".";

function monoNow(): number {
  return Math.floor(performance.now());
}

type TokenPayload = {
  s: number;
  v: TraceReadView;
  fh: string;
  sh: string;
  b: string;
  e: number;
  mc: number;
  mi: number;
  ma: number;
  ml: number;
  sc: number;
  lr: number;
  mg: number;
  an: string;
  ia: string;
  ea: string;
};

function signPayload(b64: string): string {
  return createHmac("sha256", TOKEN_SECRET).update(b64).digest("base64url");
}

function encodeToken(payload: TokenPayload): string {
  const b64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${b64}${TOKEN_SEPARATOR}${signPayload(b64)}`;
}

type DecodedToken =
  | { ok: true; payload: TokenPayload }
  | { ok: false; code: string };

function decodeToken(raw: unknown): DecodedToken {
  if (typeof raw !== "string" || raw.length === 0) {
    return { ok: false, code: TRACE_ERROR_CODES.TOKEN_INVALID };
  }
  if (Buffer.byteLength(raw, "utf8") > TRACE_READ_TOKEN_MAX_BYTES || /[^\x20-\x7e]/.test(raw)) {
    return { ok: false, code: TRACE_ERROR_CODES.TOKEN_INVALID };
  }
  const sep = raw.lastIndexOf(TOKEN_SEPARATOR);
  if (sep <= 0 || sep === raw.length - 1) return { ok: false, code: TRACE_ERROR_CODES.TOKEN_INVALID };
  const b64 = raw.slice(0, sep);
  const sig = raw.slice(sep + 1);
  const expected = signPayload(b64);
  if (sig.length !== expected.length) return { ok: false, code: TRACE_ERROR_CODES.TOKEN_INVALID };
  try {
    const a = Buffer.from(sig, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return { ok: false, code: TRACE_ERROR_CODES.TOKEN_INVALID };
    }
    const parsed = JSON.parse(Buffer.from(b64, "base64url").toString("utf8")) as TokenPayload;
    if (!parsed || parsed.s !== TRACE_READ_SCHEMA_VERSION) {
      return { ok: false, code: TRACE_ERROR_CODES.TOKEN_INVALID };
    }
    return { ok: true, payload: parsed };
  } catch {
    return { ok: false, code: TRACE_ERROR_CODES.TOKEN_INVALID };
  }
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

// ─── Canonical filters ──────────────────────────────────────────────────────

const FILTER_PASSTHROUGH_KEYS = [
  "user",
  "tokenHashPrefix",
  "tool",
  "toolMode",
  "outcome",
  "primaryStatus",
  "tableSearch",
  "sessionId",
  "turnId",
  "eventId",
  "key",
  "platform",
  "callSource",
  "accessGrade",
  "clientIp",
  "deviceName",
  "source",
  "q",
  "inquiryKind",
  "lookbackHours",
  "hours"
] as const;

function readOptionalString(query: Record<string, any>, key: string): string | undefined {
  const raw = query[key];
  if (raw === undefined || raw === null) return undefined;
  const text = Array.isArray(raw) ? String(raw[0] ?? "") : String(raw);
  return text.length > 0 ? text : undefined;
}

function parseIsoOrUndefined(raw: string | undefined): { ok: true; value: string | undefined } | { ok: false } {
  if (raw === undefined) return { ok: true, value: undefined };
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return { ok: false };
  return { ok: true, value: date.toISOString() };
}


function oneOf<T extends string>(value: string | undefined, allowed: readonly T[]): T | undefined | "invalid" {
  if (value === undefined) return undefined;
  return (allowed as readonly string[]).includes(value) ? (value as T) : "invalid";
}

type CanonicalResult = { ok: true; filters: CanonicalFilters } | { ok: false };

function buildCanonicalFilters(
  view: TraceReadView,
  query: Record<string, any>,
  options: { asOfMs: number | null; fresh: boolean }
): CanonicalResult {
  const filters: CanonicalFilters = {
    since: null,
    until: null,
    accessClass: view === "turns" ? "interactive" : "all"
  };

  // REQ-0378 F05 / S5 — validate tool / toolMode / channel before anything else.
  const parsedTool = parseToolModeQuery(
    query.tool,
    query.toolMode,
    query.includeAuthFailures,
    query.channel
  );
  if (!parsedTool.ok) return { ok: false };

  for (const key of FILTER_PASSTHROUGH_KEYS) {
    const value = readOptionalString(query, key);
    if (value !== undefined) filters[key] = value;
  }
  const includeProtocolRaw = readOptionalString(query, "includeProtocol");
  if (includeProtocolRaw !== undefined) filters.includeProtocol = includeProtocolRaw;
  const includeAuthFailuresRaw = readOptionalString(query, "includeAuthFailures");
  if (includeAuthFailuresRaw !== undefined) filters.includeAuthFailures = includeAuthFailuresRaw;
  const monitorSnapshotRaw = readOptionalString(query, "monitorSnapshot");
  if (monitorSnapshotRaw !== undefined) filters.monitorSnapshot = monitorSnapshotRaw;

  if (parsedTool.active) {
    filters.tool = parsedTool.input;
    if (parsedTool.explicitMode) {
      filters.toolMode = parsedTool.mode;
      // R2-04 — explicit tool modes always exclude standalone 401 rows.
      filters.includeAuthFailures = "0";
    } else {
      delete filters.toolMode;
    }
  } else {
    delete filters.tool;
    delete filters.toolMode;
  }
  // S5 — bind/echo the explicit channel only; omitting it keeps legacy hashes.
  if (parsedTool.channel !== null) {
    filters.channel = parsedTool.channel;
  } else {
    delete filters.channel;
  }

  const sinceParsed = parseIsoOrUndefined(readOptionalString(query, "since"));
  if (!sinceParsed.ok) return { ok: false };
  const untilParsed = parseIsoOrUndefined(readOptionalString(query, "until"));
  if (!untilParsed.ok) return { ok: false };

  if (sinceParsed.value !== undefined) {
    filters.since = sinceParsed.value;
  } else if (options.fresh && options.asOfMs !== null) {
    filters.since = view === "turns"
      ? new Date(options.asOfMs - parseHoursWindow(readOptionalString(query, "hours")) * 3_600_000).toISOString()
      : null;
  }
  if (untilParsed.value !== undefined) {
    filters.until = untilParsed.value;
  } else if (options.fresh && options.asOfMs !== null) {
    filters.until = new Date(options.asOfMs).toISOString();
  }

  const accessClass = oneOf(readOptionalString(query, "accessClass"), ["all", ...TRACE_ACCESS_CLASS_VALUES]);
  if (accessClass === "invalid") return { ok: false };
  if (accessClass !== undefined) filters.accessClass = accessClass as TraceAccessClassFilter;

  const shape = oneOf(readOptionalString(query, "shape"), ["fail_then_ok", "all_failed", "budget_stop", "truncated_delivery"]);
  if (shape === "invalid") return { ok: false };
  if (shape !== undefined) {
    if (view !== "turns") return { ok: false };
    filters.shape = shape;
  }
  const questionState = oneOf(readOptionalString(query, "questionState"), TRACE_QUESTION_STATE_VALUES);
  if (questionState === "invalid") return { ok: false };
  if (questionState !== undefined) filters.questionState = questionState;

  const truncated = oneOf(readOptionalString(query, "truncated"), TRACE_TRUNCATED_VALUES);
  if (truncated === "invalid") return { ok: false };
  if (truncated !== undefined) filters.truncated = truncated;

  const sqlSent = oneOf(readOptionalString(query, "sqlSent"), TRACE_SQL_SENT_VALUES);
  if (sqlSent === "invalid") return { ok: false };
  if (sqlSent !== undefined) filters.sqlSent = sqlSent;

  const sqlExec = oneOf(readOptionalString(query, "sqlExec"), TRACE_SQL_EXEC_VALUES);
  if (sqlExec === "invalid") return { ok: false };
  if (sqlExec !== undefined) filters.sqlExec = sqlExec;

  const deliveryState = oneOf(readOptionalString(query, "deliveryState"), TRACE_DELIVERY_STATE_VALUES);
  if (deliveryState === "invalid") return { ok: false };
  if (deliveryState !== undefined) filters.deliveryState = deliveryState;

  if (view === "calls") {
    // `shape` is an inquiry-only concept; reject when supplied to the calls list.
    if (readOptionalString(query, "shape") !== undefined) return { ok: false };
  }

  return { ok: true, filters };
}

function filterHashOf(view: TraceReadView, filters: CanonicalFilters): string {
  // REQ-0378 F05 — bind the tool mapping version into every read token so a
  // mapping change invalidates old cursors/tokens cleanly.
  return sha256Hex(
    stableStringify({ view, filters, toolMappingVersion: MCP_TOOL_MAPPING_VERSION })
  );
}

function parseNonNegativeInt(raw: unknown, fallback: number, max: number): number | null {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const text = String(raw).trim();
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < 0) return null;
  return Math.min(value, max);
}

function parsePositiveLimit(raw: unknown, fallback: number, max: number): number | null {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const text = String(raw).trim();
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value <= 0) return null;
  return Math.min(value, max);
}

// ─── Request subject / auth ─────────────────────────────────────────────────

function resolveSubject(request: RequestLike): { ok: true; subjectId: string } | { ok: false } {
  try {
    const actor = trustedActorFromRequest(request as never);
    return { ok: true, subjectId: observerBindingKeyOf(actor) };
  } catch {
    return { ok: false };
  }
}

function unauthorized(): TraceHandlerResult {
  return {
    status: 401,
    body: { ok: false, error: { code: "AUTH_REQUIRED", message: "请先登录", retryable: false } }
  };
}

function errorResult(
  status: number,
  code: string,
  message?: string,
  headers?: Record<string, string>
): TraceHandlerResult {
  return {
    status,
    body: traceErrorBody(code, message ? { message } : undefined),
    ...(headers ? { headers } : {})
  };
}

const okBody = (data: unknown) => ({ ok: true, data });

const MONITOR_SNAPSHOT_ERROR_CODE = "MONITOR_SNAPSHOT_EXPIRED";

function monitorSnapshotExpiredResult(): TraceHandlerResult {
  return {
    status: 409,
    body: traceErrorBody(MONITOR_SNAPSHOT_ERROR_CODE, {
      message: "调用监控快照已失效，请返回调用监控重新查询",
      retryable: true
    })
  };
}

type RawMonitorSnapshot =
  | { present: false }
  | { present: true; ok: false }
  | { present: true; ok: true; token: string; payload: MonitorSnapshotPayload };

function readRawMonitorSnapshot(query: Record<string, any>): RawMonitorSnapshot {
  if (!query || !Object.prototype.hasOwnProperty.call(query, "monitorSnapshot")) {
    return { present: false };
  }
  const raw = query.monitorSnapshot;
  if (typeof raw !== "string" || raw.length === 0) return { present: true, ok: false };
  const verified = verifyMonitorSnapshotRef(raw);
  if (!verified.ok) return { present: true, ok: false };
  return { present: true, ok: true, token: raw, payload: verified.payload };
}

function monitorCanonicalFiltersMatch(
  filters: CanonicalFilters,
  payload: MonitorSnapshotPayload,
  token: string
): boolean {
  // The Audit page always echoes `includeProtocol=false` for the calls tab;
  // it is the ranking default scope and never changes the monitored set.
  const normalized: Record<string, unknown> = { ...filters };
  if (normalized.includeProtocol === "false" || normalized.includeProtocol === false) {
    delete normalized.includeProtocol;
  }
  const expected: CanonicalFilters = {
    since: payload.since,
    until: payload.until,
    accessClass: "all",
    tool: payload.tool,
    toolMode: payload.toolMode,
    includeAuthFailures: "0",
    channel: "mcp",
    monitorSnapshot: token
  };
  return stableStringify(normalized) === stableStringify(expected);
}

// ─── Schema / adapter helpers ───────────────────────────────────────────────

export function traceSchemaMode(query: Record<string, any>): "legacy" | "trace" | "unsupported" {
  if (!query || !Object.prototype.hasOwnProperty.call(query, "traceSchema")) return "legacy";
  return String(query.traceSchema) === "1" ? "trace" : "unsupported";
}

export function traceSchemaUnsupportedResult(): TraceHandlerResult {
  return errorResult(400, TRACE_ERROR_CODES.SCHEMA_UNSUPPORTED);
}

// ─── Watermark capture / verification ───────────────────────────────────────

type CapturedInputs = {
  store: SecurityStore | null;
  securityDbPath: string | null;
  liveOperationIds: ReadonlySet<string>;
  asOfMs: number;
  asOfIso: string;
  expiresMonoMs: number;
  issuedAt: string;
  expiresAt: string;
  maxLedgerSeq: number;
  bootId: string;
  liveReadSeq: number;
};

async function captureFreshInputs(): Promise<{ ok: true; inputs: CapturedInputs } | { ok: false; result: TraceHandlerResult }> {
  if (!isTraceReadOwnerAdapterReady()) {
    return { ok: false, result: errorResult(503, TRACE_ERROR_CODES.READ_UNAVAILABLE) };
  }
  let store: SecurityStore | null = null;
  if (await securityStoreExists()) {
    const opened = await getSecurityStore();
    if (!opened.ok) return { ok: false, result: errorResult(503, TRACE_ERROR_CODES.READ_UNAVAILABLE) };
    store = opened.value;
  }
  const securityDbPath = store ? await securityStorePath() : null;
  // Synchronous, await-free capture segment: boot, asOfNow, monotonic deadline,
  // liveReadSeq and maxLedgerSeq are frozen together.
  const snapshot = captureIngressLiveSnapshot();
  const asOfMs = Date.now();
  const maxLedgerSeqResult = store ? store.maxEventSeq() : ({ ok: true, value: 0 } as const);
  if (!maxLedgerSeqResult.ok) {
    return { ok: false, result: errorResult(503, TRACE_ERROR_CODES.READ_UNAVAILABLE) };
  }
  const liveAt = readLiveOperationIdsAt(snapshot.liveReadSeq);
  if (!liveAt.ok) return { ok: false, result: errorResult(409, TRACE_ERROR_CODES.VIEW_INVALIDATED) };
  const asOfIso = new Date(asOfMs).toISOString();
  return {
    ok: true,
    inputs: {
      store,
      securityDbPath,
      liveOperationIds: liveAt.operationIds,
      asOfMs,
      asOfIso,
      expiresMonoMs: monoNow() + TRACE_READ_TOKEN_TTL_MS,
      issuedAt: asOfIso,
      expiresAt: new Date(asOfMs + TRACE_READ_TOKEN_TTL_MS).toISOString(),
      maxLedgerSeq: maxLedgerSeqResult.value,
      bootId: snapshot.bootId,
      liveReadSeq: snapshot.liveReadSeq
    }
  };
}

type TokenContext = {
  payload: TokenPayload;
  token: string;
  store: SecurityStore | null;
  securityDbPath: string | null;
  liveOperationIds: ReadonlySet<string>;
  asOfMs: number;
  asOfIso: string;
};

async function verifyTokenContext(
  view: TraceReadView,
  query: Record<string, any>,
  subjectId: string
): Promise<{ ok: true; ctx: TokenContext } | { ok: false; result: TraceHandlerResult }> {
  if (!isTraceReadOwnerAdapterReady()) {
    return { ok: false, result: errorResult(503, TRACE_ERROR_CODES.READ_UNAVAILABLE) };
  }
  const decoded = decodeToken(query.readToken);
  if (!decoded.ok) return { ok: false, result: errorResult(400, decoded.code) };
  const payload = decoded.payload;
  if (payload.v !== view) {
    return { ok: false, result: errorResult(400, TRACE_ERROR_CODES.TOKEN_INVALID) };
  }
  if (payload.sh !== subjectHashOf(subjectId)) {
    return { ok: false, result: errorResult(403, TRACE_ERROR_CODES.TOKEN_SUBJECT_MISMATCH) };
  }
  const snapshot = captureIngressLiveSnapshot();
  if (payload.b !== snapshot.bootId || monoNow() >= payload.e) {
    return { ok: false, result: errorResult(409, TRACE_ERROR_CODES.VIEW_EXPIRED) };
  }
  const canonical = buildCanonicalFilters(view, query, { asOfMs: null, fresh: false });
  if (!canonical.ok) return { ok: false, result: errorResult(400, TRACE_ERROR_CODES.QUERY_INVALID) };
  if (filterHashOf(view, canonical.filters) !== payload.fh) {
    return { ok: false, result: errorResult(400, TRACE_ERROR_CODES.TOKEN_INVALID) };
  }
  const liveAt = readLiveOperationIdsAt(payload.lr);
  if (!liveAt.ok) return { ok: false, result: errorResult(409, TRACE_ERROR_CODES.VIEW_INVALIDATED) };
  let store: SecurityStore | null = null;
  if (await securityStoreExists()) {
    const opened = await getSecurityStore();
    if (!opened.ok) return { ok: false, result: errorResult(503, TRACE_ERROR_CODES.READ_UNAVAILABLE) };
    store = opened.value;
  }
  const securityDbPath = store ? await securityStorePath() : null;
  return {
    ok: true,
    ctx: {
      payload,
      token: String(query.readToken),
      store,
      securityDbPath,
      liveOperationIds: liveAt.operationIds,
      asOfMs: Date.parse(payload.an),
      asOfIso: payload.an
    }
  };
}

type ReadScope = {
  view: TraceReadView;
  filters: CanonicalFilters;
  filterHash: string;
  watermark: TraceReadWatermark;
  token: string;
  subjectId: string;
  store: SecurityStore | null;
  securityDbPath: string | null;
  liveOperationIds: ReadonlySet<string>;
  asOfMs: number;
  asOfIso: string;
  expiresMono?: number;
  /** REQ-0397 — verified call-monitor snapshot selection for exact drilldown. */
  monitorSnapshot?: MonitorSnapshotSelection;
  monitorSnapshotExpiresAt?: number;
};

function buildTokenPayload(scope: Omit<ReadScope, "token">): TokenPayload {
  const w = scope.watermark;
  return {
    s: TRACE_READ_SCHEMA_VERSION,
    v: scope.view,
    fh: scope.filterHash,
    sh: subjectHashOf(scope.subjectId),
    b: w.bootId,
    e: 0,
    mc: w.maxCallId,
    mi: w.maxInquiryNo,
    ma: w.maxAuthFailureId,
    ml: w.maxLedgerSeq,
    sc: w.sopCursor,
    lr: w.liveReadSeq,
    mg: w.membershipGeneration,
    an: w.asOfNow,
    ia: w.issuedAt,
    ea: w.expiresAt
  };
}


/** Post-read guard: the bounded live history must still cover `liveReadSeq`. */
function liveFloorStillCovers(liveReadSeq: number): boolean {
  return readLiveOperationIdsAt(liveReadSeq).ok;
}

function readerFromStore(store: SecurityStore | null): ReadonlySecurityReader | null {
  if (!store) return null;
  return {
    firstSeqByOperations(operationIds) {
      const result = store.firstSeqByOperations(operationIds);
      if (!result.ok) throw new TraceUnavailableError("first_seq_failed");
      return result.value;
    },
    listEventsByOperationsAt(operationIds, maxSeq) {
      const result = store.listEventsByOperationsAt(operationIds, maxSeq);
      if (!result.ok) throw new TraceUnavailableError("events_failed");
      return result.value;
    },
    projectionStatus(auditDb) {
      return projectionStatus(store, auditDb);
    }
  };
}

function readWriteHealthFailures(): number | null {
  try {
    return readAuditWriteHealth().recentFailures.total;
  } catch {
    return null;
  }
}

// ─── Filters and facets ─────────────────────────────────────────────────────

type ScopePreparation =
  | { ok: true; scope: ReadScope; fresh: boolean; pendingTokenFields?: { expiresMonoMs: number; subjectId: string } }
  | { ok: false; result: TraceHandlerResult };

function watermarkFromPayload(payload: TokenPayload): TraceReadWatermark {
  return {
    maxCallId: payload.mc,
    maxInquiryNo: payload.mi,
    maxAuthFailureId: payload.ma,
    maxLedgerSeq: payload.ml,
    sopCursor: payload.sc,
    asOfNow: payload.an,
    liveReadSeq: payload.lr,
    membershipGeneration: payload.mg,
    bootId: payload.b,
    issuedAt: payload.ia,
    expiresAt: payload.ea
  };
}

/**
 * Shared preparation for list/facets. For a fresh read we capture the live and
 * ledger bounds synchronously, then the caller opens one short audit read
 * transaction that observes the audit bounds and membership generation. For a
 * token read we verify signature/subject/boot/TTL/filter binding and history
 * floor; the audit transaction re-checks the generation.
 */
async function prepareReadScope(args: {
  view: TraceReadView;
  query: Record<string, any>;
  subjectId: string;
  hasToken: boolean;
}): Promise<ScopePreparation> {
  const { view, query, subjectId, hasToken } = args;
  // REQ-0397 — a monitor snapshot entry is validated before any token check so
  // tampered windows/params always surface as MONITOR_SNAPSHOT_EXPIRED.
  const monitorRaw = readRawMonitorSnapshot(query);
  let monitorPayload: MonitorSnapshotPayload | null = null;
  let monitorToken: string | null = null;
  if (monitorRaw.present) {
    if (view !== "calls" || !monitorRaw.ok) {
      return { ok: false, result: monitorSnapshotExpiredResult() };
    }
    if (monitorRaw.payload.sh !== subjectHashOf(subjectId)) {
      return { ok: false, result: errorResult(403, TRACE_ERROR_CODES.TOKEN_SUBJECT_MISMATCH) };
    }
    const earlyCanonical = buildCanonicalFilters(view, query, { asOfMs: null, fresh: false });
    if (!earlyCanonical.ok) {
      return { ok: false, result: errorResult(400, TRACE_ERROR_CODES.QUERY_INVALID) };
    }
    const earlyFilters: CanonicalFilters = {
      ...earlyCanonical.filters,
      monitorSnapshot: monitorRaw.token
    };
    if (!monitorCanonicalFiltersMatch(earlyFilters, monitorRaw.payload, monitorRaw.token)) {
      return { ok: false, result: monitorSnapshotExpiredResult() };
    }
    monitorPayload = monitorRaw.payload;
    monitorToken = monitorRaw.token;
  }
  if (!hasToken) {
    const captured = await captureFreshInputs();
    if (!captured.ok) return captured;
    const canonical = buildCanonicalFilters(view, query, { asOfMs: captured.inputs.asOfMs, fresh: true });
    if (!canonical.ok) return { ok: false, result: errorResult(400, TRACE_ERROR_CODES.QUERY_INVALID) };
    if (monitorPayload && monitorToken) {
      canonical.filters.monitorSnapshot = monitorToken;
      if (!monitorCanonicalFiltersMatch(canonical.filters, monitorPayload, monitorToken)) {
        return { ok: false, result: monitorSnapshotExpiredResult() };
      }
    }
    const filterHash = filterHashOf(view, canonical.filters);
    // The watermark audit fields are filled inside the caller's transaction.
    const placeholder: TraceReadWatermark = {
      maxCallId: monitorPayload ? monitorPayload.maxAccessLogId : 0,
      maxInquiryNo: 0,
      maxAuthFailureId: 0,
      maxLedgerSeq: captured.inputs.maxLedgerSeq,
      sopCursor: 0,
      asOfNow: captured.inputs.asOfIso,
      liveReadSeq: captured.inputs.liveReadSeq,
      membershipGeneration: monitorPayload ? monitorPayload.mg : 0,
      bootId: captured.inputs.bootId,
      issuedAt: captured.inputs.issuedAt,
      expiresAt: captured.inputs.expiresAt
    };
    return {
      ok: true,
      fresh: true,
      scope: {
        view,
        filters: canonical.filters,
        filterHash,
        watermark: placeholder,
        token: "",
        subjectId,
        store: captured.inputs.store,
        securityDbPath: captured.inputs.securityDbPath,
        liveOperationIds: captured.inputs.liveOperationIds,
        asOfMs: captured.inputs.asOfMs,
        asOfIso: captured.inputs.asOfIso,
        ...(monitorPayload && monitorToken
          ? {
              monitorSnapshot: monitorSnapshotSelectionOf(monitorPayload),
              monitorSnapshotExpiresAt: monitorPayload.exp
            }
          : {})
      },
      pendingTokenFields: { expiresMonoMs: captured.inputs.expiresMonoMs, subjectId }
    };
  }

  const verified = await verifyTokenContext(view, query, subjectId);
  if (!verified.ok) return verified;
  const ctx = verified.ctx;
  const canonical = buildCanonicalFilters(view, query, { asOfMs: null, fresh: false });
  if (!canonical.ok) return { ok: false, result: errorResult(400, TRACE_ERROR_CODES.QUERY_INVALID) };
  if (monitorPayload && monitorToken) {
    canonical.filters.monitorSnapshot = monitorToken;
    if (!monitorCanonicalFiltersMatch(canonical.filters, monitorPayload, monitorToken)) {
      return { ok: false, result: monitorSnapshotExpiredResult() };
    }
  }
  const watermark = watermarkFromPayload(ctx.payload);
  if (monitorPayload && watermark.maxCallId !== monitorPayload.maxAccessLogId) {
    return { ok: false, result: monitorSnapshotExpiredResult() };
  }
  return {
    ok: true,
    fresh: false,
    scope: {
      view,
      filters: canonical.filters,
      filterHash: ctx.payload.fh,
      watermark,
      token: ctx.token,
      subjectId,
      store: ctx.store,
      securityDbPath: ctx.securityDbPath,
      liveOperationIds: ctx.liveOperationIds,
      asOfMs: ctx.asOfMs,
      asOfIso: ctx.asOfIso,
      expiresMono: ctx.payload.e,
      ...(monitorPayload && monitorToken
        ? {
            monitorSnapshot: monitorSnapshotSelectionOf(monitorPayload),
            monitorSnapshotExpiresAt: monitorPayload.exp
          }
        : {})
    }
  };
}

/**
 * REQ-0378 F05 / S5 — filtered CSV exports reuse the same readToken contract
 * as list continuation pages: subject, boot/TTL, canonical filters (mode,
 * input, mapping version and every other filter) and watermark are verified
 * before any row is exported.
 */
export type TraceExportReadScope = ReadScope;

export async function prepareTraceExportReadScope(args: {
  view: TraceReadView;
  query: Record<string, any>;
  request: RequestLike;
}): Promise<
  | {
      ok: true;
      scope: TraceExportReadScope;
      subjectId: string;
      reader: ReadonlySecurityReader | null;
    }
  | { ok: false; result: TraceHandlerResult }
> {
  const subject = resolveSubject(args.request);
  if (!subject.ok) return { ok: false, result: unauthorized() };
  const rawToken = args.query.readToken;
  if (rawToken === undefined || rawToken === null || String(rawToken).length === 0) {
    return { ok: false, result: errorResult(400, TRACE_ERROR_CODES.TOKEN_INVALID) };
  }
  const prepared = await prepareReadScope({
    view: args.view,
    query: args.query,
    subjectId: subject.subjectId,
    hasToken: true
  });
  if (!prepared.ok) return prepared;
  if (prepared.fresh) {
    return { ok: false, result: errorResult(400, TRACE_ERROR_CODES.TOKEN_INVALID) };
  }
  const scope = prepared.scope;
  const stateError = verifyTraceExportScopeState(scope);
  if (stateError) return { ok: false, result: stateError };
  return {
    ok: true,
    scope,
    subjectId: subject.subjectId,
    reader: readerFromStore(scope.store)
  };
}

/** Re-check expiry / history floor / membership generation before each export read. */
export function verifyTraceExportScopeState(
  scope: Pick<TraceExportReadScope, "watermark" | "expiresMono" | "liveOperationIds"> & {
    monitorSnapshotExpiresAt?: number;
  },
  database?: Database.Database
): TraceHandlerResult | null {
  if (!liveFloorStillCovers(scope.watermark.liveReadSeq)) {
    return errorResult(409, TRACE_ERROR_CODES.VIEW_INVALIDATED);
  }
  if (scope.expiresMono !== undefined && monoNow() >= scope.expiresMono) {
    return errorResult(409, TRACE_ERROR_CODES.VIEW_EXPIRED);
  }
  if (scope.monitorSnapshotExpiresAt !== undefined && Date.now() > scope.monitorSnapshotExpiresAt) {
    return monitorSnapshotExpiredResult();
  }
  if (database && readMembershipGeneration(database) !== scope.watermark.membershipGeneration) {
    return errorResult(409, TRACE_ERROR_CODES.VIEW_INVALIDATED);
  }
  return null;
}

export { traceSubjectHashOf };

// Bound export continuation cursor envelope (HMAC-signed with the same
// per-process secret as read tokens; distinct prefix so legacy base64url
// position cursors remain distinguishable).
const TRACE_EXPORT_ENVELOPE_PREFIX = "eur1.";
const TRACE_EXPORT_ENVELOPE_MAX_BYTES = 8_192;

export function signTraceExportEnvelope(payload: unknown): string {
  const b64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${TRACE_EXPORT_ENVELOPE_PREFIX}${b64}${TOKEN_SEPARATOR}${signPayload(b64)}`;
}

export function verifyTraceExportEnvelope(
  raw: unknown
): { ok: true; payload: any } | { ok: false } {
  if (typeof raw !== "string" || raw.length === 0) return { ok: false };
  if (
    Buffer.byteLength(raw, "utf8") > TRACE_EXPORT_ENVELOPE_MAX_BYTES ||
    /[^\x20-\x7e]/.test(raw)
  ) {
    return { ok: false };
  }
  if (!raw.startsWith(TRACE_EXPORT_ENVELOPE_PREFIX)) return { ok: false };
  const rest = raw.slice(TRACE_EXPORT_ENVELOPE_PREFIX.length);
  const sep = rest.lastIndexOf(TOKEN_SEPARATOR);
  if (sep <= 0 || sep === rest.length - 1) return { ok: false };
  const b64 = rest.slice(0, sep);
  const sig = rest.slice(sep + 1);
  const expected = signPayload(b64);
  if (sig.length !== expected.length) return { ok: false };
  try {
    const a = Buffer.from(sig, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false };
    const payload = JSON.parse(Buffer.from(b64, "base64url").toString("utf8"));
    if (!payload || typeof payload !== "object") return { ok: false };
    return { ok: true, payload };
  } catch {
    return { ok: false };
  }
}

// ─── Turns list handler ─────────────────────────────────────────────────────

export async function handleTraceTurnDetail(input: {
  query: Record<string, any>;
  params: { turnId: string };
  database: Database.Database;
  request: RequestLike;
}): Promise<TraceHandlerResult> {
  const { query, params, database, request } = input;
  const subject = resolveSubject(request);
  if (!subject.ok) return unauthorized();
  if (Object.prototype.hasOwnProperty.call(query, "readToken")) {
    return errorResult(400, TRACE_ERROR_CODES.QUERY_INVALID);
  }
  const stepLimit = parsePositiveLimit(query.stepLimit, 50, 100);
  const stepOffset = parseNonNegativeInt(query.stepOffset, 0, Number.MAX_SAFE_INTEGER);
  const nextLimit = parsePositiveLimit(query.nextLimit, 20, 100);
  const nextOffset = parseNonNegativeInt(query.nextOffset, 0, Number.MAX_SAFE_INTEGER);
  if (stepLimit === null || stepOffset === null || nextLimit === null || nextOffset === null) {
    return errorResult(400, TRACE_ERROR_CODES.QUERY_INVALID);
  }
  const hoursRaw = query.hours;
  const windowHours = hoursRaw === "1" || hoursRaw === "24" || hoursRaw === "720" ? Number(hoursRaw) : 168;

  const captured = await captureFreshInputs();
  if (!captured.ok) return captured.result;
  const inputs = captured.inputs;
  const reader = readerFromStore(inputs.store);

  try {
    const computed = database.transaction(() => {
      const maxCallId = readMaxId(database, "access_log");
      const maxInquiryNo = readMaxInquiryNo(database);
      const maxAuthFailureId = readMaxId(database, "auth_failure_log");
      const sopCursor = readSopCursor(database);
      const membershipGeneration = readMembershipGeneration(database);
      const watermark = buildWatermarkFromFresh({
        maxCallId,
        maxInquiryNo,
        maxAuthFailureId,
        sopCursor,
        membershipGeneration,
        maxLedgerSeq: inputs.maxLedgerSeq,
        bootId: inputs.bootId,
        liveReadSeq: inputs.liveReadSeq,
        asOfIso: inputs.asOfIso,
        issuedAt: inputs.issuedAt,
        expiresAt: inputs.expiresAt
      });

      const key = resolveCorrelationKeyReadOnly(database, params.turnId);
      if (!key) {
        throw Object.assign(new Error("record_not_found"), { __traceNotFound: true });
      }
      const reportedRow = tableExists(database, "conversation_turns")
        ? (database.prepare("SELECT * FROM conversation_turns WHERE turn_id = ?").get(key) as AnyRow | undefined)
        : undefined;
      const inferredRow = !reportedRow && tableExists(database, "inferred_turns")
        ? (database.prepare("SELECT * FROM inferred_turns WHERE inferred_turn_id = ?").get(key) as AnyRow | undefined)
        : undefined;
      const source: "reported" | "inferred" | null = reportedRow ? "reported" : inferredRow ? "inferred" : null;
      if (!source) throw Object.assign(new Error("record_not_found"), { __traceNotFound: true });

      const callRows = source === "reported"
        ? (database
            .prepare("SELECT * FROM access_log WHERE lucy_turn_id = ? AND id <= ? ORDER BY ts ASC, id ASC")
            .all(key, watermark.maxCallId) as AnyRow[])
        : (database
            .prepare(
              `SELECT al.* FROM inferred_turn_access_logs ital
                 JOIN access_log al ON al.id = ital.access_log_id
                WHERE ital.inferred_turn_id = ? AND al.id <= ?
                ORDER BY al.ts ASC, al.id ASC`
            )
            .all(key, watermark.maxCallId) as AnyRow[]);

      const questionState = source === "reported"
        ? effectiveQuestionStateOfRow(reportedRow!)
        : inferredQuestionState(inferredRow!);
      const evaluator = preparedDeliveryEvaluator({
        database,
        reader,
        operationIds: callRows.map((row) => (typeof row.operation_id === "string" ? row.operation_id : "")).filter(Boolean),
        watermark,
        asOfMs: Date.parse(inputs.asOfIso),
        liveOperationIds: inputs.liveOperationIds
      });
      const lites: CallLite[] = [];
      const boundedRows: AnyRow[] = [];
      for (const row of callRows) {
        const lite = buildCallLite(row, evaluator, questionState);
        if (lite.delivery.futureOnly) continue;
        lites.push(lite);
        boundedRows.push(row);
      }

      const stepsTotal = lites.length;
      const stepsSliceStart = Math.min(stepOffset, stepsTotal);
      const stepsSlice = lites.slice(stepsSliceStart, stepsSliceStart + stepLimit);
      const stepsRows = boundedRows.slice(stepsSliceStart, stepsSliceStart + stepLimit);

      // Legacy detail fields
      const p95Ms = p95LatencyMs(database, windowHours, inputs.asOfMs);
      const accessLogIds = stepsSlice.map((lite) => lite.id);
      const connectionByLogId = new Map<number, string>();
      if (accessLogIds.length > 0) {
        const connRows = database
          .prepare(
            `SELECT access_log_id, connection_id FROM access_log_sources
              WHERE access_log_id IN (SELECT value FROM json_each(?)) AND connection_id IS NOT NULL`
          )
          .all(JSON.stringify(accessLogIds)) as AnyRow[];
        for (const row of connRows) {
          const id = Number(row.access_log_id);
          if (!connectionByLogId.has(id)) connectionByLogId.set(id, String(row.connection_id));
        }
      }
      const accessLogs = stepsSlice.map((lite, index) => {
        const row = stepsRows[index]!;
        return mapDetailCallLog(row, lite, p95Ms, connectionByLogId.get(Number(row.id)), inputs.asOfIso);
      });

      const questionStateForBlock: TraceQuestionState = questionState;
      let questionBlock: TraceTurnDetailBlock["question"];
      if (source === "reported") {
        const row = reportedRow!;
        const truncatedRaw = row.question_truncated;
        questionBlock = {
          state: questionStateForBlock,
          text: questionStateForBlock === "reported" && typeof row.question_text === "string" ? row.question_text : null,
          capturePath: row.capture_path === "begin" || row.capture_path === "param" ? row.capture_path : null,
          truncated: truncatedRaw == null ? null : Number(truncatedRaw) === 1,
          originalCodePointLength: row.question_original_length == null ? null : Number(row.question_original_length)
        };
      } else {
        questionBlock = {
          state: "unreported",
          text: null,
          capturePath: null,
          truncated: null,
          originalCodePointLength: null
        };
      }

      // Previous / next references
      let previous: TraceInquiryReference | null = null;
      if (source === "reported") {
        const row = reportedRow!;
        const prevId = typeof row.prev_inquiry_id === "string" && row.prev_inquiry_id ? row.prev_inquiry_id : null;
        const prevNo = row.prev_inquiry_no == null ? null : Number(row.prev_inquiry_no);
        if (prevId !== null || prevNo !== null) {
          const prevExists = prevId !== null
            ? (tableExists(database, "conversation_turns")
                && database.prepare("SELECT 1 FROM conversation_turns WHERE turn_id = ?").get(prevId) !== undefined)
              || (tableExists(database, "inferred_turns")
                && database.prepare("SELECT 1 FROM inferred_turns WHERE inferred_turn_id = ?").get(prevId) !== undefined)
            : false;
          const relationRaw = typeof row.relation === "string" ? row.relation : "";
          const relation: TraceInquiryReference["relation"] =
            relationRaw === "new" || relationRaw === "follow_up" || relationRaw === "unspecified"
              ? relationRaw
              : "unspecified";
          previous = {
            correlationKey: prevExists ? prevId : null,
            inquiryNo: prevNo ?? (prevId ? lookupInquiryNoReadOnly(database, prevId) : null),
            relation,
            expired: !prevExists
          };
        }
      }

      let nextRefs: TraceInquiryReference[] = [];
      let nextTotal = 0;
      if (tableExists(database, "conversation_turns")) {
        const countRow = database
          .prepare(
            `SELECT COUNT(*) AS c FROM conversation_turns
              WHERE (prev_inquiry_id = ? OR follow_up_of = ?)
                AND (inquiry_no IS NULL OR inquiry_no <= ?)`
          )
          .get(key, key, watermark.maxInquiryNo) as { c: number };
        nextTotal = Number(countRow?.c ?? 0);
        const rows = database
          .prepare(
            `SELECT turn_id, inquiry_no, relation FROM conversation_turns
              WHERE (prev_inquiry_id = ? OR follow_up_of = ?)
                AND (inquiry_no IS NULL OR inquiry_no <= ?)
              ORDER BY inquiry_no ASC, created_at ASC
              LIMIT ? OFFSET ?`
          )
          .all(key, key, watermark.maxInquiryNo, nextLimit, nextOffset) as AnyRow[];
        nextRefs = rows.map((row) => ({
          correlationKey: String(row.turn_id),
          inquiryNo: row.inquiry_no == null ? null : Number(row.inquiry_no),
          relation: row.relation === "follow_up" || row.relation === "new" || row.relation === "unspecified"
            ? row.relation
            : "unspecified",
          expired: false
        }));
      }

      const accessClass = turnAccessClassOf(
        source === "reported" && (reportedRow!.inquiry_base_access_class === "interactive" || reportedRow!.inquiry_base_access_class === "integration")
          ? reportedRow!.inquiry_base_access_class
          : (source === "inferred" && (inferredRow!.inquiry_base_access_class === "interactive" || inferredRow!.inquiry_base_access_class === "integration")
            ? inferredRow!.inquiry_base_access_class
            : null),
        lites
      );

      const stepsPage: TracePageInfo = {
        total: stepsTotal,
        limit: stepLimit,
        offset: stepOffset,
        hasMore: stepOffset + stepsSlice.length < stepsTotal
      };
      const nextPage: TracePageInfo = {
        total: nextTotal,
        limit: nextLimit,
        offset: nextOffset,
        hasMore: nextOffset + nextRefs.length < nextTotal
      };

      const sourceRows = tableExists(database, "access_log_sources") && lites.length > 0
        ? (database
            .prepare(
              `SELECT DISTINCT connection_id, schema_name, source_name, physical_table
                 FROM access_log_sources WHERE access_log_id IN (SELECT value FROM json_each(?))`
            )
            .all(JSON.stringify(lites.map((lite) => lite.id))) as AnyRow[])
        : [];
      const mappedSources = sourceRows.map((row) => ({
        connectionId: row.connection_id ?? undefined,
        schema: row.schema_name ?? undefined,
        sourceName: row.source_name ?? undefined,
        physicalTable: String(row.physical_table)
      }));
      const forbiddenTables: string[] = [];
      for (const lite of lites) {
        const reason = lite.row.decision_reason;
        if (typeof reason === "string" && reason.startsWith("table_forbidden:")) {
          const table = reason.slice("table_forbidden:".length).split(";")[0]?.trim();
          if (table && !forbiddenTables.includes(table)) forbiddenTables.push(table);
        }
      }

      const summaryRaw = source === "reported"
        ? (typeof reportedRow!.question_summary === "string" ? reportedRow!.question_summary : null)
        : (typeof inferredRow!.question_summary === "string" ? inferredRow!.question_summary : null);
      const identity = resolveDisplayedIdentity(callRows, {
        client: source === "reported" ? (reportedRow!.client ?? null) : (inferredRow!.client ?? null),
        questionSummary: summaryRaw
      });
      const summaryText = identity.questionSummary;
      const kind = inquiryKindOfTurn({
        source,
        questionSource: source === "reported" && typeof reportedRow!.question_source === "string" ? reportedRow!.question_source : null,
        questionSummary: summaryText
      });
      const trace: TraceTurnDetailBlock = {
        schema_version: 1,
        accessClass,
        resultShapes: computeResultShapes(lites),
        question: questionBlock,
        previous,
        next: nextRefs,
        stepsPage,
        nextPage,
        observedAt: inputs.asOfIso
      };
      const inquiryNo = lookupInquiryNoReadOnly(database, key) ?? undefined;

      if (source === "inferred") {
        const storedSources = safeParseJson(inferredRow!.source_summary);
        const baseSources = Array.isArray(storedSources)
          ? storedSources.filter(
              (entry): entry is { connectionId?: string; schema?: string; sourceName?: string; physicalTable: string } =>
                Boolean(entry) && typeof entry === "object" && typeof (entry as AnyRow).physicalTable === "string"
            )
          : [];
        const sources = mergeSourcesWithForbidden(baseSources, forbiddenTables);
        const toolSummary = safeParseJson(inferredRow!.tool_summary);
        const evidence = safeParseJson(inferredRow!.evidence_json);
        return {
          id: key,
          source,
          inquiryNo,
          correlationKey: key,
          inquiryKind: kind,
          userId: String(inferredRow!.user_id),
          client: identity.client ?? undefined,
          reportedClient: identity.reportedClient ?? undefined,
          reportedClientVersion: identity.reportedClientVersion ?? undefined,
          sessionId: (inferredRow!.session_id as string | null) ?? undefined,
          startedAt: String(inferredRow!.started_at),
          endedAt: String(inferredRow!.ended_at),
          callCount: Number(inferredRow!.call_count ?? callRows.length),
          businessCallCount: lites.filter((lite) => {
            const tablesValue = lite.row.tables;
            const hasTables = typeof tablesValue === "string" && tablesValue.trim() && tablesValue !== "null" && tablesValue !== "[]";
            const forbidden = typeof lite.row.decision_reason === "string" && lite.row.decision_reason.startsWith("table_forbidden:");
            return Boolean(hasTables || forbidden);
          }).length,
          linkedCallCount: lites.length,
          confidence: String(inferredRow!.confidence ?? "high"),
          tools: Array.isArray(toolSummary) ? toolSummary.map(String) : [...new Set(lites.map((lite) => lite.tool))],
          sources,
          questionSummary: summaryText,
          evidence: evidence ?? null,
          accessLogs,
          referenceLatency: { windowHours, p95Ms },
          trace
        };
      }

      return {
        id: key,
        source,
        inquiryNo,
        correlationKey: key,
        inquiryKind: kind,
        userId: String(reportedRow!.user_id),
        client: identity.client ?? undefined,
        reportedClient: identity.reportedClient ?? undefined,
        reportedClientVersion: identity.reportedClientVersion ?? undefined,
        sessionId: (reportedRow!.session_id as string | null) ?? undefined,
        questionSummary: summaryText,
        questionPreview: reportedRow!.question_preview ?? null,
        questionSource: reportedRow!.question_source ?? null,
        createdAt: String(reportedRow!.created_at),
        businessCallCount: lites.length,
        linkedCallCount: lites.length,
        accessLogs,
        sources: mappedSources,
        referenceLatency: { windowHours, p95Ms },
        trace
      };
    })();

    if (!liveFloorStillCovers(inputs.liveReadSeq)) {
      return errorResult(409, TRACE_ERROR_CODES.VIEW_INVALIDATED);
    }
    return { status: 200, body: okBody(computed) };
  } catch (error) {
    if ((error as { __traceNotFound?: boolean })?.__traceNotFound) {
      return errorResult(404, TRACE_ERROR_CODES.RECORD_NOT_FOUND);
    }
    if (error instanceof TraceUnavailableError) {
      return errorResult(503, TRACE_ERROR_CODES.READ_UNAVAILABLE);
    }
    throw error;
  }
}

// ─── REQ-0301 worker bridge + list/facets handlers ──────────────────────────

function databasePathOf(database: Database.Database): string {
  return (database as unknown as { name?: string }).name ?? "";
}

function isMemoryDatabase(database: Database.Database): boolean {
  return databasePathOf(database) === ":memory:";
}

function freshSeedOf(scope: ReadScope): TraceFreshWatermarkSeed {
  return {
    maxLedgerSeq: scope.watermark.maxLedgerSeq,
    bootId: scope.watermark.bootId,
    liveReadSeq: scope.watermark.liveReadSeq,
    asOfIso: scope.asOfIso,
    issuedAt: scope.watermark.issuedAt,
    expiresAt: scope.watermark.expiresAt
  };
}

function mapTraceCoreErrorOutcome(outcome: TraceCoreOutcome): TraceHandlerResult | null {
  if (outcome.kind === "ok") return null;
  if (outcome.kind === "window_too_large") {
    return { status: outcome.result.status, body: outcome.result.body };
  }
  if (outcome.kind === "view_invalidated") {
    return errorResult(409, TRACE_ERROR_CODES.VIEW_INVALIDATED);
  }
  if (outcome.kind === "record_not_found") {
    return errorResult(404, TRACE_ERROR_CODES.RECORD_NOT_FOUND);
  }
  if (outcome.kind === "monitor_snapshot_expired") {
    return monitorSnapshotExpiredResult();
  }
  return errorResult(503, TRACE_ERROR_CODES.READ_UNAVAILABLE);
}

// Distinguish admission pressure from a trace-worker timeout without exposing
// identity, filter, database paths or any query results in operational logs.
let nextPressureLog = 0;
function tracePressure(reason: string, snapshot?: Record<string, number>) {
  const now = performance.now();
  if (now < nextPressureLog) return;
  nextPressureLog = now + 5000;
  console.warn("[audit-trace-admission]", JSON.stringify({ reason, ...snapshot }));
}

async function runTraceCoreWithPermit(
  request: RequestLike,
  subjectId: string,
  workerInput: {
    auditDbPath: string;
    securityDbPath: string | null;
    kind: "turns" | "calls" | "facets";
    view: TraceReadView;
    filters: CanonicalFilters;
    watermark: TraceReadWatermark;
    fresh: boolean;
    freshSeed?: TraceFreshWatermarkSeed;
    liveOperationIds: string[];
    asOfMs: number;
    asOfIso: string;
    writeHealthFailures: number | null;
    inferredRebuild: unknown;
    token: string;
    limit?: number;
    offset?: number;
    wantsStep?: boolean;
    stepEventId?: number | null;
    facet?: string;
    maxRows?: number;
    monitorSnapshot?: MonitorSnapshotSelection;
  }
): Promise<{ ok: true; outcome: TraceCoreOutcome } | { ok: false; result: TraceHandlerResult }> {
  const deadline = performance.now() + 3000;
  let memoryDenied = false;
  try {
    const outcome = await submitHeavyWork({
      class: "audit_trace_read",
      identity: subjectId,
      deadlineMs: 3_000,
      signal: request.signal,
      run: async (ctx) => {
        // REQ-0289 F09: on-demand trace-read Worker shares the memory reserve table.
        const admission = await reserveTraceReader(deadline, ctx.signal);
        // During drain the scheduler may abort independently of the HTTP request.
        if (ctx.signal.aborted) {
          if (admission.ok) admission.release();
          throw Object.assign(new Error("audit trace read aborted"), { code: "HEAVY_WORK_ABORTED", statusCode: 499 });
        }
        if (!admission.ok) {
          memoryDenied = true;
          tracePressure(admission.reason, admission.snapshot);
          throw new WorkloadCapacityBusyError();
        }
        let handle: ReturnType<typeof spawnAuditTraceReadWorker>;
        try {
          if (performance.now() >= deadline) throw new WorkloadCapacityBusyError();
          handle = spawnAuditTraceReadWorker(workerInput, { signal: ctx.signal });
        } catch (error) {
          admission.release();
          throw error;
        }
        let released = false;
        const releaseOnce = () => {
          if (released) return;
          released = true;
          admission.release();
        };
        ctx.registerSettle(async () => {
          try {
            await handle.settled();
          } finally {
            releaseOnce();
          }
        });
        return handle.result.finally(async () => {
          await handle.settled();
          releaseOnce();
        });
      }
    });
    return { ok: true, outcome };
  } catch (error) {
    if (error instanceof WorkloadCapacityBusyError) {
      if (!memoryDenied) tracePressure("workload_capacity_busy");
      return {
        ok: false,
        result: errorResult(
          503,
          "AUDIT_QUERY_BUSY",
          "审计查询任务较多，请稍后重试。",
          { "Retry-After": "3" }
        )
      };
    }
    if (error instanceof AuditTraceReadTimeoutError) {
      return {
        ok: false,
        result: errorResult(
          503,
          "AUDIT_TRACE_READ_TIMEOUT",
          "审计查询超时，请缩小时间窗或增加筛选条件后重试。",
          { "Retry-After": "3" }
        )
      };
    }
    if (error instanceof AuditTraceReadOverloadedError) {
      return {
        ok: false,
        result: errorResult(
          503,
          "AUDIT_TRACE_READ_OVERLOADED",
          "审计查询资源不足，请稍后重试。",
          { "Retry-After": "3" }
        )
      };
    }
    if ((error as { code?: string })?.code === "HEAVY_WORK_ABORTED" || request.signal?.aborted) {
      return {
        ok: false,
        result: errorResult(499, "HEAVY_WORK_ABORTED", "请求已取消，请重试。")
      };
    }
    throw error;
  }
}

function finalizeTraceListPayload(
  data: unknown,
  prepared: { fresh: boolean; scope: ReadScope; pendingTokenFields?: { expiresMonoMs: number; subjectId: string } }
): TraceHandlerResult {
  const payload = data as { traceRead?: TraceReadBlock };
  if (!payload.traceRead) return errorResult(503, TRACE_ERROR_CODES.READ_UNAVAILABLE);
  const watermark = payload.traceRead.watermark;
  if (!liveFloorStillCovers(watermark.liveReadSeq)) {
    return errorResult(409, TRACE_ERROR_CODES.VIEW_INVALIDATED);
  }
  if (!prepared.fresh && prepared.scope.expiresMono !== undefined && monoNow() >= prepared.scope.expiresMono) {
    return errorResult(409, TRACE_ERROR_CODES.VIEW_EXPIRED);
  }
  if (prepared.fresh) {
    if (!prepared.pendingTokenFields) return errorResult(503, TRACE_ERROR_CODES.READ_UNAVAILABLE);
    const tokenPayload = buildTokenPayload({
      view: prepared.scope.view,
      filters: prepared.scope.filters,
      filterHash: prepared.scope.filterHash,
      watermark,
      subjectId: prepared.scope.subjectId,
      store: prepared.scope.store,
      securityDbPath: prepared.scope.securityDbPath,
      liveOperationIds: prepared.scope.liveOperationIds,
      asOfMs: prepared.scope.asOfMs,
      asOfIso: prepared.scope.asOfIso
    });
    tokenPayload.e = prepared.pendingTokenFields.expiresMonoMs;
    payload.traceRead.readToken = encodeToken(tokenPayload);
  } else {
    payload.traceRead.readToken = prepared.scope.token;
  }
  return { status: 200, body: okBody(payload) };
}

export async function handleTraceTurnsList(input: {
  query: Record<string, any>;
  database: Database.Database;
  request: RequestLike;
}): Promise<TraceHandlerResult> {
  const { query, database, request } = input;
  const subject = resolveSubject(request);
  if (!subject.ok) return unauthorized();
  if (Object.prototype.hasOwnProperty.call(query, "monitorSnapshot")) {
    return monitorSnapshotExpiredResult();
  }
  const limit = parsePositiveLimit(query.limit, 50, 500);
  const offset = parseNonNegativeInt(query.offset, 0, Number.MAX_SAFE_INTEGER);
  if (limit === null || offset === null) return errorResult(400, TRACE_ERROR_CODES.QUERY_INVALID);

  const hasToken = query.readToken !== undefined;
  if (!hasToken && offset > 0) return errorResult(400, TRACE_ERROR_CODES.QUERY_INVALID);
  const prepared = await prepareReadScope({
    view: "turns",
    query,
    subjectId: subject.subjectId,
    hasToken
  });
  if (!prepared.ok) return prepared.result;
  const scope = prepared.scope;
  const writeHealthFailures = readWriteHealthFailures();
  const inferredRebuild = inferredRebuildStatus();
  const token = prepared.fresh ? "" : scope.token;
  const maxRows = traceWindowMaxRows();
  const coreInput = {
    database,
    filters: scope.filters,
    watermark: scope.watermark,
    fresh: prepared.fresh,
    freshSeed: prepared.fresh ? freshSeedOf(scope) : undefined,
    liveOperationIds: scope.liveOperationIds,
    asOfMs: scope.asOfMs,
    asOfIso: scope.asOfIso,
    writeHealthFailures,
    inferredRebuild,
    limit,
    offset,
    token,
    maxRows
  };

  let outcome: TraceCoreOutcome;
  if (isMemoryDatabase(database)) {
    outcome = runTraceTurnsQueryCore({ ...coreInput, reader: readerFromStore(scope.store) });
  } else {
    const executed = await runTraceCoreWithPermit(request, subject.subjectId, {
      auditDbPath: databasePathOf(database),
      securityDbPath: scope.securityDbPath,
      kind: "turns",
      view: scope.view,
      filters: scope.filters,
      watermark: scope.watermark,
      fresh: prepared.fresh,
      freshSeed: prepared.fresh ? freshSeedOf(scope) : undefined,
      liveOperationIds: [...scope.liveOperationIds],
      asOfMs: scope.asOfMs,
      asOfIso: scope.asOfIso,
      writeHealthFailures,
      inferredRebuild,
      token,
      limit,
      offset,
      maxRows
    });
    if (!executed.ok) return executed.result;
    outcome = executed.outcome;
  }
  const mapped = mapTraceCoreErrorOutcome(outcome);
  if (mapped) return mapped;
  return finalizeTraceListPayload(outcome.kind === "ok" ? outcome.data : null, prepared);
}

export async function handleTraceCallsList(input: {
  query: Record<string, any>;
  database: Database.Database;
  request: RequestLike;
}): Promise<TraceHandlerResult> {
  const { query, database, request } = input;
  const subject = resolveSubject(request);
  if (!subject.ok) return unauthorized();
  const limit = parsePositiveLimit(query.limit, 50, 500);
  const offset = parseNonNegativeInt(query.offset, 0, Number.MAX_SAFE_INTEGER);
  if (limit === null || offset === null) return errorResult(400, TRACE_ERROR_CODES.QUERY_INVALID);

  const traceDetail = query.traceDetail;
  const wantsStep = traceDetail !== undefined;
  if (wantsStep && Object.prototype.hasOwnProperty.call(query, "monitorSnapshot")) {
    return monitorSnapshotExpiredResult();
  }
  if (wantsStep) {
    const eventId = String(query.eventId ?? "").trim();
    const includeAuthFailures = String(query.includeAuthFailures ?? "");
    const limitRaw = String(query.limit ?? "");
    if (
      traceDetail !== "step"
      || !/^[1-9]\d*$/.test(eventId)
      || (includeAuthFailures !== "0" && includeAuthFailures !== "false")
      || limitRaw !== "1"
      || offset !== 0
    ) {
      return errorResult(400, TRACE_ERROR_CODES.QUERY_INVALID);
    }
  }
  const hasToken = query.readToken !== undefined;
  if (!hasToken && offset > 0) return errorResult(400, TRACE_ERROR_CODES.QUERY_INVALID);
  const prepared = await prepareReadScope({
    view: "calls",
    query,
    subjectId: subject.subjectId,
    hasToken
  });
  if (!prepared.ok) return prepared.result;
  const scope = prepared.scope;
  const writeHealthFailures = readWriteHealthFailures();
  const inferredRebuild = inferredRebuildStatus();
  const token = prepared.fresh ? "" : scope.token;
  const stepEventId = wantsStep ? Number(String(query.eventId).trim()) : null;
  const maxRows = traceWindowMaxRows();

  let outcome: TraceCoreOutcome;
  if (isMemoryDatabase(database)) {
    outcome = runTraceCallsQueryCore({
      database,
      reader: readerFromStore(scope.store),
      filters: scope.filters,
      watermark: scope.watermark,
      fresh: prepared.fresh,
      freshSeed: prepared.fresh ? freshSeedOf(scope) : undefined,
      liveOperationIds: scope.liveOperationIds,
      asOfMs: scope.asOfMs,
      asOfIso: scope.asOfIso,
      writeHealthFailures,
      inferredRebuild,
      limit,
      offset,
      token,
      wantsStep,
      stepEventId,
      maxRows,
      monitorSnapshot: scope.monitorSnapshot
    });
  } else {
    const executed = await runTraceCoreWithPermit(request, subject.subjectId, {
      auditDbPath: databasePathOf(database),
      securityDbPath: scope.securityDbPath,
      kind: "calls",
      view: scope.view,
      filters: scope.filters,
      watermark: scope.watermark,
      fresh: prepared.fresh,
      freshSeed: prepared.fresh ? freshSeedOf(scope) : undefined,
      liveOperationIds: [...scope.liveOperationIds],
      asOfMs: scope.asOfMs,
      asOfIso: scope.asOfIso,
      writeHealthFailures,
      inferredRebuild,
      token,
      limit,
      offset,
      wantsStep,
      stepEventId,
      maxRows,
      monitorSnapshot: scope.monitorSnapshot
    });
    if (!executed.ok) return executed.result;
    outcome = executed.outcome;
  }
  const mapped = mapTraceCoreErrorOutcome(outcome);
  if (mapped) return mapped;
  return finalizeTraceListPayload(outcome.kind === "ok" ? outcome.data : null, prepared);
}

export async function handleTraceFacets(input: {
  query: Record<string, any>;
  database: Database.Database;
  request: RequestLike;
}): Promise<TraceHandlerResult> {
  const { query, database, request } = input;
  const subject = resolveSubject(request);
  if (!subject.ok) return unauthorized();
  if (Object.prototype.hasOwnProperty.call(query, "monitorSnapshot")) {
    return monitorSnapshotExpiredResult();
  }
  const viewRaw = query.view;
  if (viewRaw !== "turns" && viewRaw !== "calls") {
    return errorResult(400, TRACE_ERROR_CODES.QUERY_INVALID);
  }
  const view: TraceReadView = viewRaw;
  const facetRaw = query.facet;
  const allowedFacets = [
    "accessClass",
    "outcome",
    "tool",
    "questionState",
    "truncated",
    "sqlSent",
    "sqlExec",
    "deliveryState"
  ] as const;
  if (typeof facetRaw !== "string" || !(allowedFacets as readonly string[]).includes(facetRaw)) {
    return errorResult(400, TRACE_ERROR_CODES.QUERY_INVALID);
  }
  const facet = facetRaw;
  if (query.readToken === undefined) {
    return errorResult(400, TRACE_ERROR_CODES.TOKEN_INVALID);
  }

  const prepared = await prepareReadScope({
    view,
    query,
    subjectId: subject.subjectId,
    hasToken: true
  });
  if (!prepared.ok) return prepared.result;
  const scope = prepared.scope;
  const observedAt = new Date().toISOString();
  const maxRows = traceWindowMaxRows();

  let outcome: TraceCoreOutcome;
  if (isMemoryDatabase(database)) {
    outcome = runTraceFacetsQueryCore({
      database,
      reader: readerFromStore(scope.store),
      view,
      facet,
      filters: scope.filters,
      watermark: scope.watermark,
      liveOperationIds: scope.liveOperationIds,
      asOfMs: scope.asOfMs,
      asOfIso: scope.asOfIso,
      maxRows
    });
  } else {
    const executed = await runTraceCoreWithPermit(request, subject.subjectId, {
      auditDbPath: databasePathOf(database),
      securityDbPath: scope.securityDbPath,
      kind: "facets",
      view,
      filters: scope.filters,
      watermark: scope.watermark,
      fresh: false,
      liveOperationIds: [...scope.liveOperationIds],
      asOfMs: scope.asOfMs,
      asOfIso: scope.asOfIso,
      writeHealthFailures: null,
      inferredRebuild: null,
      token: scope.token,
      facet,
      maxRows
    });
    if (!executed.ok) return executed.result;
    outcome = executed.outcome;
  }

  if (outcome.kind === "view_invalidated") {
    return errorResult(409, TRACE_ERROR_CODES.VIEW_INVALIDATED);
  }
  if (outcome.kind === "read_unavailable") {
    return errorResult(503, TRACE_ERROR_CODES.READ_UNAVAILABLE);
  }
  if (outcome.kind === "window_too_large") {
    return { status: outcome.result.status, body: outcome.result.body };
  }
  if (!liveFloorStillCovers(scope.watermark.liveReadSeq)) {
    return errorResult(409, TRACE_ERROR_CODES.VIEW_INVALIDATED);
  }
  if (scope.expiresMono !== undefined && monoNow() >= scope.expiresMono) {
    return errorResult(409, TRACE_ERROR_CODES.VIEW_EXPIRED);
  }
  const computed = outcome.kind === "ok" ? (outcome.data as FacetComputeResult) : null;
  const status = computed?.status === "ready" ? "ready" : "unavailable";
  const data: TraceReadFacetResponse & Record<string, unknown> = {
    schema_version: 1,
    view,
    facet: facet as never,
    readToken: scope.token,
    status,
    values: computed && computed.status === "ready" ? computed.values : null,
    reason: status === "ready" ? null : (computed && "reason" in computed ? computed.reason ?? null : "read_failed"),
    observedAt,
    ...buildTraceToolResponseMeta(scope.filters)
  };
  return { status: 200, body: okBody(data) };
}
