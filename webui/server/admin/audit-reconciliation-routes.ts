/**
 * Lucy v0.25 — P0-4 审计只读对账展示：只读 API（E10 / E11）。
 *
 * Authority:
 *   - docs/specs/lucy-20261024-v0p25-audit-reconciliation-view-spec.md §4.3 / §5
 *
 * 端点：
 *   - GET /api/admin/audit/reconciliation/inquiries/:turnId
 *   - GET /api/admin/audit/reconciliation/usage
 *   - GET /api/admin/audit/reconciliation/export
 *
 * 约束：
 *   - **只读**：不写审计事实源、不改 ACL / 预算 / 数据面；
 *   - 要求管理员审计权限（`requireWebuiAuthHook` 已挂载，本路由再校验 actor 可解析）
 *     与 meta-audit（EA-11：读取敏感审计详情必须留痕；meta-audit 失败时**拒绝**该次读取，
 *     不静默放行）；
 *   - 游标分页并**声明是否完整**，不把当前页完整冒充全部匹配完整；
 *   - 投影未追平时正式模式**失败**（409），或显式标为诊断性不完整（`mode=diagnostic`），
 *     **不静默换用较新数据**。
 *
 * ⚠️ 接线说明：本文件导出 `registerAuditReconciliationRoutes(app)`，
 * 由父会话在 `webui/server/index.ts` 中调用（`server/index.ts` 归父会话所有，
 * 本轮不修改）。
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { randomUUID } from "node:crypto";
import { getAuditDb } from "./audit.js";
import { resolveTurnCorrelationKey } from "./audit-inquiry-serial.js";
import { getSecurityStore } from "../security/instance.js";
import { sha256Hex, stableJson } from "../config-digest.js";
import { trustedActorFromRequest } from "../security/request-actor.js";
// F-02：精确 as-of S 的证明由 P0-1 提供（P0-4 不自建第二套口径）。
import {
  buildDiagnosticIncomplete,
  createAsOfSStreamProver,
  projectAttributionAsOfS,
  type AsOfSProof
} from "../proxy/audit-as-of-proof.js";
import {
  RECONCILIATION_PROJECTION_DEADLINE_MS,
  buildReconciliationTimeRange,
  captureLedgerWatermarkSeq,
  computeReconciliationSnapshotId,
  createReconciliationContext,
  normalizeReconciliationFilter,
  resolveReconciliationWindowHours,
  waitUntilProjectionCovers,
  withFrozenAuditSnapshot,
  withFrozenAuditSnapshotAsync,
  type AuditCoverage,
  type Completeness,
  type MetricUnit,
  type ReconciliationContext,
  type ReconciliationFilterInput
} from "./reconciliation-context.js";
import {
  buildInquiryReconciliation,
  buildTableEvidenceSet,
  buildTableEvidenceSetYielding,
  collectUnplaceableRowIdsBatched,
  getReconciliationPorts,
  hasPositionedAccessLogRows,
  iterateAccessLogRowsBatched,
  groupSourceRowsByCall,
  isProtocolTool,
  paginateByKey,
  probeColumns,
  proveInquiryAsOfS,
  readSourceRowsForCalls,
  reconcileTokens,
  RECONCILIATION_BATCH_SIZE,
  type SourceRow,
  type AccessLogRow,
  type ActiveTokenObservation,
  type ConfiguredTokenIdentity,
  type ConfiguredTokenSnapshot,
  type UnknownIdentityObservation
} from "./reconciliation.js";
import {
  buildReconciliationCsvBundle,
  callAttemptRowsFrom,
  inquirySummaryRowFrom,
  tableListRowsFrom
} from "./reconciliation-csv.js";
import { yieldToEventLoop } from "./yield-slices.js";
import {
  buildCompletenessExplanation,
  type CompletenessExplanationInput
} from "./reconciliation-completeness.js";
import {
  CLOSURE_DIMENSIONS,
  buildClosureCsvFiles,
  buildClosureDetail,
  buildClosureManifest,
  buildClosureSummary,
  type ClosurePageInfo
} from "./reconciliation-closure-pack.js";

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 500;

/**
 * REQ-0314 PR2 ASPG-11: chunked + macrotask-yielding wrapper around
 * `readSourceRowsForCalls` so a wide reconciliation window never issues 65
 * synchronous `IN (...)` source queries in a single event-loop tick.
 */
async function readSourceRowsForCallsYielding(
  database: import("better-sqlite3").Database,
  callIds: number[],
  seqUpperBound?: number
): Promise<SourceRow[]> {
  if (callIds.length === 0) return [];
  const rows: SourceRow[] = [];
  const CHUNK = RECONCILIATION_BATCH_SIZE;
  for (let start = 0; start < callIds.length; start += CHUNK) {
    rows.push(
      ...readSourceRowsForCalls(database, callIds.slice(start, start + CHUNK), seqUpperBound)
    );
    await yieldToEventLoop();
  }
  rows.sort((a, b) => a.id - b.id);
  return rows;
}

type ReconciliationMode = "complete" | "diagnostic";

function boundedLimit(raw: string | undefined): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_PAGE_SIZE;
  return Math.min(parsed, MAX_PAGE_SIZE);
}

function readMode(raw: string | undefined): ReconciliationMode {
  return raw === "diagnostic" ? "diagnostic" : "complete";
}

function readExportPack(raw: string | undefined): "closure_v1" | null | "invalid" {
  if (raw === undefined || raw.trim() === "") return null;
  return raw.trim() === "closure_v1" ? "closure_v1" : "invalid";
}

type ReconciliationErrorWithCompleteness = Error & {
  code?: string;
  completenessInput?: Partial<CompletenessExplanationInput>;
};

function attachCompleteness(
  error: ReconciliationErrorWithCompleteness,
  input: Partial<CompletenessExplanationInput>
): ReconciliationErrorWithCompleteness {
  error.completenessInput = input;
  return error;
}

function reconciliationErrorDetail(
  error: unknown,
  mode: ReconciliationMode
): { completenessExplanation: ReturnType<typeof buildCompletenessExplanation> } | undefined {
  const completenessInput = (error as ReconciliationErrorWithCompleteness | null)?.completenessInput;
  if (!completenessInput) return undefined;
  return {
    completenessExplanation: buildCompletenessExplanation({ ...completenessInput, mode })
  };
}

