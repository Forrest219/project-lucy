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
import { getSecurityStore, securityStoreExists } from "../security/instance.js";
import { projectionStatus, type ProjectionStatus } from "../security/projector.js";
import type { SecurityEvent } from "../security/types.js";
import type { SecurityStore } from "../security/store.js";
import { trustedActorFromRequest } from "../security/request-actor.js";
import { redactAuditSummary } from "../security/redaction.js";
import { hydrateTimeoutDiagnostics } from "../proxy/timeout-diagnostics.js";
import { canonicalAuditJson } from "../proxy/audit-privacy.js";
import { INGRESS_SETTLE_GRACE_MS, resolveIngressDeliveryTerminal } from "../proxy/ingress-reconcile.js";
import {
  captureIngressLiveSnapshot,
  isTraceReadOwnerAdapterReady,
  readLiveOperationIdsAt
} from "../proxy/audit.js";
import { readMembershipGeneration } from "./audit-inquiry-serial.js";
import { inquiryKindMatches, inquiryKindOfTurn, parseInquiryKindFilter } from "./audit-inquiry-kind.js";
import {
  accessGrade,
  accessGradeSql,
  isMcpProtocolMethod,
  protocolConditionSql
} from "../proxy/usage-classification.js";
import { readAuditWriteHealth } from "../proxy/audit-write-health.js";
import {
  countPrimaryStatuses,
  readAssociationStatus,
  readAuthorizationStatus,
  readDeliveryStatus,
  readExecutionStatus,
  readNullReason,
  readPrimaryStatus
} from "../proxy/audit-reconcile.js";
import { presentStoredClient } from "../proxy/request-client-meta.js";
import { SESSION_VISIT_SUMMARY_PREFIX, sessionVisitSummary } from "../proxy/audit.js";
import { inferredRebuildStatus } from "./inferred-turn-maintainer.js";

type AnyRow = Record<string, any>;

export type TraceHandlerResult = { status: number; body: unknown };

type RequestLike = {
  query: Record<string, any>;
  lucyAdmin?: unknown;
};

class TraceUnavailableError extends Error {}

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

