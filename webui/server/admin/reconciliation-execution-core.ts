/**
 * REQ-0289 v0.6 R2 — 对账单页纯核心执行器（主进程与只读 Worker 共用）。
 *
 * 只依赖数据库句柄与纯函数；不持有请求、签发密钥、会话或配置读取状态。
 * Worker 以只读私有连接调用 `executeReconciliationWorkerJob`；单测的内存库
 * 传输适配器复用同一入口，保证两条路径口径一致。
 */

import type Database from "better-sqlite3";
import {
  buildInquiryReconciliation,
  buildTableEvidenceSet,
  getReconciliationPorts,
  groupSourceRowsByCall,
  isProtocolTool,
  probeColumns,
  proveAsOfSForSelection,
  proveInquiryAsOfS,
  readSourceRowsForCalls,
  reconcileTokens,
  type AccessLogRow,
  type ActiveTokenObservation,
  type ConfiguredTokenSnapshot,
  type InquiryReconciliation,
  type SourceRow,
  type TableEvidenceSet,
  type TokenReconciliation,
  type UnknownIdentityObservation
} from "./reconciliation.js";
import {
  AS_OF_PROOF_DIMENSIONS,
  AS_OF_PROOF_VERSION,
  projectAttributionAsOfS,
  type AsOfSProof
} from "../proxy/audit-as-of-proof.js";
import { withFrozenAuditSnapshot, type ReconciliationContext } from "./reconciliation-context.js";
import {
  computeScopeDigest,
  sliceByPosition,
  InvalidReconciliationCursor
} from "./reconciliation-cursor.js";
import {
  buildClosureCsvFiles,
  buildClosureDetail,
  buildClosureSummary,
  type ClosureCsvFile,
  type ClosureDetailRow,
  type ClosureSummaryRow
} from "./reconciliation-closure-pack.js";
import {
  buildReconciliationCsvBundle,
  callAttemptRowsFrom,
  inquirySummaryRowFrom,
  tableListRowsFrom,
  type ReconciliationCsvBundle
} from "./reconciliation-csv.js";
import {
  projectAuditToolDisplay,
  type AuditToolDisplayProjection
} from "../mcp/tool-name-projection.js";
import { buildToolFilterSql, parseToolModeQuery } from "./audit-tool-filter-sql.js";

function appendAsOfBound(
  conditions: string[],
  params: Record<string, unknown>,
  columns: Set<string>,
  context: ReconciliationContext
): void {
  if (columns.has("ledger_seq")) {
    conditions.push("ledger_seq <= @watermarkSeq");
    params.watermarkSeq = context.watermarkSeq;
    return;
  }
  // Only an explicitly diagnostic context can reach this fallback; complete
  // mode fails while opening the context when ledger_seq is unavailable.
  conditions.push("id <= @rowBound");
  params.rowBound = context.rowBoundAccessLogId;
}

/**
 * F-02：命中**同一筛选**、但账本位置不可判定的行。
 *
 * 它们被 `ledger_seq <= S` 排除在视图之外，却确实落在请求范围内 → 范围完整
 * 不可证明。没有这一步，视图会静默丢掉位置不可判定的行并自称完整。
 *
 * `params` 可以带上账本上界相关的命名参数：better-sqlite3 容忍多余的命名参数
 * （已实测），多余的键不会进入本查询的绑定。
 */
function collectUnplaceableRows(
  database: import("better-sqlite3").Database,
  filterConditions: string[],
  params: Record<string, unknown>,
  columns: Set<string>
): number[] {
  if (!columns.has("ledger_seq")) return [];
  const rows = database
    .prepare(
      `SELECT id FROM access_log
         WHERE ${filterConditions.join(" AND ")} AND id <= @rowBound AND ledger_seq IS NULL
         ORDER BY id ASC`
    )
    .all(params) as Array<{ id: number }>;
  return rows.map((row) => Number(row.id));
}