function logReconciliationCompleteness(
  request: FastifyRequest,
  endpoint: string,
  explanation: ReturnType<typeof buildCompletenessExplanation>
): void {
  // REQ-0289 D4 — sanitized enums/counts only, on the existing request log.
  request.log.info(
    {
      endpoint,
      completenessStatus: explanation.status,
      reasonCodes: explanation.missing.map((item) => item.code),
      watermarkSeq: explanation.covers.watermarkSeq
    },
    "audit-reconciliation completeness"
  );
}

function asOfSUnprovableError(
  context: ReconciliationContext,
  coverage: ReconciliationContextBundle["coverage"],
  asOfProof: unknown
): ReconciliationErrorWithCompleteness {
  const error = new Error("as_of_s_unprovable") as ReconciliationErrorWithCompleteness;
  error.code = "RECONCILIATION_AS_OF_S_UNPROVABLE";
  return attachCompleteness(error, {
    context,
    projectionCoverage: coverage,
    asOfProof: asOfProof as CompletenessExplanationInput["asOfProof"]
  });
}

function appendAsOfBound(
  conditions: string[],
  params: Record<string, unknown>,
  columns: Set<string>,
  context: ReconciliationContext
): void {
  if (columns.has("ledger_seq")) {
    // Unary `+` keeps time-windowed scans on `idx_al_ts` instead of
    // `idx_al_ledger_seq` (REQ-0314 PR2 ASPG-11).
    conditions.push("+ledger_seq <= @watermarkSeq");
    params.watermarkSeq = context.watermarkSeq;
    return;
  }
  // Only an explicitly diagnostic context can reach this fallback; complete
  // mode fails while opening the context when ledger_seq is unavailable.
  conditions.push("id <= @rowBound");
  params.rowBound = context.rowBoundAccessLogId;
}

// REQ-0314 T9: unplaceable rows are collected via `collectUnplaceableRowIdsBatched`
// (keyset cursor, bounded memory) inside `collectUsageRows`.

/**
 * 权限 + meta-audit 前置检查。
 *
 * - actor 不可解析 → 401（不猜身份）；
 * - 安全账本不可用 → 503（无法记录 meta-audit，拒绝敏感读取，EA-11 闭环）；
 * - meta-audit 写入失败 → 503（**不静默放行**）。
 */