function subjectHashOf(subjectId: string): string {
  return sha256Hex(`trace-read-subject:${subjectId}`).slice(0, 32);
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((key) => obj[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(obj[key])}`).join(",")}}`;
}

// ─── Canonical filters ──────────────────────────────────────────────────────

type CanonicalFilters = Record<string, unknown> & {
  since: string | null;
  until: string | null;
  accessClass: TraceAccessClassFilter;
};

const FILTER_PASSTHROUGH_KEYS = [
  "user",
  "tokenHashPrefix",
  "tool",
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

function parseHoursWindow(raw: string | undefined): 1 | 24 | 168 | 720 {
  if (raw === "1") return 1;
  if (raw === "24") return 24;
  if (raw === "720") return 720;
  return 168;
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

  for (const key of FILTER_PASSTHROUGH_KEYS) {
    const value = readOptionalString(query, key);
    if (value !== undefined) filters[key] = value;
  }
  const includeProtocolRaw = readOptionalString(query, "includeProtocol");
  if (includeProtocolRaw !== undefined) filters.includeProtocol = includeProtocolRaw;
  const includeAuthFailuresRaw = readOptionalString(query, "includeAuthFailures");
  if (includeAuthFailuresRaw !== undefined) filters.includeAuthFailures = includeAuthFailuresRaw;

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
  return sha256Hex(stableStringify({ view, filters }));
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
    return { ok: true, subjectId: actor.actorId };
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

function errorResult(status: number, code: string, message?: string): TraceHandlerResult {
  return { status, body: traceErrorBody(code, message ? { message } : undefined) };
}

const okBody = (data: unknown) => ({ ok: true, data });

// ─── Schema / adapter helpers ───────────────────────────────────────────────

export function traceSchemaMode(query: Record<string, any>): "legacy" | "trace" | "unsupported" {
  if (!query || !Object.prototype.hasOwnProperty.call(query, "traceSchema")) return "legacy";
  return String(query.traceSchema) === "1" ? "trace" : "unsupported";
}

export function traceSchemaUnsupportedResult(): TraceHandlerResult {
  return errorResult(400, TRACE_ERROR_CODES.SCHEMA_UNSUPPORTED);
}

function tableExists(db: Database.Database, name: string): boolean {
  try {
    return db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name) !== undefined;
  } catch {
    return false;
  }
}

function columnExists(db: Database.Database, table: string, column: string): boolean {
  try {
    const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    return rows.some((row) => row.name === column);
  } catch {
    return false;
  }
}

function safeParseJson(value: unknown): unknown {
  if (typeof value !== "string" || value.length === 0) return undefined;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

// ─── Watermark capture / verification ───────────────────────────────────────

type CapturedInputs = {
  store: SecurityStore | null;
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
  return {
    ok: true,
    ctx: {
      payload,
      token: String(query.readToken),
      store,
      liveOperationIds: liveAt.operationIds,
      asOfMs: Date.parse(payload.an),
      asOfIso: payload.an
    }
  };
}

function readSopCursor(db: Database.Database): number {
  try {
    const row = db
      .prepare("SELECT last_seq FROM security_projection_cursor WHERE projector = ?")
      .get("audit.operations") as { last_seq: number } | undefined;
    return Number(row?.last_seq ?? 0);
  } catch {
    return 0;
  }
}

function readMaxId(db: Database.Database, table: string): number {
  try {
    if (!tableExists(db, table)) return 0;
    const row = db.prepare(`SELECT COALESCE(MAX(id), 0) AS m FROM ${table}`).get() as { m: number };
    return Number(row?.m ?? 0);
  } catch {
    return 0;
  }
}

function readMaxInquiryNo(db: Database.Database): number {
  try {
    if (!tableExists(db, "inquiry_correlation_serial")) return 0;
    const row = db.prepare("SELECT COALESCE(MAX(inquiry_no), 0) AS m FROM inquiry_correlation_serial").get() as { m: number };
    return Number(row?.m ?? 0);
  } catch {
    return 0;
  }
}

type ReadScope = {
  view: TraceReadView;
  filters: CanonicalFilters;
  filterHash: string;
  watermark: TraceReadWatermark;
  token: string;
  subjectId: string;
  store: SecurityStore | null;
  liveOperationIds: ReadonlySet<string>;
  asOfMs: number;
  asOfIso: string;
  expiresMono?: number;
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

// ─── Delivery as-of reader ──────────────────────────────────────────────────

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

function preparedDeliveryEvaluator(args: {
  database: Database.Database;
  store: SecurityStore | null;
  operationIds: string[];
  watermark: TraceReadWatermark;
  asOfMs: number;
  liveOperationIds: ReadonlySet<string>;
}): DeliveryEvaluator {
  const { database, store, watermark, liveOperationIds, asOfMs } = args;
  const uniqueOps = [...new Set(args.operationIds.filter((op) => typeof op === "string" && op.length > 0))];

  let firstSeq: Record<string, number> = {};
  let eventsByOp: Record<string, SecurityEvent[]> = {};
  if (store && uniqueOps.length > 0) {
    const first = store.firstSeqByOperations(uniqueOps);
    if (!first.ok) throw new TraceUnavailableError("first_seq_failed");
    firstSeq = first.value;
    const events = store.listEventsByOperationsAt(uniqueOps, watermark.maxLedgerSeq);
    if (!events.ok) throw new TraceUnavailableError("events_failed");
    eventsByOp = events.value;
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

type CallLite = {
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
};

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

function effectiveQuestionStateOfRow(row: AnyRow): TraceQuestionState {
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

function inferredQuestionState(row: AnyRow): TraceQuestionState {
  const questionSummary = typeof row.question_summary === "string" ? row.question_summary : "";
  if (questionSummary.length === 0) return "unreported";
  return "unreported";
}

function buildCallLite(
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
      : (Number(row.response_truncated) === 1 || row.response_truncated === true)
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
  for (let offset = 0; offset < reportedIds.length; offset += chunk) {
    const ids = reportedIds.slice(offset, offset + chunk);
    const rows = database
      .prepare(
        `SELECT * FROM access_log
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
    const rows = database
      .prepare(
        `SELECT al.*, ital.inferred_turn_id AS __link_turn_id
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

function computeResultShapes(calls: CallLite[]): TraceResultShape[] {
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

function turnAccessClassOf(base: "interactive" | "integration" | null, calls: CallLite[]): TraceAccessClass {
  if (calls.some((call) => call.accessClass === "probe")) return "probe";
  if (base === "interactive" || base === "integration") return base;
  return "unclassified";
}

/** Post-read guard: the bounded live history must still cover `liveReadSeq`. */
function liveFloorStillCovers(liveReadSeq: number): boolean {
  return readLiveOperationIdsAt(liveReadSeq).ok;
}

// ─── Filters and facets ─────────────────────────────────────────────────────

type CallFilterSet = {
  tool?: string;
  outcome?: string;
  truncated?: TraceTruncatedValue;
  sqlSent?: TraceSqlSentValue;
  sqlExec?: TraceSqlExecValue;
  deliveryState?: string;
};

const CALL_FILTER_KEYS = ["tool", "outcome", "truncated", "sqlSent", "sqlExec", "deliveryState"] as const;
type CallFilterKey = (typeof CALL_FILTER_KEYS)[number];

function callMatchesFilters(call: CallLite, filters: CallFilterSet, omit?: string): boolean {
  if (omit !== "tool" && filters.tool && call.tool !== filters.tool) return false;
  if (omit !== "outcome" && filters.outcome && call.effectiveOutcome !== filters.outcome) return false;
  if (omit !== "truncated" && filters.truncated && call.truncated !== filters.truncated) return false;
  if (omit !== "sqlSent" && filters.sqlSent && call.sqlSentEffective !== filters.sqlSent) return false;
  if (omit !== "sqlExec" && filters.sqlExec && call.sqlExecEffective !== filters.sqlExec) return false;
  if (omit !== "deliveryState" && filters.deliveryState && call.deliveryState !== filters.deliveryState) return false;
  return true;
}

function turnCallFilterSet(filters: CanonicalFilters): CallFilterSet {
  const set: CallFilterSet = {};
  if (typeof filters.tool === "string" && filters.tool) set.tool = filters.tool;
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

function turnLegacyFiltersPass(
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

function turnMatchesTraceFilters(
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

// ─── Turns loading ──────────────────────────────────────────────────────────

function resolveCorrelationKeyReadOnly(db: Database.Database, raw: string): string | null {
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
function resolveDisplayedIdentity(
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

function loadWindowCallCountsFor(
  database: Database.Database,
  totalSince: string,
  slowSince: string,
  p95Ms: number,
  user: string | null
): { totalCallsInWindow: number; slowCallsInFilter: number } {
  try {
    const totalRow = database
      .prepare("SELECT COUNT(*) AS cnt FROM access_log WHERE ts >= ?")
      .get(totalSince) as { cnt: number };
    const totalCallsInWindow = totalRow?.cnt ?? 0;
    if (p95Ms <= 0) return { totalCallsInWindow, slowCallsInFilter: 0 };
    const conditions = ["ts >= ?", "duration_ms > ?"];
    const params: Array<string | number> = [slowSince, p95Ms];
    if (user) {
      conditions.push("user_id = ?");
      params.push(user);
    }
    const slowRow = database
      .prepare(`SELECT COUNT(*) AS cnt FROM access_log WHERE ${conditions.join(" AND ")}`)
      .get(...params) as { cnt: number };
    return { totalCallsInWindow, slowCallsInFilter: slowRow?.cnt ?? 0 };
  } catch {
    return { totalCallsInWindow: 0, slowCallsInFilter: 0 };
  }
}

function loadTurnsBase(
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

  type PendingTurn = { row: AnyRow; source: "reported" | "inferred"; callRows: AnyRow[] };
  const pending: PendingTurn[] = [];
  for (const row of reportedRows) pending.push({ row, source: "reported", callRows: links.reported.get(String(row.turn_id)) ?? [] });
  for (const row of inferredRows) pending.push({ row, source: "inferred", callRows: links.inferred.get(String(row.inferred_turn_id)) ?? [] });

  // Load access_log_sources for all linked calls and table_forbidden tables.
  const allCallIds = pending.flatMap((item) => item.callRows.map((row) => Number(row.id)));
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
    const calls = item.callRows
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

type FacetComputeResult =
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
        seen.add(call.tool);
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

// ─── Calls loading ──────────────────────────────────────────────────────────

function buildCallsWhere(
  database: Database.Database,
  filters: CanonicalFilters,
  watermark: TraceReadWatermark,
  omit?: string
): { conditions: string[]; params: Record<string, unknown> } {
  const conditions: string[] = ["id <= @maxCallId"];
  const params: Record<string, unknown> = { maxCallId: watermark.maxCallId };

  if (filters.since) { conditions.push("ts >= @since"); params.since = filters.since; }
  if (filters.until) { conditions.push("ts <= @until"); params.until = filters.until; }
  if (typeof filters.user === "string" && filters.user) { conditions.push("user_id = @user"); params.user = filters.user; }
  if (typeof filters.tokenHashPrefix === "string" && filters.tokenHashPrefix) {
    conditions.push("token_hash_prefix = @tokenHashPrefix");
    params.tokenHashPrefix = filters.tokenHashPrefix;
  }
  if (omit !== "tool" && typeof filters.tool === "string" && filters.tool) {
    conditions.push("tool = @tool");
    params.tool = filters.tool;
  }
  if (typeof filters.primaryStatus === "string" && filters.primaryStatus) {
    conditions.push(
      filters.primaryStatus === "unknown"
        ? "(primary_status IS NULL OR primary_status = 'unknown')"
        : "primary_status = @primaryStatus"
    );
    params.primaryStatus = filters.primaryStatus;
  }
  if (typeof filters.tableSearch === "string" && filters.tableSearch) {
    conditions.push("tables LIKE @tableSearch");
    params.tableSearch = `%${filters.tableSearch}%`;
  }
  if (typeof filters.sessionId === "string" && filters.sessionId) {
    conditions.push("lucy_session_id = @sessionId");
    params.sessionId = filters.sessionId;
  }
  if (typeof filters.clientIp === "string" && filters.clientIp) {
    conditions.push("IFNULL(client_ip, '') LIKE @clientIp");
    params.clientIp = `%${filters.clientIp}%`;
  }
  if (typeof filters.deviceName === "string" && filters.deviceName) {
    conditions.push("IFNULL(device_name, '') LIKE @deviceName");
    params.deviceName = `%${filters.deviceName}%`;
  }
  if (typeof filters.key === "string" && filters.key) {
    conditions.push(
      `(CAST(id AS TEXT) LIKE @key OR IFNULL(lucy_turn_id, '') LIKE @key OR EXISTS (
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
        `(IFNULL(lucy_turn_id, '') = @turnIdExact OR EXISTS (
          SELECT 1 FROM inferred_turn_access_logs ital
          WHERE ital.access_log_id = access_log.id AND ital.inferred_turn_id = @turnIdExact
        ))`
      );
      params.turnIdExact = resolved;
    } else {
      conditions.push(
        `(IFNULL(lucy_turn_id, '') LIKE @turnId OR EXISTS (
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
      conditions.push("id = @eventIdExact");
      params.eventIdExact = eventRaw;
    } else {
      conditions.push("CAST(id AS TEXT) LIKE @eventId");
      params.eventId = `%${eventRaw}%`;
    }
  }
  const callSource = typeof filters.callSource === "string" ? filters.callSource.trim() : "";
  const platform = typeof filters.platform === "string" ? filters.platform : "";
  if (callSource === "playground") {
    conditions.push("lucy_platform = @platform");
    params.platform = "mcp-playground";
  } else if (callSource === "agent") {
    conditions.push("(lucy_platform IS NULL OR lucy_platform != @playgroundPlatform)");
    params.playgroundPlatform = "mcp-playground";
    if (platform) conditions.push("lucy_platform = @platform");
    if (platform) params.platform = platform;
  } else if (platform) {
    conditions.push("lucy_platform = @platform");
    params.platform = platform;
  }

  const includeProtocol = filters.includeProtocol === "true" || callSource === "playground";
  const turnScoped = Boolean((typeof filters.turnId === "string" && filters.turnId.trim()) || (typeof filters.key === "string" && filters.key.trim()));
  if (!includeProtocol && !turnScoped) {
    conditions.push(`NOT ${protocolConditionSql().sql}`);
  }
  const gradeRaw = typeof filters.accessGrade === "string" ? filters.accessGrade : "";
  let grade = gradeRaw && gradeRaw !== "all" ? gradeRaw : "exclude_connect";
  if (grade !== "all") {
    const expr = accessGradeSql().sql;
    if (grade === "exclude_connect") conditions.push(`(${expr}) <> 'connect'`);
    else conditions.push(`(${expr}) = '${grade.replace(/'/g, "''")}'`);
  }
  return { conditions, params };
}

const TRACE_WINDOW_MAX_ROWS_DEFAULT = 20_000;

function traceWindowMaxRows(): number {
  const raw = Number(process.env.LUCY_AUDIT_TRACE_MAX_ROWS);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : TRACE_WINDOW_MAX_ROWS_DEFAULT;
}

const TRACE_NARROWING_FILTERS = [
  "key", "turnId", "eventId", "sessionId", "primaryStatus", "tableSearch", "clientIp", "deviceName", "platform", "callSource"
] as const;

/**
 * Trace reads materialize every call in the window on the main thread, so a
 * window above the cap is refused before loading (heap and event-loop bound).
 * The index-only count bounds the load; narrowing filters fall back to the exact count.
 */
function traceWindowTooLarge(
  database: Database.Database,
  filters: CanonicalFilters,
  watermark: TraceReadWatermark
): TraceHandlerResult | null {
  if (!tableExists(database, "access_log")) return null;
  const cap = traceWindowMaxRows();
  const conditions = ["id <= @maxCallId"];
  const params: Record<string, unknown> = { maxCallId: watermark.maxCallId };
  if (filters.since) { conditions.push("ts >= @since"); params.since = filters.since; }
  if (filters.until) { conditions.push("ts <= @until"); params.until = filters.until; }
  if (typeof filters.user === "string" && filters.user) { conditions.push("user_id = @user"); params.user = filters.user; }
  if (typeof filters.tool === "string" && filters.tool) { conditions.push("tool = @tool"); params.tool = filters.tool; }
  let rows = Number((database.prepare(`SELECT COUNT(*) AS n FROM access_log WHERE ${conditions.join(" AND ")}`).get(params) as AnyRow).n);
  if (rows > cap && TRACE_NARROWING_FILTERS.some((name) => typeof filters[name] === "string" && String(filters[name]).trim())) {
    const exact = buildCallsWhere(database, filters, watermark);
    rows = Number((database.prepare(`SELECT COUNT(*) AS n FROM access_log WHERE ${exact.conditions.join(" AND ")}`).get(exact.params) as AnyRow).n);
  }
  if (rows <= cap) return null;
  const base = traceErrorBody(TRACE_ERROR_CODES.WINDOW_TOO_LARGE, {
    message: `所选时间窗内约有 ${rows} 条调用，超过单次查询上限 ${cap} 条，请缩小时间范围或增加 Agent／工具筛选后重试。`,
    retryable: false
  });
  return { status: 400, body: { ...base, error: { ...base.error, detail: { rows, maxRows: cap } } } };
}

class TraceWindowTooLargeError extends Error {
  constructor(readonly result: TraceHandlerResult) {
    super("trace_window_too_large");
  }
}

function assertTraceWindowWithinCap(
  database: Database.Database,
  filters: CanonicalFilters,
  watermark: TraceReadWatermark
): void {
  const refused = traceWindowTooLarge(database, filters, watermark);
  if (refused) throw new TraceWindowTooLargeError(refused);
}

function loadCallRows(
  database: Database.Database,
  filters: CanonicalFilters,
  watermark: TraceReadWatermark,
  omit?: string
): AnyRow[] {
  if (!tableExists(database, "access_log")) return [];
  const { conditions, params } = buildCallsWhere(database, filters, watermark, omit);
  return database
    .prepare(`SELECT * FROM access_log WHERE ${conditions.join(" AND ")} ORDER BY ts DESC, id DESC`)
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
  scope: { store: SecurityStore | null; liveOperationIds: ReadonlySet<string>; asOfIso: string }
): { lites: CallLite[]; rows: AnyRow[] } {
  const evaluator = preparedDeliveryEvaluator({
    database,
    store: scope.store,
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
    for (const lite of lites) counts.set(lite.tool, (counts.get(lite.tool) ?? 0) + 1);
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
  const tool = typeof filters.tool === "string" && filters.tool ? filters.tool : undefined;
  if (omit !== "tool" && tool && lite.tool !== tool) return false;
  return true;
}

// ─── Completeness ───────────────────────────────────────────────────────────

function buildCompleteness(
  database: Database.Database,
  since: string,
  until: string,
  asOfIso: string
): TraceReadCompleteness {
  const observedAt = asOfIso;

  let currentWriteHealth: TraceReadCompleteness["currentWriteHealth"];
  try {
    const health = readAuditWriteHealth();
    currentWriteHealth = {
      observedAt,
      windowMinutes: 15,
      failures: health.recentFailures.total
    };
  } catch {
    currentWriteHealth = {
      observedAt,
      windowMinutes: 15,
      failures: null,
      unavailableReason: "read_failed"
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

function buildStepDTO(row: AnyRow, lite: CallLite, asOfIso: string): TraceStepDTO {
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

function mapLegacyCallEntry(database: Database.Database, row: AnyRow): AnyRow {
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
    })
  };
}

function attachInquiryAttribution(database: Database.Database, rows: AnyRow[]): AnyRow[] {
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
    result.push({
      ...row,
      __inferred_turn_id: inferredTurnId,
      inquiry_no: key ? serials.get(String(key)) ?? null : null
    });
  }
  return result;
}

// ─── P95 helper ─────────────────────────────────────────────────────────────

function p95LatencyMs(database: Database.Database, hours: number, asOfMs: number): number {
  try {
    const since = new Date(asOfMs - hours * 3_600_000).toISOString();
    const countRow = database.prepare("SELECT COUNT(*) AS count FROM access_log WHERE ts >= ?").get(since) as { count: number };
    const count = countRow?.count ?? 0;
    if (count <= 0) return 0;
    const offset = Math.min(count - 1, Math.ceil(count * 0.95) - 1);
    const row = database
      .prepare("SELECT duration_ms FROM access_log WHERE ts >= ? ORDER BY duration_ms ASC LIMIT 1 OFFSET ?")
      .get(since, offset) as { duration_ms: number } | undefined;
    return row?.duration_ms ?? 0;
  } catch {
    return 0;
  }
}

function projectionStatusSafe(database: Database.Database, store: SecurityStore | null): ProjectionStatus {
  if (!store) {
    return { complete: false, cursor: 0, latestSeq: 0, lag: 0, delayMs: 0, reason: "security_store_unavailable" };
  }
  try {
    return projectionStatus(store, database);
  } catch {
    return { complete: false, cursor: 0, latestSeq: 0, lag: 0, delayMs: 0, reason: "security_store_unavailable" };
  }
}

// ─── Scope construction (fresh vs token) ────────────────────────────────────

type ScopePreparation =
  | { ok: true; scope: ReadScope; fresh: boolean; pendingTokenFields?: { expiresMonoMs: number; subjectId: string } }
  | { ok: false; result: TraceHandlerResult };

function buildWatermarkFromFresh(args: {
  maxCallId: number;
  maxInquiryNo: number;
  maxAuthFailureId: number;
  sopCursor: number;
  membershipGeneration: number;
  inputs: CapturedInputs;
}): TraceReadWatermark {
  return {
    maxCallId: args.maxCallId,
    maxInquiryNo: args.maxInquiryNo,
    maxAuthFailureId: args.maxAuthFailureId,
    maxLedgerSeq: args.inputs.maxLedgerSeq,
    sopCursor: args.sopCursor,
    asOfNow: args.inputs.asOfIso,
    liveReadSeq: args.inputs.liveReadSeq,
    membershipGeneration: args.membershipGeneration,
    bootId: args.inputs.bootId,
    issuedAt: args.inputs.issuedAt,
    expiresAt: args.inputs.expiresAt
  };
}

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
  if (!hasToken) {
    const captured = await captureFreshInputs();
    if (!captured.ok) return captured;
    const canonical = buildCanonicalFilters(view, query, { asOfMs: captured.inputs.asOfMs, fresh: true });
    if (!canonical.ok) return { ok: false, result: errorResult(400, TRACE_ERROR_CODES.QUERY_INVALID) };
    const filterHash = filterHashOf(view, canonical.filters);
    // The watermark audit fields are filled inside the caller's transaction.
    const placeholder: TraceReadWatermark = {
      maxCallId: 0,
      maxInquiryNo: 0,
      maxAuthFailureId: 0,
      maxLedgerSeq: captured.inputs.maxLedgerSeq,
      sopCursor: 0,
      asOfNow: captured.inputs.asOfIso,
      liveReadSeq: captured.inputs.liveReadSeq,
      membershipGeneration: 0,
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
        liveOperationIds: captured.inputs.liveOperationIds,
        asOfMs: captured.inputs.asOfMs,
        asOfIso: captured.inputs.asOfIso
      },
      pendingTokenFields: { expiresMonoMs: captured.inputs.expiresMonoMs, subjectId }
    };
  }

  const verified = await verifyTokenContext(view, query, subjectId);
  if (!verified.ok) return verified;
  const ctx = verified.ctx;
  const canonical = buildCanonicalFilters(view, query, { asOfMs: null, fresh: false });
  if (!canonical.ok) return { ok: false, result: errorResult(400, TRACE_ERROR_CODES.QUERY_INVALID) };
  return {
    ok: true,
    fresh: false,
    scope: {
      view,
      filters: canonical.filters,
      filterHash: ctx.payload.fh,
      watermark: watermarkFromPayload(ctx.payload),
      token: ctx.token,
      subjectId,
      store: ctx.store,
      liveOperationIds: ctx.liveOperationIds,
      asOfMs: ctx.asOfMs,
      asOfIso: ctx.asOfIso,
      expiresMono: ctx.payload.e
    }
  };
}

// ─── Turns list handler ─────────────────────────────────────────────────────

export async function handleTraceTurnsList(input: {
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

  const hasToken = query.readToken !== undefined;
  if (!hasToken && offset > 0) return errorResult(400, TRACE_ERROR_CODES.QUERY_INVALID);
  const prepared = await prepareReadScope({ view: "turns", query, subjectId: subject.subjectId, hasToken });
  if (!prepared.ok) return prepared.result;

  try {
    const computed = database.transaction(() => {
      const scope = prepared.scope;
      if (prepared.fresh) {
        const km = (row: AnyRow) => Number(row.k);
        const maxCallId = km(database.prepare("SELECT COALESCE(MAX(id), 0) AS k FROM access_log").get() as AnyRow);
        const maxInquiryNo = readMaxInquiryNo(database);
        const maxAuthFailureId = readMaxId(database, "auth_failure_log");
        const sopCursor = readSopCursor(database);
        const membershipGeneration = readMembershipGeneration(database);
        scope.watermark = buildWatermarkFromFresh({
          maxCallId,
          maxInquiryNo,
          maxAuthFailureId,
          sopCursor,
          membershipGeneration,
          inputs: {
            store: scope.store,
            liveOperationIds: scope.liveOperationIds,
            asOfMs: scope.asOfMs,
            asOfIso: scope.asOfIso,
            expiresMonoMs: prepared.pendingTokenFields!.expiresMonoMs,
            issuedAt: scope.asOfIso,
            expiresAt: new Date(scope.asOfMs + TRACE_READ_TOKEN_TTL_MS).toISOString(),
            maxLedgerSeq: scope.watermark.maxLedgerSeq,
            bootId: scope.watermark.bootId,
            liveReadSeq: scope.watermark.liveReadSeq
          }
        });
        const payload = buildTokenPayload(scope);
        payload.e = prepared.pendingTokenFields!.expiresMonoMs;
        scope.token = encodeToken(payload);
      } else {
        const currentGeneration = readMembershipGeneration(database);
        if (currentGeneration !== scope.watermark.membershipGeneration) {
          throw Object.assign(new Error("generation_changed"), { __traceConflict: true });
        }
      }

      const watermark = scope.watermark;
      assertTraceWindowWithinCap(database, scope.filters, watermark);
      const evaluator = preparedDeliveryEvaluator({
        database,
        store: scope.store,
        operationIds: (database
          .prepare(
            `SELECT DISTINCT operation_id FROM access_log
              WHERE operation_id IS NOT NULL AND id <= ?
              LIMIT 20000`
          )
          .all(watermark.maxCallId) as AnyRow[]).map((row) => String(row.operation_id)),
        watermark,
        asOfMs: scope.asOfMs,
        liveOperationIds: scope.liveOperationIds
      });

      const { turns, tablesMap } = loadTurnsBase(database, scope.filters, watermark, evaluator);
      const callSet = turnCallFilterSet(scope.filters);
      const legacyPass = (turn: WindowTurn) => turnLegacyFiltersPass(turn, scope.filters, { tablesMap });
      const matched = turns.filter(
        (turn) => legacyPass(turn) && turnMatchesTraceFilters(turn, scope.filters, callSet)
      );

      const hiddenCounts: TraceReadHiddenCounts = { interactive: 0, integration: 0, probe: 0, unclassified: 0 };
      for (const turn of turns) {
        if (!legacyPass(turn)) continue;
        if (!turnMatchesTraceFilters(turn, scope.filters, callSet, "accessClass")) continue;
        hiddenCounts[turn.accessClass] += 1;
      }

      matched.sort((a, b) => {
        if (a.startedAt < b.startedAt) return 1;
        if (a.startedAt > b.startedAt) return -1;
        if (a.id < b.id) return 1;
        if (a.id > b.id) return -1;
        return 0;
      });
      const total = matched.length;
      const page = matched.slice(offset, offset + limit);

      const pageIds = page.map((turn) => turn.id);
      const sourcesByTurn = new Map<string, WindowTurn["sources"]>();
      for (const turn of page) sourcesByTurn.set(turn.id, turn.sources);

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
      const windowHours = parseHoursWindow(typeof scope.filters.hours === "string" ? scope.filters.hours : undefined);
      const p95Ms = p95LatencyMs(database, windowHours, scope.asOfMs);

      const entries = page.map((turn) => {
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
        const entry: AnyRow = {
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
        return entry;
      });

      const totalSince = new Date(scope.asOfMs - windowHours * 3_600_000).toISOString();
      const slowSince = typeof scope.filters.since === "string" && scope.filters.since ? scope.filters.since : totalSince;
      const userFilter = typeof scope.filters.user === "string" && scope.filters.user ? scope.filters.user : null;
      const callCounts = loadWindowCallCountsFor(database, totalSince, slowSince, p95Ms, userFilter);

      const traceRead: TraceReadBlock = {
        schema_version: 1,
        readToken: scope.token,
        filters: scope.filters as Record<string, unknown>,
        watermark: scope.watermark,
        hiddenCounts,
        completeness: buildCompleteness(
          database,
          scope.filters.since ?? scope.asOfIso,
          scope.filters.until ?? scope.asOfIso,
          scope.asOfIso
        )
      };

      return {
        total,
        entries,
        kindCounts,
        summary: {
          reportedCount,
          inferredCount,
          reportedShare: total > 0 ? reportedCount / total : 0
        },
        referenceLatency: {
          windowHours,
          p95Ms,
          totalCallsInWindow: callCounts.totalCallsInWindow,
          slowCallsInFilter: callCounts.slowCallsInFilter
        },
        projection: projectionStatusSafe(database, scope.store),
        inferredRebuild: inferredRebuildStatus(),
        traceRead
      };
    })();

    if (!liveFloorStillCovers(prepared.scope.watermark.liveReadSeq)) {
      return errorResult(409, TRACE_ERROR_CODES.VIEW_INVALIDATED);
    }
    if (prepared.scope.expiresMono !== undefined && monoNow() >= prepared.scope.expiresMono) {
      return errorResult(409, TRACE_ERROR_CODES.VIEW_EXPIRED);
    }
    return { status: 200, body: okBody(computed) };
  } catch (error) {
    if (error instanceof TraceWindowTooLargeError) return error.result;
    if ((error as { __traceConflict?: boolean })?.__traceConflict) {
      return errorResult(409, TRACE_ERROR_CODES.VIEW_INVALIDATED);
    }
    if (error instanceof TraceUnavailableError) {
      return errorResult(503, TRACE_ERROR_CODES.READ_UNAVAILABLE);
    }
    throw error;
  }
}

// ─── Calls list + step detail handler ───────────────────────────────────────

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
  const prepared = await prepareReadScope({ view: "calls", query, subjectId: subject.subjectId, hasToken });
  if (!prepared.ok) return prepared.result;

  try {
    const computed = database.transaction(() => {
      const scope = prepared.scope;
      if (prepared.fresh) {
        const maxCallId = readMaxId(database, "access_log");
        const maxInquiryNo = readMaxInquiryNo(database);
        const maxAuthFailureId = readMaxId(database, "auth_failure_log");
        const sopCursor = readSopCursor(database);
        const membershipGeneration = readMembershipGeneration(database);
        scope.watermark = buildWatermarkFromFresh({
          maxCallId,
          maxInquiryNo,
          maxAuthFailureId,
          sopCursor,
          membershipGeneration,
          inputs: {
            store: scope.store,
            liveOperationIds: scope.liveOperationIds,
            asOfMs: scope.asOfMs,
            asOfIso: scope.asOfIso,
            expiresMonoMs: prepared.pendingTokenFields!.expiresMonoMs,
            issuedAt: scope.asOfIso,
            expiresAt: new Date(scope.asOfMs + TRACE_READ_TOKEN_TTL_MS).toISOString(),
            maxLedgerSeq: scope.watermark.maxLedgerSeq,
            bootId: scope.watermark.bootId,
            liveReadSeq: scope.watermark.liveReadSeq
          }
        });
        const payload = buildTokenPayload(scope);
        payload.e = prepared.pendingTokenFields!.expiresMonoMs;
        scope.token = encodeToken(payload);
      } else {
        const currentGeneration = readMembershipGeneration(database);
        if (currentGeneration !== scope.watermark.membershipGeneration) {
          throw Object.assign(new Error("generation_changed"), { __traceConflict: true });
        }
      }
      const watermark = scope.watermark;
      assertTraceWindowWithinCap(database, scope.filters, watermark);
      const rawRows = loadCallRows(database, scope.filters, watermark);
      const attributionRows = attachInquiryAttribution(database, rawRows);
      const { lites, rows } = prepareCallLites(database, attributionRows, watermark, {
        store: scope.store,
        liveOperationIds: scope.liveOperationIds,
        asOfIso: scope.asOfIso
      });

      const matchedLites: CallLite[] = [];
      const matchedRows: AnyRow[] = [];
      for (let index = 0; index < lites.length; index += 1) {
        const lite = lites[index]!;
        if (!callMatchesTraceFilters(lite, scope.filters)) continue;
        matchedLites.push(lite);
        matchedRows.push(rows[index]!);
      }

      const total = matchedLites.length;
      if (wantsStep) {
        const targetId = Number(String(query.eventId).trim());
        const targetIndex = matchedLites.findIndex((lite) => lite.id === targetId);
        if (targetIndex < 0) {
          throw Object.assign(new Error("record_not_found"), { __traceNotFound: true });
        }
        const lite = matchedLites[targetIndex]!;
        const row = matchedRows[targetIndex]!;
        const entry = mapLegacyCallEntry(database, row);
        entry.trace = {
          ...buildCallSummaryTrace(lite, scope.asOfIso),
          step: buildStepDTO(row, lite, scope.asOfIso)
        };
        const traceRead: TraceReadBlock = {
          schema_version: 1,
          readToken: scope.token,
          filters: scope.filters as Record<string, unknown>,
          watermark,
          hiddenCounts: null,
          completeness: buildCompleteness(
          database,
          scope.filters.since ?? scope.asOfIso,
          scope.filters.until ?? scope.asOfIso,
          scope.asOfIso
        )
        };
        return {
          total: 1,
          entries: [entry],
          authFailureCount: 0,
          projection: projectionStatusSafe(database, scope.store),
          summary: summarizeCalls([], 0),
          traceRead
        };
      }

      const pageLites = matchedLites.slice(offset, offset + limit);
      const pageRows = matchedRows.slice(offset, offset + limit);
      const callEntries = pageLites.map((lite, index) => {
        const entry = mapLegacyCallEntry(database, pageRows[index]!);
        entry.trace = buildCallSummaryTrace(lite, scope.asOfIso);
        return entry;
      });

      const includeAuthFailures = scope.filters.includeAuthFailures !== "0" && scope.filters.includeAuthFailures !== "false";
      const authFailureEntries = includeAuthFailures
        ? loadAuthFailures(database, scope.filters, watermark).slice(offset, offset + limit)
        : [];
      const merged = [...callEntries, ...authFailureEntries].sort((a, b) =>
        a.ts === b.ts ? 0 : a.ts < b.ts ? 1 : -1
      );

      const traceRead: TraceReadBlock = {
        schema_version: 1,
        readToken: scope.token,
        filters: scope.filters as Record<string, unknown>,
        watermark,
        hiddenCounts: null,
        completeness: buildCompleteness(
          database,
          scope.filters.since ?? scope.asOfIso,
          scope.filters.until ?? scope.asOfIso,
          scope.asOfIso
        )
      };

      return {
        total,
        entries: merged,
        authFailureCount: includeAuthFailures ? loadAuthFailures(database, scope.filters, watermark).length : 0,
        projection: projectionStatusSafe(database, scope.store),
        summary: summarizeCalls(matchedLites),
        traceRead
      };
    })();

    if (!liveFloorStillCovers(prepared.scope.watermark.liveReadSeq)) {
      return errorResult(409, TRACE_ERROR_CODES.VIEW_INVALIDATED);
    }
    if (prepared.scope.expiresMono !== undefined && monoNow() >= prepared.scope.expiresMono) {
      return errorResult(409, TRACE_ERROR_CODES.VIEW_EXPIRED);
    }
    return { status: 200, body: okBody(computed) };
  } catch (error) {
    if (error instanceof TraceWindowTooLargeError) return error.result;
    if ((error as { __traceConflict?: boolean })?.__traceConflict) {
      return errorResult(409, TRACE_ERROR_CODES.VIEW_INVALIDATED);
    }
    if ((error as { __traceNotFound?: boolean })?.__traceNotFound) {
      return errorResult(404, TRACE_ERROR_CODES.RECORD_NOT_FOUND);
    }
    if (error instanceof TraceUnavailableError) {
      return errorResult(503, TRACE_ERROR_CODES.READ_UNAVAILABLE);
    }
    throw error;
  }
}

function emptyCallsSummary(): AnyRow {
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

function summarizeCalls(lites: CallLite[], totalOverride?: number): AnyRow {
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

function loadAuthFailures(
  database: Database.Database,
  filters: CanonicalFilters,
  watermark: TraceReadWatermark
): AnyRow[] {
  if (!tableExists(database, "auth_failure_log")) return [];
  const conditions = ["id <= @maxAuthFailureId"];
  const params: Record<string, unknown> = { maxAuthFailureId: watermark.maxAuthFailureId };
  if (filters.since) { conditions.push("ts >= @since"); params.since = filters.since; }
  if (filters.until) { conditions.push("ts <= @until"); params.until = filters.until; }
  if (typeof filters.user === "string" && filters.user) { conditions.push("user_id = @user"); params.user = filters.user; }
  if (typeof filters.clientIp === "string" && filters.clientIp) {
    conditions.push("IFNULL(client_ip, '') LIKE @clientIp");
    params.clientIp = `%${filters.clientIp}%`;
  }
  const rows = database
    .prepare(
      `SELECT id, ts, reason, client_ip, user_agent, token_hash_prefix, user_id, token_label, request_id
         FROM auth_failure_log WHERE ${conditions.join(" AND ")} ORDER BY ts DESC, id DESC`
    )
    .all(params) as AnyRow[];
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

function buildCallSummaryTrace(lite: CallLite, asOfIso: string): TraceCallSummaryBlock {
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

function mapDetailCallLog(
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

function mergeSourcesWithForbidden(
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
        inputs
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
        store: inputs.store,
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

function lookupInquiryNoReadOnly(database: Database.Database, correlationKey: string): number | null {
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

// ─── Facets handler ─────────────────────────────────────────────────────────

export async function handleTraceFacets(input: {
  query: Record<string, any>;
  database: Database.Database;
  request: RequestLike;
}): Promise<TraceHandlerResult> {
  const { query, database, request } = input;
  const subject = resolveSubject(request);
  if (!subject.ok) return unauthorized();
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

  const prepared = await prepareReadScope({ view, query, subjectId: subject.subjectId, hasToken: true });
  if (!prepared.ok) return prepared.result;

  const observedAt = new Date().toISOString();
  const readToken = prepared.scope.token;
  const respond = (status: "ready" | "unavailable", values: Array<{ value: string; count: number }> | null, reason: string | null): TraceHandlerResult => {
    const data: TraceReadFacetResponse = {
      schema_version: 1,
      view,
      facet: facet as never,
      readToken,
      status,
      values,
      reason,
      observedAt
    };
    return { status: 200, body: okBody(data) };
  };

  const deadline = performance.now() + TRACE_FACET_BUDGET_MS;
  try {
    const result = database.transaction((): FacetComputeResult => {
      const scope = prepared.scope;
      const currentGeneration = readMembershipGeneration(database);
      if (currentGeneration !== scope.watermark.membershipGeneration) {
        throw Object.assign(new Error("generation_changed"), { __traceConflict: true });
      }
      const watermark = scope.watermark;
      assertTraceWindowWithinCap(database, scope.filters, watermark);
      if (view === "turns") {
        const evaluator = preparedDeliveryEvaluator({
          database,
          store: scope.store,
          operationIds: (database
            .prepare(
              `SELECT DISTINCT operation_id FROM access_log
                WHERE operation_id IS NOT NULL AND id <= ? LIMIT 20000`
            )
            .all(watermark.maxCallId) as AnyRow[]).map((row) => String(row.operation_id)),
          watermark,
          asOfMs: scope.asOfMs,
          liveOperationIds: scope.liveOperationIds
        });
        const { turns, tablesMap } = loadTurnsBase(database, scope.filters, watermark, evaluator);
        const legacyPass = (turn: WindowTurn) => turnLegacyFiltersPass(turn, scope.filters, { tablesMap, omit: facet });
        return countFacetFromTurns(turns, scope.filters, facet, legacyPass, deadline);
      }
      const rawRows = loadCallRows(database, scope.filters, watermark, facet);
      const attributionRows = attachInquiryAttribution(database, rawRows);
      const { lites } = prepareCallLites(database, attributionRows, watermark, {
        store: scope.store,
        liveOperationIds: scope.liveOperationIds,
        asOfIso: scope.asOfIso
      });
      const filtered = lites.filter((lite) => callMatchesTraceFilters(lite, scope.filters, facet));
      return countFacetFromCalls(filtered, scope.filters, facet, deadline);
    })();

    if (!liveFloorStillCovers(prepared.scope.watermark.liveReadSeq)) {
      return errorResult(409, TRACE_ERROR_CODES.VIEW_INVALIDATED);
    }
    if (prepared.scope.expiresMono !== undefined && monoNow() >= prepared.scope.expiresMono) {
      return errorResult(409, TRACE_ERROR_CODES.VIEW_EXPIRED);
    }
    if (result.status === "ready") return respond("ready", result.values, null);
    return respond("unavailable", null, result.reason);
  } catch (error) {
    if (error instanceof TraceWindowTooLargeError) return respond("unavailable", null, "window_too_large");
    if ((error as { __traceConflict?: boolean })?.__traceConflict) {
      return errorResult(409, TRACE_ERROR_CODES.VIEW_INVALIDATED);
    }
    if (error instanceof TraceUnavailableError) {
      return errorResult(503, TRACE_ERROR_CODES.READ_UNAVAILABLE);
    }
    return respond("unavailable", null, "read_failed");
  }
}