export type UsageRow = {
  unitId: string;
  ts: string;
  tool: string;
  toolDisplay?: AuditToolDisplayProjection;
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
export function collectUsageRows(
  database: import("better-sqlite3").Database,
  context: ReconciliationContext,
  budgetOptions?: ReconciliationExecutionBudgetOptions & { includeUsageRows?: boolean }
): { rows: UsageRow[]; protocolEventCount: number; scopeRows: AccessLogRow[]; unplaceableRowIds: number[] } {
  const budget = createExecutionBudget(budgetOptions);
  const info = probeColumns(database, "access_log");
  // 审计库尚无 access_log 表（新库 / 未初始化）：返回空集合而不是 500。
  if (!info.has("id")) return { rows: [], protocolEventCount: 0, scopeRows: [], unplaceableRowIds: [] };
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
    const parsedTool = parseToolModeQuery(context.filter.tool, context.filter.toolMode);
    if (!parsedTool.ok) {
      const error = new Error(parsedTool.reason) as Error & { code?: string };
      error.code = "RECONCILIATION_TOOL_MODE_INVALID";
      throw error;
    }
    if (parsedTool.active) {
      const cols = {
        hasMcpRequested: info.has("mcp_requested_name"),
        hasMcpCapability: info.has("mcp_capability_id"),
        hasEndpoint: info.has("endpoint_id"),
        hasChannel: info.has("channel")
      };
      const built = buildToolFilterSql({
        alias: "access_log",
        resolved: parsedTool.resolved,
        cols,
        paramPrefix: "toolF"
      });
      filterConditions.push(...built.conditions);
      Object.assign(params, built.params);
    }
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
  const conditions = [...filterConditions, "id <= @rowBound"];
  params.rowBound = context.rowBoundAccessLogId;
  appendAsOfBound(conditions, params, info, context);
  const unplaceableRowIds = collectUnplaceableRows(database, filterConditions, params, info);
  if (unplaceableRowIds.length > RECONCILIATION_MAX_CALLS_PER_PAGE) {
    throw new ReconciliationWorkBudgetError("unplaceable_row_count_exceeded");
  }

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
    "tables",
    // REQ-0378 — optional channel attribution + MCP evidence columns.
    "endpoint_id",
    "channel",
    "mcp_requested_name",
    "mcp_capability_id",
    "mcp_mapping_version",
    "mcp_execution_name"
  ]
    .map((column) => (info.has(column) ? column : `NULL AS ${column}`))
    .join(", ");
  // R2：单游标流式分批扫描（每 500 行检查一次读事务预算 ≤15 s、单行 ≤1 MiB、
  // 全页 ≤125,000 调用），避免 keyset `OR` 条件下 SQLite 退化为 O(N²) 重复扫描。
  const scanStmt = database.prepare(
    `SELECT ${projection} FROM access_log WHERE ${conditions.join(" AND ")} ORDER BY ts ASC, id ASC`
  );
  const rows: Array<Record<string, unknown>> = [];
  let scanned = 0;
  for (const rawRow of scanStmt.iterate(params)) {
    const row = rawRow as Record<string, unknown>;
    const fastEstimate = estimateRowBytesUpperBound(row);
    const rowBytes =
      fastEstimate > RECONCILIATION_MAX_ROW_BYTES / 2
        ? Buffer.byteLength(JSON.stringify(row), "utf8")
        : fastEstimate;
    if (rowBytes > RECONCILIATION_MAX_ROW_BYTES) {
      throw new ReconciliationWorkBudgetError("row_bytes_exceeded");
    }
    scanned += 1;
    if (scanned > RECONCILIATION_MAX_CALLS_PER_PAGE) {
      throw new ReconciliationWorkBudgetError("call_count_exceeded");
    }
    rows.push(row);
    if (scanned % RECONCILIATION_SCAN_BATCH_ROWS === 0) {
      assertReadTxnBudget(budget);
    }
  }
  assertReadTxnBudget(budget);

  // 与问询详情同一套前像：用量行和随后的证明都看回放后的问询编号。
  const projected = projectAttributionAsOfS(
    database,
    rows as unknown as AccessLogRow[],
    context.watermarkSeq
  );

  // R1.1 ③：turnId 是可变归属条件，先按界内候选完成前像回放，再按回放后的
  // `lucy_turn_id` 匹配。SQL 侧不得直接按当前列裁剪候选，否则改写前的命中会丢失。
  const scopedRows = context.filter.turnId
    ? projected.rows.filter((row) => {
        const turnId = row.lucy_turn_id ? String(row.lucy_turn_id) : null;
        return turnId === context.filter.turnId;
      })
    : projected.rows;

  const includeUsageRows = budgetOptions?.includeUsageRows !== false;
  const usageRows: UsageRow[] = includeUsageRows
    ? scopedRows.map((row) => {
        const tool = String(row.tool ?? "");
        const principal = row.credential_principal_id ?? null;
        const prefix = row.token_hash_prefix ?? null;
        const evidence = row as unknown as Record<string, unknown>;
        return {
          unitId: String(row.id),
          ts: String(row.ts ?? ""),
          tool,
          toolDisplay: projectAuditToolDisplay({
            tool,
            mcp_requested_name: (evidence.mcp_requested_name as string | null) ?? null,
            mcp_capability_id: (evidence.mcp_capability_id as string | null) ?? null,
            mcp_mapping_version: (evidence.mcp_mapping_version as string | null) ?? null,
            mcp_execution_name: (evidence.mcp_execution_name as string | null) ?? null,
            endpoint_id: (evidence.endpoint_id as string | null) ?? null,
            channel: (evidence.channel as string | null) ?? null
          }),
          turnId: row.lucy_turn_id ? String(row.lucy_turn_id) : null,
          tokenIdentity: principal ?? prefix,
          tokenIdentityKind: principal ? "credential_principal_id" : prefix ? "hash_prefix" : null,
          protocol: isProtocolTool(tool)
        };
      })
    : [];

  return {
    rows: usageRows,
    protocolEventCount: includeUsageRows ? usageRows.filter((row) => row.protocol).length : 0,
    // F-02：同一批已回放的范围行，供 as-of S 证明使用。
    scopeRows: scopedRows,
    // F-02：命中筛选但位置不可判定的行（视图范围不可证明完整）。
    unplaceableRowIds
  };
}