async function requireAdminAuditRead(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<{ ok: true; actor: ReturnType<typeof trustedActorFromRequest> } | { ok: false }> {
  let actor: ReturnType<typeof trustedActorFromRequest>;
  try {
    actor = trustedActorFromRequest(request);
  } catch {
    reply.code(401);
    return { ok: false };
  }

  const security = await getSecurityStore();
  if (!security.ok) {
    reply.code(503);
    return { ok: false };
  }

  // ★ D-25：meta-audit 的 event_id 必须**跨进程重启唯一**。
  //
  // Fastify 的 `request.id` 是**每进程计数器**（base-36）：进程重启后从低位重新走，
  // 会复用上一轮用过的 id。而 `security_events.event_id` 是 `TEXT NOT NULL UNIQUE` 列
  // → 重启后凡是复用过的 request id 都会撞唯一约束 → store 抛 SECURITY_CONFLICT
  // → 本守卫把「安全账本不可用」与「id 撞车」混为一谈，把一次合法的管理员读取
  // 误判成 503 RECONCILIATION_READ_REFUSED。
  //
  // 实证（2026-10-25 W6 重建后冒烟）：W4 那轮写过 reconciliation-read-req-9 / -req-d；
  // 重建后计数器重新走到 req-9 / req-d 时，这两次读取 503，其余 200。
  //
  // 修法：每次读取用随机 UUID 派生唯一 id；`request.id` 降级为**可追溯信息**
  // （trace_id 与 object_hash 都保留它），不再承担唯一性职责。
  const readToken = randomUUID();
  const requestRef = String(request.id ?? "");

  const meta = await security.value.appendEvent({
    eventId: `reconciliation-read-${readToken}`,
    operationId: `audit-reconciliation-read-${readToken}`,
    phase: "result",
    actor: actor.actorId,
    actorType: actor.actorType,
    traceId: requestRef,
    auditEventKind: "audit_management",
    objectHash: sha256Hex(
      stableJson({ url: request.url, actor: actor.actorId, at: requestRef || null })
    ),
    resultSummary: "audit-reconciliation read"
  });
  if (!meta.ok) {
    reply.code(503);
    return { ok: false };
  }
  return { ok: true, actor };
}

/**
 * 四子域 completeness 的占位。
 *
 * Spec §3.1 要求「保留旧 complete 与四子域」；四子域的**权威生产者是 P0-1 的 S05
 * summarize**（本页面不重算）。在 S05 接线之前，本页**不宣称完整**：
 * `complete=false` + 明确原因，而不是给出一个看起来已核验的 `true`。
 *
 * ⚠️ 父会话接线点：接入 P0-1 的 S05 summarize 后，用其结果替换本函数。
 */
function emptyCompleteness(reasons: string[]): Completeness {
  const allReasons = [...reasons, "sub_domains_not_evaluated_by_this_view"];
  return {
    complete: false,
    combined_complete: false,
    dataScope: { ok: false, reason: allReasons[0] ?? "not_evaluated" },
    associationQuality: {
      confirmed: 0,
      candidate: 0,
      unassigned: 0,
      conflict: 0,
      legacy_unverified: 0
    },
    clientCoverage: { observed: false, gapWindows: [], unknownReason: "not_evaluated" },
    integrityVerification: { fileHashOk: false, relationCheckOk: false },
    reasons: allReasons
  };
}

function emptyAuditCoverage(): AuditCoverage {
  return {
    version: "not_connected",
    seqUpperBound: 0,
    checks: [],
    allConclusive: false,
    combined: "unknown"
  };
}

export type ReconciliationContextBundle = {
  context: ReconciliationContext;
  coverage: { covered: boolean; reason: string; cursor: number; lag: number };
};

/**
 * 构造统一对账上下文（E2 + E3）。
 *
 * 顺序：捕获账本上界 S → 等待投影追平 S → 冻结快照 → 冻结上下文。
 * 投影未追平时：**正式模式抛错**（由调用方转 409），诊断模式显式标注。
 */
export async function openReconciliationContext(input: {
  filter: ReconciliationFilterInput;
  metricUnit: MetricUnit;
  mode: ReconciliationMode;
  instanceId?: string;
}): Promise<ReconciliationContextBundle> {
  const windowHours = resolveReconciliationWindowHours(input.filter);
  if (!windowHours.ok) {
    const error = new Error("window_hours_invalid") as Error & { code?: string };
    error.code = windowHours.code;
    throw error;
  }
  const filter = normalizeReconciliationFilter(input.filter);
  const timeRange = buildReconciliationTimeRange(filter, Date.now(), windowHours.windowHours);

  const security = await getSecurityStore();
  if (!security.ok) {
    const error = new Error("security_store_unavailable") as Error & { code?: string };
    error.code = "RECONCILIATION_SECURITY_STORE_UNAVAILABLE";
    throw error;
  }
  const watermark = captureLedgerWatermarkSeq(security.value);
  if (!watermark.ok) {
    const error = new Error(watermark.reason) as Error & { code?: string };
    error.code = "RECONCILIATION_SECURITY_STORE_UNAVAILABLE";
    throw error;
  }

  const database = await getAuditDb();
  const coverage = await waitUntilProjectionCovers({
    store: security.value,
    target: database,
    watermarkSeq: watermark.watermarkSeq,
    deadlineMs: RECONCILIATION_PROJECTION_DEADLINE_MS
  });

  const reasons: string[] = [];
  if (!coverage.covered) reasons.push(`projection_not_covered:${coverage.reason}`);
  if (input.mode === "complete" && !coverage.covered) {
    const error = new Error("projection_not_covered") as ReconciliationErrorWithCompleteness;
    error.code = "RECONCILIATION_PROJECTION_NOT_COVERED";
    throw attachCompleteness(error, {
      watermarkSeq: watermark.watermarkSeq,
      metricUnit: input.metricUnit,
      timeRange,
      filter,
      projectionCoverage: { covered: coverage.covered, reason: coverage.reason }
    });
  }

  const snapshot = withFrozenAuditSnapshot(database, () => {
    const info = probeColumns(database, "access_log");
    if (!info.has("id")) return { rowBound: 0, matchedRowCount: 0, hasLedgerSeq: false };
    const row = database.prepare("SELECT IFNULL(MAX(id), 0) AS m FROM access_log").get() as {
      m: number;
    };
    const rowBound = Number(row.m ?? 0);
    const hasLedgerSeq = info.has("ledger_seq");
    // D-20: MAX(id) is only a snapshot identifier. Row membership is bounded
    // by the canonical ledger sequence S, never by the projection's own id.
    const countRow = hasLedgerSeq
      ? database.prepare("SELECT COUNT(*) AS c FROM access_log WHERE ledger_seq <= ?").get(
          watermark.watermarkSeq
        )
      : database.prepare("SELECT COUNT(*) AS c FROM access_log WHERE id <= ?").get(rowBound);
    return {
      rowBound,
      matchedRowCount: Number((countRow as { c: number }).c ?? 0),
      hasLedgerSeq
    };
  });

  if (!snapshot.hasLedgerSeq) reasons.push("ledger_seq_column_unavailable");
  if (input.mode === "complete" && !snapshot.hasLedgerSeq) {
    const error = new Error("ledger_seq_column_unavailable") as ReconciliationErrorWithCompleteness;
    error.code = "RECONCILIATION_LEDGER_SEQ_UNAVAILABLE";
    throw attachCompleteness(error, {
      watermarkSeq: watermark.watermarkSeq,
      metricUnit: input.metricUnit,
      timeRange,
      filter,
      projectionCoverage: { covered: coverage.covered, reason: coverage.reason },
      ledgerSeqUnavailable: true
    });
  }

  const completeness = emptyCompleteness(reasons);
  completeness.dataScope = {
    ok: coverage.covered && snapshot.hasLedgerSeq,
    reason: coverage.covered && snapshot.hasLedgerSeq
      ? null
      : !snapshot.hasLedgerSeq
        ? "ledger_seq_column_unavailable"
        : `projection_not_covered:${coverage.reason}`
  };
  const contextInput = {
    instanceId: input.instanceId ?? resolveInstanceId(),
    filter,
    timeRange,
    watermarkSeq: watermark.watermarkSeq,
    snapshotId: computeReconciliationSnapshotId({
      watermarkSeq: watermark.watermarkSeq,
      filter,
      rowBoundAccessLogId: snapshot.rowBound,
      matchedRowCount: snapshot.matchedRowCount
    }),
    rowBoundAccessLogId: snapshot.rowBound,
    metricUnit: input.metricUnit,
    completeness
  };
  const preliminary = createReconciliationContext({
    ...contextInput,
    auditCoverage: emptyAuditCoverage()
  });
  // D-26: use the configured P0-1 S05 port even before an inquiry scopes the
  // units. Only projection catch-up has context-level independent evidence;
  // the other checks are deliberately reported as unknown by the adapter.
  const auditCoverage = getReconciliationPorts().auditCoverage.summarizeCoverage(preliminary, {
    units: []
  });
  const context = createReconciliationContext({ ...contextInput, auditCoverage });

  return {
    context,
    coverage: {
      covered: coverage.covered,
      reason: coverage.reason,
      cursor: coverage.cursor,
      lag: coverage.lag
    }
  };
}

function resolveInstanceId(): string {
  return process.env.LUCY_AGENT_AUDIT_INSTANCE_ID ?? "lucy-default";
}

type UsageRow = {
  unitId: string;
  ts: string;
  tool: string;
  turnId: string | null;
  tokenIdentity: string | null;
  tokenIdentityKind: "hash_prefix" | "credential_principal_id" | null;
  protocol: boolean;
};

/**
 * 读取窗口内的调用行并派生 Token 观察。
 *
 * 活跃 Token 只统计**至少一个独立工具调用**的身份；协议事件单独计数，不偷换分母。
 * `credential_principal_id` 缺列或全 NULL 时回落到 `token_hash_prefix`；
 * 前缀存在碰撞风险时以 `identityAmbiguity` 标注（不静默当成确定身份）。
 */
async function collectUsageRows(
  database: import("better-sqlite3").Database,
  context: ReconciliationContext
): Promise<{
  rows: UsageRow[];
  protocolEventCount: number;
  scopeRows: AccessLogRow[];
  unplaceableRowIds: number[];
  asOfProof: AsOfSProof;
}> {
  const info = probeColumns(database, "access_log");
  // 审计库尚无 access_log 表（新库 / 未初始化）：返回空集合而不是 500。
  if (!info.has("id")) {
    const prover = createAsOfSStreamProver({
      db: database,
      seqUpperBound: context.watermarkSeq,
      unplaceableRowIds: []
    });
    return {
      rows: [],
      protocolEventCount: 0,
      scopeRows: [],
      unplaceableRowIds: [],
      asOfProof: prover.finalize()
    };
  }
  // 筛选条件与账本上界分开构造：同一筛选还要用来查「命中范围但位置不可判定」
  // 的行（F-02），否则视图会静默丢掉它们并自称完整。
  const filterConditions = ["ts >= @from", "ts < @to"];
  const params: Record<string, unknown> = {
    from: context.timeRange.from,
    to: context.timeRange.to
  };
  if (context.filter.user) {
    filterConditions.push("user_id = @user");
    params.user = context.filter.user;
  }
  if (context.filter.tool) {
    filterConditions.push("tool = @tool");
    params.tool = context.filter.tool;
  }
  if (context.filter.outcome) {
    filterConditions.push("outcome = @outcome");
    params.outcome = context.filter.outcome;
  }
  if (context.filter.tokenHashPrefix && info.has("token_hash_prefix")) {
    filterConditions.push("token_hash_prefix = @tokenHashPrefix");
    params.tokenHashPrefix = context.filter.tokenHashPrefix;
  }
  if (context.filter.sessionId && info.has("lucy_session_id")) {
    filterConditions.push("lucy_session_id = @sessionId");
    params.sessionId = context.filter.sessionId;
  }
  if (context.filter.platform && info.has("lucy_platform")) {
    filterConditions.push("lucy_platform = @platform");
    params.platform = context.filter.platform;
  }
  const conditions = [...filterConditions];
  appendAsOfBound(conditions, params, info, context);
  // REQ-0314 T9: keyset-batched unplaceable-row collection.
  const unplaceableRowIds = await collectUnplaceableRowIdsBatched(database, {
    where: filterConditions.join(" AND "),
    params,
    columns: info
  });

  // REQ-0289 closure pack needs the verifiable identity / primary-status
  // columns from the same frozen scope rows; missing columns stay NULL.
  const projection = [
    "id",
    "ts",
    "tool",
    "lucy_turn_id",
    "token_hash_prefix",
    "credential_principal_id",
    "ledger_seq",
    "user_id",
    "request_id",
    "outcome",
    "decision_reason",
    "error_detail",
    "duration_ms",
    "response_row_count",
    "lucy_session_id",
    "lucy_platform",
    "client",
    "token_label",
    "attempt_id",
    "parent_attempt_id",
    "association_status",
    "effective_turn_id",
    "original_turn_id",
    "event_type",
    "turn_wall_clock_ms",
    "primary_status",
    "authorization_status",
    "execution_status",
    "delivery_status",
    "actor_id",
    "actor_kind",
    "matched_role_id",
    "reported_role",
    "reported_client",
    "inferred_client",
    "tables"
  ]
    .map((column) => (info.has(column) ? column : `NULL AS ${column}`))
    .join(", ");

  // REQ-0314 T9: stream keyset batches, project attribution per batch, and
  // accumulate the as-of S proof without one full-window `.all()` call.
  const prover = createAsOfSStreamProver({
    db: database,
    seqUpperBound: context.watermarkSeq,
    unplaceableRowIds
  });
  const usageRows: UsageRow[] = [];
  const scopeRows: AccessLogRow[] = [];
  // `conditions` embeds `+ledger_seq <= @watermarkSeq` (applyAsOf: false). When
  // no row is positioned yet, that predicate rejects the whole window; skip the
  // synchronous window-wide scan and let the proof report unplaceable rows only.
  const scopeCanMatch = !info.has("ledger_seq") || hasPositionedAccessLogRows(database);
  const scopeBatches = scopeCanMatch
    ? iterateAccessLogRowsBatched(database, {
        where: conditions.join(" AND "),
        params,
        applyAsOf: false,
        projectionSql: projection
      })
    : null;
  for await (const batch of scopeBatches ?? []) {
    // 与问询详情同一套前像：用量行和随后的证明都看回放后的问询编号。
    const projected = projectAttributionAsOfS(database, batch, context.watermarkSeq);
    prover.addBatch({
      rows: projected.rows.map((row) => ({
        id: Number(row.id),
        ledgerSeq:
          row.ledger_seq === null || row.ledger_seq === undefined ? null : Number(row.ledger_seq),
        turnId: row.lucy_turn_id ?? null
      })),
      replayedMutationIds: projected.replayedMutationIds,
      excludedSourceIds: projected.excludedSourceIds
    });
    for (const row of projected.rows) {
      scopeRows.push(row);
      const tool = String(row.tool ?? "");
      const principal = row.credential_principal_id ?? null;
      const prefix = row.token_hash_prefix ?? null;
      usageRows.push({
        unitId: String(row.id),
        ts: String(row.ts ?? ""),
        tool,
        turnId: row.lucy_turn_id ? String(row.lucy_turn_id) : null,
        tokenIdentity: principal ?? prefix,
        tokenIdentityKind: principal ? "credential_principal_id" : prefix ? "hash_prefix" : null,
        protocol: isProtocolTool(tool)
      });
    }
    await yieldToEventLoop();
  }

  return {
    rows: usageRows,
    protocolEventCount: usageRows.filter((row) => row.protocol).length,
    // F-02：同一批已回放的范围行，供 as-of S 证明使用。
    scopeRows,
    // F-02：命中筛选但位置不可判定的行（视图范围不可证明完整）。
    unplaceableRowIds,
    asOfProof: prover.finalize()
  };
}

async function buildTokenReconciliationInput(
  usageRows: UsageRow[],
  protocolEventCount: number
): Promise<{
  active: ActiveTokenObservation[];
  unknownIdentity: UnknownIdentityObservation[];
}> {
  const activeMap = new Map<string, ActiveTokenObservation>();
  const unknownRequests = new Set<string>();
  let unknownCallCount = 0;
  let unknownLastSeen: string | null = null;

  for (let start = 0; start < usageRows.length; start += RECONCILIATION_BATCH_SIZE) {
    const slice = usageRows.slice(start, start + RECONCILIATION_BATCH_SIZE);
    for (const row of slice) {
      if (row.protocol) continue; // 协议行不进入业务工具调用分母
      if (!row.tokenIdentity) {
        unknownCallCount += 1;
        unknownRequests.add(row.unitId);
        if (!unknownLastSeen || row.ts > unknownLastSeen) unknownLastSeen = row.ts;
        continue;
      }
      const key = `${row.tokenIdentityKind ?? "hash_prefix"}:${row.tokenIdentity}`;
      const existing = activeMap.get(key);
      if (existing) {
        existing.toolCallCount += 1;
        if (!existing.firstSeenAt || row.ts < existing.firstSeenAt) existing.firstSeenAt = row.ts;
        if (!existing.lastSeenAt || row.ts > existing.lastSeenAt) existing.lastSeenAt = row.ts;
        continue;
      }
      activeMap.set(key, {
        identity: row.tokenIdentity,
        identityKind: row.tokenIdentityKind ?? "hash_prefix",
        toolCallCount: 1,
        firstSeenAt: row.ts,
        lastSeenAt: row.ts
      });
    }
    await yieldToEventLoop();
  }

  const active: ActiveTokenObservation[] = [...activeMap.values()].map((observation) => ({
    identity: observation.identity,
    identityKind: observation.identityKind,
    toolCallCount: observation.toolCallCount,
    firstSeenAt: observation.firstSeenAt,
    lastSeenAt: observation.lastSeenAt
  }));

  const unknownIdentity: UnknownIdentityObservation[] =
    unknownCallCount > 0
      ? [
          {
            reason: "missing_persistent_identity",
            callCount: unknownCallCount,
            distinctRequestIds: unknownRequests.size,
            lastSeenAt: unknownLastSeen
          }
        ]
      : [];

  return { active, unknownIdentity };
}

/**
 * 把配置里的 Token 哈希规范成与运行时**完全一致**的形态。
 *
 * 运行时的 `identity.ts` 用 `"sha256:" + sha256(明文)`，写入审计的
 * `token_hash_prefix` 是该哈希的前 19 字符（`sha256:` + 13 位 hex）。
 * 配置里的 `token.hash` 可能是：
 *   - `"sha256:<hex>"`（标准）
 *   - 裸 `<hex>`（无 scheme）
 *   - `{ sha256: "<hex>" }`（对象形态）
 * 三种都要归一到同一个身份，否则对账会把配置 Token 误判为「未活跃」。
 *
 * 口径与 `server/proxy/identity.ts` 的 `configuredTokenHashes()` 保持一致
 * （只做身份归一，不做明文比较）。
 */
export function canonicalConfiguredHash(raw: unknown): string | null {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    return trimmed.toLowerCase().startsWith("sha256:") ? trimmed : `sha256:${trimmed}`;
  }
  if (raw && typeof raw === "object") {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (key.toLowerCase() !== "sha256") continue;
      if (typeof value === "string" || typeof value === "number") {
        return `sha256:${String(value).trim()}`;
      }
    }
  }
  return null;
}

/**
 * 读取当前配置快照（access.yaml）。
 *
 * 配置读不到时**不补造**：返回空快照并把差异集合标为不可观测。
 */
async function readConfiguredTokenSnapshot(): Promise<ConfiguredTokenSnapshot> {
  const capturedAt = new Date().toISOString();
  try {
    const { readAccessYaml } = await import("./access-config.js");
    const { resolveProjectRoot } = await import("../project.js");
    const root = await resolveProjectRoot();
    const file = await readAccessYaml(root);
    const tokens: ConfiguredTokenIdentity[] = [];
    for (const user of file.config.users ?? []) {
      const enabled = user.enabled !== false;
      for (const token of user.tokens ?? []) {
        const canonical = canonicalConfiguredHash(token.hash);
        if (!canonical) continue;
        tokens.push({
          identity: canonical.slice(0, 19),
          identityKind: "hash_prefix",
          userId: user.id,
          label: token.label ?? null,
          enabled,
          expired: isExpired(token.expires_at ?? null),
          createdAt: token.created ?? null
        });
      }
    }
    const prefixes = new Map<string, number>();
    for (const token of tokens) {
      prefixes.set(token.identity, (prefixes.get(token.identity) ?? 0) + 1);
    }
    const identityAmbiguity = [...prefixes.values()].some((count) => count > 1);
    return {
      capturedAt,
      configVersion: file.version,
      tokens,
      identityAmbiguity,
      available: true
    };
  } catch (error) {
    // 配置读不到 ≠ 配置了 0 个 Token。
    // 返回**空**快照并标记不可观测；消费方必须据此把计数显示为「不可观测」，
    // 而不是 0（Spec §2.4／§2.6：空值、0 与未知不得混用）。
    return {
      capturedAt,
      configVersion: null,
      tokens: [],
      identityAmbiguity: false,
      available: false,
      unavailableReason:
        error instanceof Error ? `${error.name}: ${error.message}` : "configuration_unreadable"
    };
  }
}