export function buildTokenReconciliationInput(
  usageRows: UsageRow[],
  protocolEventCount: number
): {
  active: ActiveTokenObservation[];
  unknownIdentity: UnknownIdentityObservation[];
} {
  const activeMap = new Map<string, ActiveTokenObservation>();
  const unknownRequests = new Set<string>();
  let unknownCallCount = 0;
  let unknownLastSeen: string | null = null;

  for (const row of usageRows) {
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


// ── R2 工作量与读事务预算（Plan §2.2 / §2.3）──────────────────────────────────
export const RECONCILIATION_SCAN_BATCH_ROWS = 500;
export const RECONCILIATION_SCAN_BATCH_BYTES = 1024 * 1024;
export const RECONCILIATION_MAX_ROW_BYTES = 1024 * 1024;
export const RECONCILIATION_MAX_CALLS_PER_PAGE = 125_000;
export const RECONCILIATION_MAX_GROUPS_PER_DIM = 125_000;
export const RECONCILIATION_MAX_MEMBERS_TOTAL = 750_000;
export const RECONCILIATION_READ_TXN_BUDGET_MS = 15_000;

/**
 * 零分配单行字节数保守上界估算（用于 10 万行扫描热循环）；
 * 仅在估算接近 1 MiB 阈值时才回退到精确 `Buffer.byteLength(JSON.stringify(row))`。
 */
const ROW_STRING_COLUMNS = [
  "ts",
  "tool",
  "lucy_turn_id",
  "token_hash_prefix",
  "credential_principal_id",
  "user_id",
  "request_id",
  "outcome",
  "decision_reason",
  "error_detail",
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
  "tables",
  "endpoint_id",
  "channel",
  "mcp_requested_name",
  "mcp_capability_id",
  "mcp_mapping_version",
  "mcp_execution_name"
] as const;

function estimateRowBytesUpperBound(row: Record<string, unknown>): number {
  let total = 512;
  for (let i = 0; i < ROW_STRING_COLUMNS.length; i += 1) {
    const value = row[ROW_STRING_COLUMNS[i]!];
    if (typeof value === "string") total += value.length * 3;
  }
  return total;
}

export class ReconciliationWorkBudgetError extends Error {
  readonly code = "RECONCILIATION_RESOURCE_LIMIT";
  readonly statusCode = 503;
  readonly reason: string;
  constructor(reason: string) {
    super(`对账工作量超限：${reason}`);
    this.name = "ReconciliationWorkBudgetError";
    this.reason = reason;
  }
}

export type ReconciliationExecutionBudget = {
  startedAt: number;
  readTxnBudgetMs: number;
  now: () => number;
};

export type ReconciliationExecutionBudgetOptions = {
  startedAt?: number;
  readTxnBudgetMs?: number;
  now?: () => number;
};

function createExecutionBudget(
  options?: ReconciliationExecutionBudgetOptions
): ReconciliationExecutionBudget {
  const now = options?.now ?? (() => performance.now());
  return {
    startedAt: options?.startedAt ?? now(),
    readTxnBudgetMs: options?.readTxnBudgetMs ?? RECONCILIATION_READ_TXN_BUDGET_MS,
    now
  };
}

function assertReadTxnBudget(budget: ReconciliationExecutionBudget): void {
  if (budget.now() - budget.startedAt > budget.readTxnBudgetMs) {
    throw new ReconciliationWorkBudgetError("read_transaction_budget_exceeded");
  }
}

function enforceClosureWorkBounds(summary: ClosureSummaryRow[]): void {
  const groupsPerDim = new Map<string, number>();
  let members = 0;
  for (const row of summary) {
    const dimension = String(row.dimension);
    const count = (groupsPerDim.get(dimension) ?? 0) + 1;
    groupsPerDim.set(dimension, count);
    if (count > RECONCILIATION_MAX_GROUPS_PER_DIM) {
      throw new ReconciliationWorkBudgetError("group_count_exceeded");
    }
    const callCount = Number((row as { callCount?: unknown }).callCount ?? 0);
    if (Number.isFinite(callCount) && callCount > 0) members += callCount;
    if (members > RECONCILIATION_MAX_MEMBERS_TOTAL) {
      throw new ReconciliationWorkBudgetError("member_count_exceeded");
    }
  }
}

export type ReconciliationScopeBinding = {
  watermarkSeq: number;
  rowBoundAccessLogId: number;
  snapshotId: string;
  metricUnit: string;
};

export function reconciliationScopeBinding(context: ReconciliationContext): ReconciliationScopeBinding {
  return {
    watermarkSeq: context.watermarkSeq,
    rowBoundAccessLogId: context.rowBoundAccessLogId,
    snapshotId: context.snapshotId,
    metricUnit: context.metricUnit
  };
}

export type ReconciliationWorkerJob =
  | {
      kind: "usage";
      context: ReconciliationContext;
      configured: ConfiguredTokenSnapshot;
      limit: number;
      position: string | null;
      expectedScopeDigest: string | null;
    }
  | {
      kind: "closure_v1";
      context: ReconciliationContext;
      limit: number;
      position: string | null;
      expectedScopeDigest: string | null;
    }
  | { kind: "export"; context: ReconciliationContext; configured: ConfiguredTokenSnapshot }
  | { kind: "inquiries"; context: ReconciliationContext; turnId: string };

type PageSlice<T> = {
  items: T[];
  nextPosition: string | null;
  complete: boolean;
  totalMatched: number;
  returned: number;
};

function sliceOrInvalid<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
  position: string | null,
  limit: number,
  digestMatches: boolean
): { cursorInvalid: boolean; slice: PageSlice<T> } {
  try {
    const slice = sliceByPosition({ items, keyOf, position, limit });
    if (!digestMatches) {
      // 原集合已变化：不续发失真链（诊断模式仅披露当页与缺口）。
      return { cursorInvalid: false, slice: { ...slice, complete: false, nextPosition: null } };
    }
    return { cursorInvalid: false, slice };
  } catch (error) {
    if (!(error instanceof InvalidReconciliationCursor)) throw error;
    if (digestMatches) return { cursorInvalid: true, slice: { items: [], nextPosition: null, complete: false, totalMatched: items.length, returned: 0 } };
    // 诊断模式原集合已损坏：不续发，披露空页与缺口。
    return {
      cursorInvalid: false,
      slice: { items: [], nextPosition: null, complete: false, totalMatched: items.length, returned: 0 }
    };
  }
}

export type ReconciliationWorkerJobResult =
  | {
      kind: "usage";
      scopeBinding: ReconciliationScopeBinding;
      tokenReconciliation: TokenReconciliation;
      tables: TableEvidenceSet;
      asOfProof: AsOfSProof;
      scopeDigest: string;
      digestMatches: boolean;
      cursorInvalid: boolean;
      slice: PageSlice<UsageRow>;
    }
  | {
      kind: "closure_v1";
      scopeBinding: ReconciliationScopeBinding;
      asOfProof: AsOfSProof;
      scopeDigest: string;
      digestMatches: boolean;
      cursorInvalid: boolean;
      slice: PageSlice<AccessLogRow>;
      summary: ClosureSummaryRow[];
      detail: ClosureDetailRow[];
      files: ClosureCsvFile[];
    }
  | {
      kind: "export";
      scopeBinding: ReconciliationScopeBinding;
      tokenReconciliation: TokenReconciliation;
      asOfProof: AsOfSProof;
      bundleFiles: ReconciliationCsvBundle;
    }
  | {
      kind: "inquiries";
      scopeBinding: ReconciliationScopeBinding;
      inquiry: InquiryReconciliation;
      asOfProof: AsOfSProof;
    };

export function executeReconciliationWorkerJob(
  database: Database.Database,
  job: ReconciliationWorkerJob,
  budgetOptions?: ReconciliationExecutionBudgetOptions
): ReconciliationWorkerJobResult {
  // R2：未装配生产状态派生端口时禁止默许全 unknown。
  if (getReconciliationPorts().primaryStatus.connected !== true) {
    throw Object.assign(new Error("对账状态派生端口未装配，拒绝读取"), {
      code: "RECONCILIATION_READ_FAILED"
    });
  }
  const budget = createExecutionBudget(budgetOptions);
  return withFrozenAuditSnapshot(database, () => {
    assertReadTxnBudget(budget);
    if (job.kind === "usage") {
      const rows = collectUsageRows(database, job.context, budget);
      const tokenInput = buildTokenReconciliationInput(rows.rows, rows.protocolEventCount);
      const tokenReconciliation = reconcileTokens({
        context: job.context,
        configured: job.configured,
        active: tokenInput.active,
        unknownIdentity: tokenInput.unknownIdentity,
        protocolEventCount: rows.protocolEventCount
      });
      const sourcesByCall = groupSourceRowsByCall(
        readSourceRowsForCalls(
          database,
          rows.scopeRows.map((row) => row.id),
          job.context.watermarkSeq
        )
      );
      const tables = buildTableEvidenceSet(rows.scopeRows, sourcesByCall);
      const asOfProof = proveAsOfSForSelection(
        database,
        job.context,
        rows.scopeRows,
        rows.unplaceableRowIds
      );
      const scopeDigest = computeScopeDigest({
        context: job.context,
        rows: rows.scopeRows,
        sourcesByCall,
        proof: asOfProof,
        unplaceableRowIds: rows.unplaceableRowIds
      });
      const digestMatches =
        job.expectedScopeDigest === null ||
        job.expectedScopeDigest === scopeDigest;
      const { cursorInvalid, slice } = sliceOrInvalid(
        rows.rows,
        (row) => `${row.ts}::${row.unitId}`,
        job.position,
        job.limit,
        digestMatches
      );
      return {
        kind: "usage",
        scopeBinding: reconciliationScopeBinding(job.context),
        tokenReconciliation,
        tables,
        asOfProof,
        scopeDigest,
        digestMatches,
        cursorInvalid,
        slice
      };
    }

    if (job.kind === "closure_v1") {
      const usage = collectUsageRows(database, job.context, {
        ...budget,
        includeUsageRows: false
      });
      const sourcesAll = groupSourceRowsByCall(
        readSourceRowsForCalls(
          database,
          usage.scopeRows.map((row) => row.id),
          job.context.watermarkSeq
        )
      );
      const asOfProof = proveAsOfSForSelection(
        database,
        job.context,
        usage.scopeRows,
        usage.unplaceableRowIds
      );
      const scopeDigest = computeScopeDigest({
        context: job.context,
        rows: usage.scopeRows,
        sourcesByCall: sourcesAll,
        proof: asOfProof,
        unplaceableRowIds: usage.unplaceableRowIds
      });
      const digestMatches =
        job.expectedScopeDigest === null ||
        job.expectedScopeDigest === scopeDigest;
      const { cursorInvalid, slice } = sliceOrInvalid(
        usage.scopeRows,
        (row) => `${row.ts}::${row.id}`,
        job.position,
        job.limit,
        digestMatches
      );
      // 复用全量来源映射，避免对当页调用重复读取来源行。
      const sourcesPage = new Map<number, SourceRow[]>();
      for (const row of slice.items) {
        const callId = Number(row.id);
        const sources = sourcesAll.get(callId);
        if (sources) sourcesPage.set(callId, sources);
      }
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
        context: job.context,
        rows: usage.scopeRows,
        sourcesByCall: sourcesAll,
        differences
      });
      enforceClosureWorkBounds(summary);
      assertReadTxnBudget(budget);
      const detail = buildClosureDetail({
        context: job.context,
        rows: slice.items,
        sourcesByCall: sourcesPage
      });
      const files = buildClosureCsvFiles({ context: job.context, summary, detail });
      return {
        kind: "closure_v1",
        scopeBinding: reconciliationScopeBinding(job.context),
        asOfProof,
        scopeDigest,
        digestMatches,
        cursorInvalid,
        slice,
        summary,
        detail,
        files
      };
    }

    if (job.kind === "export") {
      const usage = collectUsageRows(database, job.context, budget);
      const tokenInput = buildTokenReconciliationInput(usage.rows, usage.protocolEventCount);
      const tokenReconciliation = reconcileTokens({
        context: job.context,
        configured: job.configured,
        active: tokenInput.active,
        unknownIdentity: tokenInput.unknownIdentity,
        protocolEventCount: usage.protocolEventCount
      });
      const turnIds = new Set(
        usage.rows.map((row) => row.turnId).filter((turnId): turnId is string => Boolean(turnId))
      );
      const inquiries = [...turnIds].map((turnId) =>
        buildInquiryReconciliation({ db: database, context: job.context, turnId })
      );
      const bundleFiles = buildReconciliationCsvBundle({
        context: job.context,
        inquirySummary: inquiries.map(inquirySummaryRowFrom),
        tableList: inquiries.flatMap(tableListRowsFrom),
        calls: inquiries.flatMap(callAttemptRowsFrom),
        tokenReconciliation,
        configuredIdentities: job.configured.tokens.map((token) => ({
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
      const asOfProof = proveAsOfSForSelection(
        database,
        job.context,
        usage.scopeRows,
        usage.unplaceableRowIds
      );
      return {
        kind: "export",
        scopeBinding: reconciliationScopeBinding(job.context),
        tokenReconciliation,
        asOfProof,
        bundleFiles
      };
    }

    // inquiries
    const inquiry = buildInquiryReconciliation({
      db: database,
      context: job.context,
      turnId: job.turnId
    });
    const asOfProof = proveInquiryAsOfS(database, job.context, job.turnId);
    return {
      kind: "inquiries",
      scopeBinding: reconciliationScopeBinding(job.context),
      inquiry,
      asOfProof
    };
  });
}

/**
 * 续页在 Worker 读事务内复核发现行界回退或库文件身份变化时，返回
 * `cursorInvalid: true` 的合法空页结果，交由路由映射为 400 拒旧链。
 */
export function createCursorInvalidWorkerOutcome(
  job: Extract<ReconciliationWorkerJob, { kind: "usage" | "closure_v1" }>,
  reason: string
): ReconciliationWorkerJobResult {
  const binding = reconciliationScopeBinding(job.context);
  const asOfProof: AsOfSProof = {
    proofVersion: AS_OF_PROOF_VERSION,
    ok: false,
    seqUpperBound: job.context.watermarkSeq,
    actualBound: { from: 0, to: job.context.watermarkSeq },
    dimensions: AS_OF_PROOF_DIMENSIONS.map((id) => ({
      id,
      ok: false,
      reason,
      missingCount: 0
    })),
    missingSets: { baseFacts: [reason], revisions: [], relations: [], aggregates: [] },
    missingTotal: 1
  };
  const scopeDigest = computeScopeDigest({
    context: job.context,
    rows: [],
    sourcesByCall: new Map(),
    proof: asOfProof,
    unplaceableRowIds: []
  });
  const emptySlice = {
    items: [],
    nextPosition: null,
    complete: false,
    totalMatched: 0,
    returned: 0
  };
  if (job.kind === "usage") {
    const tokenInput = buildTokenReconciliationInput([], 0);
    const tokenReconciliation = reconcileTokens({
      context: job.context,
      configured: job.configured,
      active: tokenInput.active,
      unknownIdentity: tokenInput.unknownIdentity,
      protocolEventCount: 0
    });
    return {
      kind: "usage",
      scopeBinding: binding,
      tokenReconciliation,
      tables: buildTableEvidenceSet([], new Map()),
      asOfProof,
      scopeDigest,
      digestMatches: false,
      cursorInvalid: true,
      slice: emptySlice
    };
  }
  const summary: ClosureSummaryRow[] = [];
  const detail: ClosureDetailRow[] = [];
  const files = buildClosureCsvFiles({ context: job.context, summary, detail });
  return {
    kind: "closure_v1",
    scopeBinding: binding,
    asOfProof,
    scopeDigest,
    digestMatches: false,
    cursorInvalid: true,
    slice: emptySlice,
    summary,
    detail,
    files
  };
}