function isExpired(expiresAt: string | null): boolean {
  if (!expiresAt) return false;
  const parsed = Date.parse(expiresAt);
  if (Number.isNaN(parsed)) return false;
  return parsed < Date.now();
}

type ClosureExportRequest = FastifyRequest<{
  Querystring: ReconciliationFilterInput & {
    mode?: string;
    limit?: string;
    cursor?: string;
    pack?: string;
  };
}>;

/**
 * REQ-0289 — closure evidence pack. Builds the four-dimension summary and the
 * current paged detail from the same frozen as-of-S scope rows as usage/export;
 * pagination only limits the detail page, while summaries always cover the
 * full matched set and disclose page progress through completenessExplanation.
 */
async function buildClosureExportData(input: {
  request: ClosureExportRequest;
  mode: ReconciliationMode;
  bundle: ReconciliationContextBundle;
  database: import("better-sqlite3").Database;
}): Promise<{ ok: true; data: Record<string, unknown> }> {
  const { request, mode, bundle, database } = input;
  const limit = boundedLimit(request.query.limit);
  const cursor = request.query.cursor ?? null;
  const built = await withFrozenAuditSnapshotAsync(database, async () => {
    const usage = await collectUsageRows(database, bundle.context);
    const page = paginateByKey({
      items: usage.scopeRows,
      keyOf: (row) => `${row.ts}::${row.id}`,
      cursor,
      limit
    });
    const sourcesAll = groupSourceRowsByCall(
      await readSourceRowsForCallsYielding(
        database,
        usage.scopeRows.map((row) => row.id),
        bundle.context.watermarkSeq
      )
    );
    const sourcesPage = groupSourceRowsByCall(
      await readSourceRowsForCallsYielding(
        database,
        page.items.map((row) => row.id),
        bundle.context.watermarkSeq
      )
    );
    const asOfProof = usage.asOfProof;
    const differences =
      usage.unplaceableRowIds.length > 0
        ? [
            {
              id: "unpositioned_row",
              detail: "命中筛选但缺少账本序号，无法按 S 定位",
              affectedCallIds: usage.unplaceableRowIds.map(String)
            }
          ]
        : [];
    const summary = buildClosureSummary({
      context: bundle.context,
      rows: usage.scopeRows,
      sourcesByCall: sourcesAll,
      differences
    });
    const detail = buildClosureDetail({
      context: bundle.context,
      rows: page.items,
      sourcesByCall: sourcesPage
    });
    return { page, asOfProof, summary, detail };
  });

  if (!built.asOfProof.ok && mode === "complete") {
    throw asOfSUnprovableError(bundle.context, bundle.coverage, built.asOfProof);
  }
  const pageInfo: ClosurePageInfo = {
    limit,
    cursor,
    nextCursor: built.page.nextCursor,
    returned: built.page.returned,
    totalMatched: built.page.totalMatched,
    complete: built.page.complete
  };
  const completenessExplanation = buildCompletenessExplanation({
    mode,
    context: bundle.context,
    projectionCoverage: bundle.coverage,
    asOfProof: built.asOfProof,
    page: {
      returned: pageInfo.returned,
      totalMatched: pageInfo.totalMatched,
      nextCursor: pageInfo.nextCursor,
      complete: pageInfo.complete
    }
  });
  logReconciliationCompleteness(request, "export_closure_v1", completenessExplanation);
  const files = buildClosureCsvFiles({
    context: bundle.context,
    summary: built.summary,
    detail: built.detail
  });
  const manifest = buildClosureManifest({
    context: bundle.context,
    files,
    exclusions: [
      {
        id: "inquiry_level_csv_not_in_closure_pack",
        detail: "closure_v1 仅输出四维证据包；既有五类 CSV 请使用不带 pack 的 export"
      }
    ],
    page: pageInfo,
    completenessExplanation
  });
  const dimensions = Object.fromEntries(
    CLOSURE_DIMENSIONS.map((dimension) => [
      dimension,
      {
        summary: built.summary.filter((row) => row.dimension === dimension),
        detail: built.detail.filter((row) => row.dimension === dimension)
      }
    ])
  );
  return {
    ok: true,
    data: {
      reconciliationContext: bundle.context,
      projectionCoverage: bundle.coverage,
      asOfProof: built.asOfProof,
      diagnosticIncomplete: built.asOfProof.ok ? null : buildDiagnosticIncomplete(built.asOfProof),
      completenessExplanation,
      page: pageInfo,
      closure: {
        pack: "closure_v1",
        completenessExplanation,
        page: pageInfo,
        dimensions
      },
      files: files.map((file) => ({
        name: file.name,
        rowCount: file.rowCount,
        sha256: file.sha256,
        csv: file.csv
      })),
      manifest
    }
  };
}

export function registerAuditReconciliationRoutes(app: FastifyInstance): void {
  // ── ① 问询详情 ────────────────────────────────────────────────────────────
  app.get<{
    Params: { turnId: string };
    Querystring: { mode?: string };
  }>("/api/admin/audit/reconciliation/inquiries/:turnId", async (request, reply) => {
    const guard = await requireAdminAuditRead(request, reply);
    if (!guard.ok) {
      return {
        ok: false,
        error: {
          code: "RECONCILIATION_READ_REFUSED",
          message: "无法确认管理员身份或无法记录 meta-audit，拒绝本次对账读取"
        }
      };
    }

    const requestedTurnId = request.params.turnId?.trim();
    if (!requestedTurnId) {
      reply.code(400);
      return { ok: false, error: { code: "TURN_ID_REQUIRED" } };
    }

    const mode = readMode(request.query.mode);
    try {
      const database = await getAuditDb();
      let turnId = requestedTurnId;
      if (/^\d+$/.test(requestedTurnId)) {
        const resolved = resolveTurnCorrelationKey(database, requestedTurnId);
        if (!resolved) {
          reply.code(404);
          return { ok: false, error: { code: "TURN_NOT_FOUND" } };
        }
        turnId = resolved;
      }
      const bundle = await openReconciliationContext({
        filter: { turnId },
        metricUnit: "tool_call",
        mode
      });
      const detail = withFrozenAuditSnapshot(database, () =>
        buildInquiryReconciliation({ db: database, context: bundle.context, turnId })
      );
      // F-02：精确 as-of S 证明（范围 = 该问询读到的同一批行）。
      const asOfProof = withFrozenAuditSnapshot(database, () =>
        proveInquiryAsOfS(database, bundle.context, turnId)
      );
      if (!asOfProof.ok && mode === "complete") {
        throw asOfSUnprovableError(bundle.context, bundle.coverage, asOfProof);
      }
      const completenessExplanation = buildCompletenessExplanation({
        mode,
        context: bundle.context,
        projectionCoverage: bundle.coverage,
        asOfProof
      });
      logReconciliationCompleteness(request, "inquiries", completenessExplanation);
      return {
        ok: true,
        data: {
          reconciliationContext: bundle.context,
          projectionCoverage: bundle.coverage,
          asOfProof,
          diagnosticIncomplete: asOfProof.ok ? null : buildDiagnosticIncomplete(asOfProof),
          completenessExplanation,
          inquiry: detail
        }
      };
    } catch (error) {
      const code = (error as { code?: string }).code;
      const completenessDetail = reconciliationErrorDetail(error, mode);
      if (completenessDetail) {
        logReconciliationCompleteness(request, "error", completenessDetail.completenessExplanation);
      }
      if (code === "RECONCILIATION_PROJECTION_NOT_COVERED") {
        reply.code(409);
        return {
          ok: false,
          error: {
            code,
            message: "投影未追平账本上界 S，正式对账读取失败（不静默换用较新数据）",
            ...(completenessDetail ? { detail: completenessDetail } : {})
          }
        };
      }
      if (code === "RECONCILIATION_LEDGER_SEQ_UNAVAILABLE") {
        reply.code(409);
        return {
          ok: false,
          error: { code, message: "审计行缺少账本序号，无法证明对账范围完整" }
        };
      }
      if (code === "RECONCILIATION_AS_OF_S_UNPROVABLE") {
        reply.code(409);
        return {
          ok: false,
          error: {
            code,
            message: "无法证明基础事实、归属修订、关联与聚合可按账本上界 S 精确重建，正式对账读取失败",
            ...(completenessDetail ? { detail: completenessDetail } : {})
          }
        };
      }
      if (code === "RECONCILIATION_SECURITY_STORE_UNAVAILABLE") {
        reply.code(503);
        return { ok: false, error: { code, message: "安全账本不可用，无法确定账本上界" } };
      }
      reply.code(500);
      return { ok: false, error: { code: "RECONCILIATION_READ_FAILED" } };
    }
  });

  // ── ② 使用概况（Token 对账 + 完整表排行 + 差异集合） ─────────────────────
  app.get<{
    Querystring: ReconciliationFilterInput & { mode?: string; limit?: string; cursor?: string };
  }>("/api/admin/audit/reconciliation/usage", async (request, reply) => {
    const guard = await requireAdminAuditRead(request, reply);
    if (!guard.ok) {
      return {
        ok: false,
        error: {
          code: "RECONCILIATION_READ_REFUSED",
          message: "无法确认管理员身份或无法记录 meta-audit，拒绝本次对账读取"
        }
      };
    }

    const mode = readMode(request.query.mode);
    try {
      const bundle = await openReconciliationContext({
        filter: request.query,
        metricUnit: "tool_call",
        mode
      });
      const database = await getAuditDb();
      const configured = await readConfiguredTokenSnapshot();
      const usage = await withFrozenAuditSnapshotAsync(database, async () => {
        const rows = await collectUsageRows(database, bundle.context);
        const tokenInput = await buildTokenReconciliationInput(rows.rows, rows.protocolEventCount);
        const tokenReconciliation = reconcileTokens({
          context: bundle.context,
          configured,
          active: tokenInput.active,
          unknownIdentity: tokenInput.unknownIdentity,
          protocolEventCount: rows.protocolEventCount
        });
        // 完整表排行（Spec §3.4／§4.2）：与问询详情共用同一份表身份推导。
        // 读的是**同一批已筛选、已回放的范围行**，不另起一次查询，也不另造一套口径。
        const sourcesByCall = groupSourceRowsByCall(
          await readSourceRowsForCallsYielding(
            database,
            rows.scopeRows.map((row) => row.id),
            bundle.context.watermarkSeq
          )
        );
        const tables = await buildTableEvidenceSetYielding(rows.scopeRows, sourcesByCall);
        // F-02：精确 as-of S 证明（范围 = 本次读到的同一批行）。
        const asOfProof = rows.asOfProof;
        return { tokenReconciliation, usageRows: rows.rows, tables, asOfProof };
      });

      // F-02：上游不能证明按 S 精确重建时，**正式完整读取失败关闭**；
      // 诊断模式返回显式不完整与实际证据界 / 缺失集合。
      if (!usage.asOfProof.ok && mode === "complete") {
        throw asOfSUnprovableError(bundle.context, bundle.coverage, usage.asOfProof);
      }

      const page = paginateByKey({
        items: usage.usageRows,
        keyOf: (row) => `${row.ts}::${row.unitId}`,
        cursor: request.query.cursor ?? null,
        limit: boundedLimit(request.query.limit)
      });
      const completenessExplanation = buildCompletenessExplanation({
        mode,
        context: bundle.context,
        projectionCoverage: bundle.coverage,
        asOfProof: usage.asOfProof,
        page: {
          returned: page.returned,
          totalMatched: page.totalMatched,
          nextCursor: page.nextCursor,
          complete: page.complete
        }
      });
      logReconciliationCompleteness(request, "usage", completenessExplanation);

      return {
        ok: true,
        data: {
          reconciliationContext: bundle.context,
          projectionCoverage: bundle.coverage,
          // F-02：as-of S 证明结果（正式模式不可证明时不会走到这里）。
          asOfProof: usage.asOfProof,
          diagnosticIncomplete: usage.asOfProof.ok ? null : buildDiagnosticIncomplete(usage.asOfProof),
          completenessExplanation,
          tokenReconciliation: usage.tokenReconciliation,
          // 完整表排行：连接 / Schema / 表三元组，同名不同连接或 Schema 不合并。
          tables: {
            complete: usage.tables.complete,
            incomplete: usage.tables.incomplete,
            unknownBucket: usage.tables.unknownBucket
          },
          calls: {
            items: page.items,
            nextCursor: page.nextCursor,
            complete: page.complete,
            totalMatched: page.totalMatched,
            returned: page.returned
          }
        }
      };
    } catch (error) {
      const code = (error as { code?: string }).code;
      const completenessDetail = reconciliationErrorDetail(error, mode);
      if (completenessDetail) {
        logReconciliationCompleteness(request, "error", completenessDetail.completenessExplanation);
      }
      if (code === "RECONCILIATION_PROJECTION_NOT_COVERED") {
        reply.code(409);
        return {
          ok: false,
          error: {
            code,
            message: "投影未追平账本上界 S，正式对账读取失败（不静默换用较新数据）",
            ...(completenessDetail ? { detail: completenessDetail } : {})
          }
        };
      }
      if (code === "RECONCILIATION_LEDGER_SEQ_UNAVAILABLE") {
        reply.code(409);
        return {
          ok: false,
          error: { code, message: "审计行缺少账本序号，无法证明对账范围完整" }
        };
      }
      if (code === "RECONCILIATION_AS_OF_S_UNPROVABLE") {
        reply.code(409);
        return {
          ok: false,
          error: {
            code,
            message: "无法证明基础事实、归属修订、关联与聚合可按账本上界 S 精确重建，正式对账读取失败",
            ...(completenessDetail ? { detail: completenessDetail } : {})
          }
        };
      }
      if (code === "RECONCILIATION_WINDOW_HOURS_INVALID") {
        reply.code(400);
        return {
          ok: false,
          error: { code, message: "时间窗口只接受 24、168 或 720 小时" }
        };
      }
      if (code === "RECONCILIATION_SECURITY_STORE_UNAVAILABLE") {
        reply.code(503);
        return { ok: false, error: { code, message: "安全账本不可用，无法确定账本上界" } };
      }
      reply.code(500);
      return { ok: false, error: { code: "RECONCILIATION_READ_FAILED" } };
    }
  });

  // ── ③ CSV / Manifest 导出 ────────────────────────────────────────────────
  app.get<{
    Querystring: ReconciliationFilterInput & { mode?: string; limit?: string; cursor?: string; pack?: string };
  }>("/api/admin/audit/reconciliation/export", async (request, reply) => {
    const guard = await requireAdminAuditRead(request, reply);
    if (!guard.ok) {
      return {
        ok: false,
        error: {
          code: "RECONCILIATION_READ_REFUSED",
          message: "无法确认管理员身份或无法记录 meta-audit，拒绝本次对账读取"
        }
      };
    }

    const mode = readMode(request.query.mode);
    const pack = readExportPack(request.query.pack);
    if (pack === "invalid") {
      reply.code(400);
      return {
        ok: false,
        error: {
          code: "RECONCILIATION_PACK_UNSUPPORTED",
          message: "导出 pack 参数仅支持 closure_v1"
        }
      };
    }
    try {
      const bundle = await openReconciliationContext({
        filter: request.query,
        metricUnit: "tool_call",
        mode
      });
      const database = await getAuditDb();

      if (pack === "closure_v1") {
        const closureData = await buildClosureExportData({
          request,
          mode,
          bundle,
          database
        });
        reply.header("Cache-Control", "private, no-store");
        return closureData;
      }
      const configured = await readConfiguredTokenSnapshot();

      const built = await withFrozenAuditSnapshotAsync(database, async () => {
        const usage = await collectUsageRows(database, bundle.context);
        const tokenInput = await buildTokenReconciliationInput(usage.rows, usage.protocolEventCount);
        const tokenReconciliation = reconcileTokens({
          context: bundle.context,
          configured,
          active: tokenInput.active,
          unknownIdentity: tokenInput.unknownIdentity,
          protocolEventCount: usage.protocolEventCount
        });

        // Reuse the exact filtered/as-of usage selection; do not run a second
        // unbounded turn query that could mix post-S or out-of-filter calls in.
        const turnIds = new Set(
          usage.rows.map((row) => row.turnId).filter((turnId): turnId is string => Boolean(turnId))
        );

        const inquiries = [...turnIds].map((turnId) =>
          buildInquiryReconciliation({ db: database, context: bundle.context, turnId })
        );

        const bundleFiles = buildReconciliationCsvBundle({
          context: bundle.context,
          inquirySummary: inquiries.map(inquirySummaryRowFrom),
          tableList: inquiries.flatMap(tableListRowsFrom),
          calls: inquiries.flatMap(callAttemptRowsFrom),
          tokenReconciliation,
          configuredIdentities: configured.tokens.map((token) => ({
            identity: token.identity,
            identityKind: token.identityKind,
            userId: token.userId,
            enabled: token.enabled,
            expired: token.expired,
            createdAt: token.createdAt
          })),
          activeIdentities: tokenInput.active,
          extraDifferences: inquiries.flatMap((inquiry) => inquiry.differences),
          exclusions: inquiries.flatMap((inquiry) => inquiry.exclusions),
          complete: true
        });

        return { bundleFiles, tokenReconciliation, asOfProof: usage.asOfProof };
      });

      // F-02：正式完整导出必须失败关闭；诊断模式显式披露不完整与缺失集合。
      if (!built.asOfProof.ok && mode === "complete") {
        throw asOfSUnprovableError(bundle.context, bundle.coverage, built.asOfProof);
      }
      const completenessExplanation = buildCompletenessExplanation({
        mode,
        context: bundle.context,
        projectionCoverage: bundle.coverage,
        asOfProof: built.asOfProof
      });
      logReconciliationCompleteness(request, "export", completenessExplanation);

      reply.header("Cache-Control", "private, no-store");
      return {
        ok: true,
        data: {
          reconciliationContext: bundle.context,
          projectionCoverage: bundle.coverage,
          asOfProof: built.asOfProof,
          diagnosticIncomplete: built.asOfProof.ok ? null : buildDiagnosticIncomplete(built.asOfProof),
          completenessExplanation,
          tokenReconciliation: built.tokenReconciliation,
          files: built.bundleFiles.files.map((file) => ({
            name: file.name,
            rowCount: file.rowCount,
            sha256: file.sha256,
            csv: file.csv
          })),
          manifest: {
            ...built.bundleFiles.manifest,
            completenessExplanation
          }
        }
      };
    } catch (error) {
      const code = (error as { code?: string }).code;
      const completenessDetail = reconciliationErrorDetail(error, mode);
      if (completenessDetail) {
        logReconciliationCompleteness(request, "error", completenessDetail.completenessExplanation);
      }
      if (code === "RECONCILIATION_PROJECTION_NOT_COVERED") {
        reply.code(409);
        return {
          ok: false,
          error: {
            code,
            message: "投影未追平账本上界 S，正式对账导出失败（不静默换用较新数据）",
            ...(completenessDetail ? { detail: completenessDetail } : {})
          }
        };
      }
      if (code === "RECONCILIATION_LEDGER_SEQ_UNAVAILABLE") {
        reply.code(409);
        return {
          ok: false,
          error: { code, message: "审计行缺少账本序号，无法证明对账范围完整" }
        };
      }
      if (code === "RECONCILIATION_AS_OF_S_UNPROVABLE") {
        reply.code(409);
        return {
          ok: false,
          error: {
            code,
            message: "无法证明基础事实、归属修订、关联与聚合可按账本上界 S 精确重建，正式对账读取失败",
            ...(completenessDetail ? { detail: completenessDetail } : {})
          }
        };
      }
      if (code === "RECONCILIATION_WINDOW_HOURS_INVALID") {
        reply.code(400);
        return {
          ok: false,
          error: { code, message: "时间窗口只接受 24、168 或 720 小时" }
        };
      }
      if (code === "RECONCILIATION_SECURITY_STORE_UNAVAILABLE") {
        reply.code(503);
        return { ok: false, error: { code, message: "安全账本不可用，无法确定账本上界" } };
      }
      reply.code(500);
      return { ok: false, error: { code: "RECONCILIATION_EXPORT_FAILED" } };
    }
  });
}
