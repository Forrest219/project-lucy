import { guardRecoveryJob } from "../recovery/guard-job.js";
/**
 * REQ-0219 D13 — 以问询为单位的保留清理。
 *
 * 唯一清理负责方：按 Spec §2.4 逐表矩阵删除到期记录。约束：
 * - `inquiry_serial_meta` 永不删除（序号高水位不复用）；
 * - `security.sqlite` 不在本模块范围（只清理审计库与选表旅程文件）；
 * - 每批 ≤ 1,000 行，阶段游标写入 `audit_retention_state`，可断点续跑；
 * - 显式删除子表，不依赖外键级联；
 * - 到期问询整组删除，迟到调用指向已删问询时保留悬挂引用（不重建、不级联）。
 */
import Database from "better-sqlite3";
import { readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  purgeTraceEvidence,
  TRACE_EVICTION_ALGORITHM_VERSION,
  TRACE_EVICTION_MAINTENANCE_ACTOR
} from "../trace/evidence.js";
import { bumpMembershipGeneration } from "../admin/audit-inquiry-serial.js";
import { sourceAmbiguityStateDir } from "./source-ambiguity-journey.js";
import { COST_CAPTURE_RETENTION_MS } from "./question-cost-contract.js";
import { dailyAdmissionOpen, dailySqlite, dailyWrite } from "../runtime/daily-writer.js";

export const AUDIT_RETENTION_DAYS = 365;
export const INQUIRY_REGISTRATION_TTL_MS = 30 * 60 * 1000;
export const AUDIT_RETENTION_MAINTENANCE_ACTOR = TRACE_EVICTION_MAINTENANCE_ACTOR;
export const AUDIT_RETENTION_ALGORITHM_VERSION = TRACE_EVICTION_ALGORITHM_VERSION;

/**
 * REQ-0219 Spec §2.4 逐表保留矩阵（覆盖声明）。
 *
 * `deletable: false` 的表一律不得被本模块删除：其中 `global` 是永不删除的
 * 全局状态，`keep` 是本版本「保持现状」的表。新增审计表必须同批登记到本矩阵，
 * 否则 `audit-retention` 单测按「未登记表被触碰」失败。
 *
 * Spec §2.4 列出 43 张表；D13 的断点游标表 `audit_retention_state` 由本模块
 * 自建，同批登记为全局状态（清理只读写游标，不删除既有行）。
 */
export type AuditRetentionTableClass =
  | "inquiry"
  | "call"
  | "entry"
  | "content"
  | "window"
  | "auxiliary"
  | "global"
  | "keep";

export interface AuditRetentionTableRule {
  table: string;
  class: AuditRetentionTableClass;
  deletable: boolean;
  expiry: string;
}

export const AUDIT_RETENTION_TABLE_MATRIX: readonly AuditRetentionTableRule[] = [
  // 问询归属（含登记请求；登记请求按 created_at 满 30 分钟删除）
  { table: "conversation_turns", class: "inquiry", deletable: true, expiry: "inquiry-last-activity" },
  { table: "inferred_turns", class: "inquiry", deletable: true, expiry: "inquiry-last-activity" },
  { table: "inferred_turn_access_logs", class: "inquiry", deletable: true, expiry: "owning-inquiry" },
  { table: "association_revisions", class: "inquiry", deletable: true, expiry: "owning-inquiry" },
  { table: "inquiry_correlation_serial", class: "inquiry", deletable: true, expiry: "owning-inquiry" },
  { table: "inquiry_registration_requests", class: "inquiry", deletable: true, expiry: "registration-30min" },
  // 调用归属
  { table: "access_log", class: "call", deletable: true, expiry: "owning-inquiry-or-own-ts" },
  { table: "model_usage_facts", class: "call", deletable: true, expiry: "confirmed-inquiry-or-capture-anchor-365d" },
  { table: "access_log_sources", class: "call", deletable: true, expiry: "owning-call" },
  { table: "access_trace_span", class: "call", deletable: true, expiry: "owning-call" },
  { table: "access_log_attribution_mutations", class: "call", deletable: true, expiry: "owning-call" },
  { table: "query_artifact_access_log", class: "call", deletable: true, expiry: "owning-call" },
  // 入口
  { table: "security_operation_projection", class: "entry", deletable: true, expiry: "ledger-received-365d" },
  // 内容寻址
  { table: "permission_snapshots", class: "content", deletable: true, expiry: "unreferenced-and-365d" },
  // 窗口
  { table: "audit_maintenance_log", class: "window", deletable: true, expiry: "record-365d" },
  // 对账结果：窗口结束早于 365 天（Spec §2.4）
  { table: "ingress_reconcile_window", class: "window", deletable: true, expiry: "window-end-365d" },
  // 辅助记录（按现有容量策略，提前淘汰写维护日志）
  { table: "trace_events", class: "auxiliary", deletable: true, expiry: "capacity" },
  { table: "evidence_events", class: "auxiliary", deletable: true, expiry: "capacity" },
  // 全局永不删
  { table: "inquiry_serial_meta", class: "global", deletable: false, expiry: "never" },
  { table: "access_log_asof_meta", class: "global", deletable: false, expiry: "never" },
  { table: "audit_meta", class: "global", deletable: false, expiry: "never" },
  { table: "inferred_rebuild_state", class: "global", deletable: false, expiry: "never" },
  { table: "security_projection_cursor", class: "global", deletable: false, expiry: "never" },
  { table: "audit_retention_state", class: "global", deletable: false, expiry: "never" },
  // 保持现状（本版本不新增到期；清理一律不得删除其行）
  { table: "auth_failure_log", class: "keep", deletable: false, expiry: "keep-as-is" },
  { table: "discovery_audit_log", class: "keep", deletable: false, expiry: "keep-as-is" },
  { table: "ui_page_views", class: "keep", deletable: false, expiry: "keep-as-is" },
  { table: "ui_catalog_navigation_events", class: "keep", deletable: false, expiry: "keep-as-is" },
  { table: "notification_outbox", class: "keep", deletable: false, expiry: "own-module-ttl" },
  { table: "ops_operations", class: "keep", deletable: false, expiry: "keep-as-is" },
  { table: "ops_targets", class: "keep", deletable: false, expiry: "keep-as-is" },
  { table: "ops_plans", class: "keep", deletable: false, expiry: "keep-as-is" },
  { table: "ops_agents", class: "keep", deletable: false, expiry: "keep-as-is" },
  { table: "ops_tokens", class: "keep", deletable: false, expiry: "keep-as-is" },
  { table: "ops_agent_activity", class: "keep", deletable: false, expiry: "keep-as-is" },
  { table: "ops_question_kpi_agents", class: "keep", deletable: false, expiry: "keep-as-is" },
  { table: "ops_grant_paths", class: "keep", deletable: false, expiry: "keep-as-is" },
  { table: "ops_access_paths", class: "keep", deletable: false, expiry: "keep-as-is" },
  { table: "ops_edge_signals", class: "keep", deletable: false, expiry: "keep-as-is" },
  { table: "ops_map_nodes", class: "keep", deletable: false, expiry: "keep-as-is" },
  { table: "ops_map_meta", class: "keep", deletable: false, expiry: "keep-as-is" },
  { table: "ops_table_adoption", class: "keep", deletable: false, expiry: "keep-as-is" },
  { table: "revoked_tokens", class: "keep", deletable: false, expiry: "keep-as-is" },
  { table: "config_change_log", class: "keep", deletable: false, expiry: "keep-as-is" },
  { table: "question_budget_state", class: "keep", deletable: false, expiry: "keep-as-is" },
  { table: "question_budget_idempotency", class: "keep", deletable: false, expiry: "keep-as-is" }
] as const;

const DEFAULT_BATCH_SIZE = 1_000;
const MAX_BATCH_SIZE = 1_000;
const DEFAULT_TIME_BUDGET_MS = 5 * 60 * 1000;
const JOURNEY_FILE_LIMIT = 1_000;

const RETENTION_STATE_DDL = `
  CREATE TABLE IF NOT EXISTS audit_retention_state (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`;

export interface AuditRetentionOptions {
  database: Database.Database;
  /** 保留截止以此刻回推 365 天；测试可注入固定值。 */
  now?: Date;
  retentionDays?: number;
  /** 每批删除条数，上限 1,000。 */
  batchSize?: number;
  /** 本次最多执行的批数；达到后保留游标，由下次调用续跑。 */
  maxBatches?: number;
  /** 本次时间预算；达到后保留游标，由下次调用续跑。 */
  timeBudgetMs?: number;
  /** 选表旅程目录；缺省使用 Proxy 的 `.ktx-ui/source-ambiguity`。 */
  journeyStateDir?: string;
  /** 测试可用更小的 trace 容量；缺省沿用现有容量策略。 */
  traceMaxRows?: number;
  traceMaxBytes?: number;
}

export interface AuditRetentionResult {
  cutoff: string;
  retentionDays: number;
  inquiriesScanned: number;
  inquiriesDeleted: number;
  inferredOrphansDeleted: number;
  callsDeleted: number;
  unlinkedCallsDeleted: number;
  registrationRequestsDeleted: number;
  permissionSnapshotsDeleted: number;
  securityProjectionsDeleted: number;
  maintenanceLogsDeleted: number;
  reconcileWindowsDeleted: number;
  journeysDeleted: number;
  journeyQuestionsExpired: number;
  journeyRewritesSkipped: number;
  traceEviction: {
    deletedTraceEvents: number;
    deletedEvidenceEvents: number;
    from: string | null;
    to: string | null;
    reason: string;
  } | null;
  deletedByTable: Record<string, number>;
  hasMore: boolean;
  durationMs: number;
}

type BatchContext = {
  database: Database.Database;
  cutoff: string;
  now: Date;
  batchSize: number;
  maxBatches: number;
  timeBudgetMs: number;
  startedAt: number;
  batchesUsed: number;
  deletedByTable: Record<string, number>;
};

type PhaseCursor = {
  cutoff: string;
  cursor: string | number | null;
  done: boolean;
};

function tableExists(database: Database.Database, table: string): boolean {
  return database
    .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(table) !== undefined;
}

function ensureRetentionState(database: Database.Database): void {
  database.exec(RETENTION_STATE_DDL);
}

function readCursor(database: Database.Database, key: string, cutoff: string): PhaseCursor {
  if (!tableExists(database, "audit_retention_state")) {
    return { cutoff, cursor: null, done: false };
  }
  const row = database
    .prepare(`SELECT value FROM audit_retention_state WHERE key = ?`)
    .get(key) as { value: string } | undefined;
  if (!row) return { cutoff, cursor: null, done: false };
  try {
    const parsed = JSON.parse(row.value) as Partial<PhaseCursor>;
    if (parsed.cutoff !== cutoff) return { cutoff, cursor: null, done: false };
    return {
      cutoff,
      cursor: parsed.cursor ?? null,
      done: Boolean(parsed.done)
    };
  } catch {
    return { cutoff, cursor: null, done: false };
  }
}

function writeCursor(
  database: Database.Database,
  key: string,
  cutoff: string,
  cursor: string | number | null,
  done: boolean
): void {
  database
    .prepare(`
      INSERT INTO audit_retention_state (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `)
    .run(key, JSON.stringify({ cutoff, cursor, done }), new Date().toISOString());
}

function bump(context: BatchContext, table: string, count: number): void {
  if (count <= 0) return;
  context.deletedByTable[table] = (context.deletedByTable[table] ?? 0) + count;
}

function shouldStop(context: BatchContext, required = 1): boolean {
  if (context.batchesUsed + required > context.maxBatches) return true;
  return Date.now() - context.startedAt >= context.timeBudgetMs;
}

function markBatch(context: BatchContext): void {
  context.batchesUsed += 1;
}

function placeholders(count: number): string {
  return Array.from({ length: count }, () => "?").join(",");
}

function deleteCallRows(
  context: BatchContext,
  callIds: number[],
  counts: { callsDeleted: number }
): void {
  const database = context.database;
  for (let offset = 0; offset < callIds.length; offset += context.batchSize) {
    const chunk = callIds.slice(offset, offset + context.batchSize);
    if (chunk.length === 0) continue;
    const chunkList = placeholders(chunk.length);
    const runSources = database.prepare(
      `DELETE FROM access_log_sources WHERE access_log_id IN (${chunkList})`
    );
    const runSpans = tableExists(database, "access_trace_span")
      ? database.prepare(`DELETE FROM access_trace_span WHERE access_log_id IN (${chunkList})`)
      : null;
    const runMutations = tableExists(database, "access_log_attribution_mutations")
      ? database.prepare(`DELETE FROM access_log_attribution_mutations WHERE access_log_id IN (${chunkList})`)
      : null;
    const runArtifactAccess = tableExists(database, "query_artifact_access_log")
      ? database.prepare(`DELETE FROM query_artifact_access_log WHERE access_log_id IN (${chunkList})`)
      : null;
    const runCalls = database.prepare(`DELETE FROM access_log WHERE id IN (${chunkList})`);

    const sources = runSources.run(...chunk).changes;
    bump(context, "access_log_sources", sources);
    if (runSpans) bump(context, "access_trace_span", runSpans.run(...chunk).changes);
    if (runMutations) bump(context, "access_log_attribution_mutations", runMutations.run(...chunk).changes);
    if (runArtifactAccess) bump(context, "query_artifact_access_log", runArtifactAccess.run(...chunk).changes);
    const deleted = runCalls.run(...chunk).changes;
    bump(context, "access_log", deleted);
    counts.callsDeleted += deleted;
  }
}

function deleteInquiry(
  context: BatchContext,
  key: string,
  counts: { inquiriesDeleted: number; callsDeleted: number }
): void {
  const database = context.database;
  const hasInferredTurns = tableExists(database, "inferred_turns");
  const inferredLinks = tableExists(database, "inferred_turn_access_logs")
    ? `OR EXISTS (
         SELECT 1 FROM inferred_turn_access_logs il
         WHERE il.access_log_id = al.id AND il.inferred_turn_id = ?
       )`
    : "";
  const liveReported = `NOT EXISTS (
    SELECT 1 FROM conversation_turns ct
    WHERE ct.turn_id IN (al.lucy_turn_id, al.effective_turn_id, al.original_turn_id)
      AND ct.turn_id <> ?
  )`;
  const liveInferred = hasInferredTurns
    ? `NOT EXISTS (
         SELECT 1 FROM inferred_turns it
         WHERE it.inferred_turn_id IN (al.lucy_turn_id, al.effective_turn_id, al.original_turn_id)
           AND it.inferred_turn_id <> ?
       )`
    : "1 = 1";
  const liveInferredLinks = hasInferredTurns && tableExists(database, "inferred_turn_access_logs")
    ? `AND NOT EXISTS (
         SELECT 1 FROM inferred_turn_access_logs il2
         JOIN inferred_turns it2 ON it2.inferred_turn_id = il2.inferred_turn_id
         WHERE il2.access_log_id = al.id AND il2.inferred_turn_id <> ?
       )`
    : "";
  const args: Array<string> = [key, key, key];
  if (inferredLinks) args.push(key);
  args.push(key);
  if (hasInferredTurns) args.push(key);
  if (liveInferredLinks) args.push(key);
  const callIds = database
    .prepare(`
      SELECT al.id FROM access_log al
      WHERE (
          al.lucy_turn_id = ? OR al.effective_turn_id = ? OR al.original_turn_id = ?
          ${inferredLinks}
        )
        AND ${liveReported}
        AND ${liveInferred}
        ${liveInferredLinks}
    `)
    .all(...args)
    .map((row) => Number((row as { id: number }).id));

  if (tableExists(database, "model_usage_facts")) {
    const deletedFacts = database
      .prepare(`DELETE FROM model_usage_facts WHERE association = 'confirmed' AND inquiry_key = ?`)
      .run(key).changes;
    bump(context, "model_usage_facts", deletedFacts);
  }

  deleteCallRows(context, callIds, counts);

  const deleteLinks = tableExists(database, "inferred_turn_access_logs")
    ? database.prepare(`DELETE FROM inferred_turn_access_logs WHERE inferred_turn_id = ?`).run(key).changes
    : 0;
  bump(context, "inferred_turn_access_logs", deleteLinks);

  const deleteRevisions = tableExists(database, "association_revisions")
    ? database.prepare(`DELETE FROM association_revisions WHERE original_turn_id = ?`).run(key).changes
    : 0;
  bump(context, "association_revisions", deleteRevisions);

  const deleteRegistrations = tableExists(database, "inquiry_registration_requests")
    ? database.prepare(`DELETE FROM inquiry_registration_requests WHERE result_inquiry_id = ?`).run(key).changes
    : 0;
  bump(context, "inquiry_registration_requests", deleteRegistrations);

  const deleteSerial = tableExists(database, "inquiry_correlation_serial")
    ? database.prepare(`DELETE FROM inquiry_correlation_serial WHERE correlation_key = ?`).run(key).changes
    : 0;
  bump(context, "inquiry_correlation_serial", deleteSerial);

  const deleteReported = database.prepare(`DELETE FROM conversation_turns WHERE turn_id = ?`).run(key).changes;
  bump(context, "conversation_turns", deleteReported);
  const deleteInferred = tableExists(database, "inferred_turns")
    ? database.prepare(`DELETE FROM inferred_turns WHERE inferred_turn_id = ?`).run(key).changes
    : 0;
  bump(context, "inferred_turns", deleteInferred);
  if (deleteReported + deleteInferred > 0) counts.inquiriesDeleted += 1;
}

function buildInquiryCandidatesSql(database: Database.Database): string {
  const registrations = tableExists(database, "inquiry_registration_requests")
    ? `(SELECT MAX(r.created_at) FROM inquiry_registration_requests r WHERE r.result_inquiry_id = ct.turn_id)`
    : "NULL";
  const revisions = tableExists(database, "association_revisions")
    ? `(SELECT MAX(ar.ts) FROM association_revisions ar
        WHERE ar.original_turn_id = ct.turn_id OR ar.effective_turn_id = ct.turn_id)`
    : "NULL";
  const inferredRegistrations = tableExists(database, "inquiry_registration_requests")
    ? `(SELECT MAX(r.created_at) FROM inquiry_registration_requests r WHERE r.result_inquiry_id = it.inferred_turn_id)`
    : "NULL";
  const inferredRevisions = tableExists(database, "association_revisions")
    ? `(SELECT MAX(ar.ts) FROM association_revisions ar
        WHERE ar.original_turn_id = it.inferred_turn_id OR ar.effective_turn_id = it.inferred_turn_id)`
    : "NULL";
  const inferredLinks = tableExists(database, "inferred_turn_access_logs")
    ? `(SELECT MAX(al.ts) FROM inferred_turn_access_logs l
        JOIN access_log al ON al.id = l.access_log_id
        WHERE l.inferred_turn_id = it.inferred_turn_id)`
    : "NULL";
  return `
  SELECT key, last_activity FROM (
    SELECT ct.turn_id AS key,
      MAX(
        ct.created_at,
        IFNULL((SELECT MAX(al.ts) FROM access_log al
                WHERE al.lucy_turn_id = ct.turn_id OR al.effective_turn_id = ct.turn_id
                   OR al.original_turn_id = ct.turn_id), ct.created_at),
        IFNULL(${registrations}, ct.created_at),
        IFNULL(${revisions}, ct.created_at)
      ) AS last_activity
    FROM conversation_turns ct
    UNION
    SELECT it.inferred_turn_id AS key,
      MAX(
        it.started_at, it.ended_at, it.updated_at, it.created_at,
        IFNULL(${inferredLinks}, it.created_at),
        IFNULL((SELECT MAX(al.ts) FROM access_log al
                WHERE al.lucy_turn_id = it.inferred_turn_id OR al.effective_turn_id = it.inferred_turn_id
                   OR al.original_turn_id = it.inferred_turn_id), it.created_at),
        IFNULL(${inferredRegistrations}, it.created_at),
        IFNULL(${inferredRevisions}, it.created_at)
      ) AS last_activity
    FROM inferred_turns it
  )
  WHERE last_activity < ? AND key > ?
  ORDER BY key ASC
  LIMIT ?
`;
}

async function phaseInquiries(
  context: BatchContext,
  counts: AuditRetentionResult
): Promise<boolean> {
  const database = context.database;
  if (!tableExists(database, "conversation_turns") && !tableExists(database, "inferred_turns")) {
    return false;
  }
  const state = readCursor(database, "inquiries", context.cutoff);
  if (state.done) return false;
  let hasMore = false;
  let cursor = state.cursor == null ? "" : String(state.cursor);
  const candidatesSql = buildInquiryCandidatesSql(database);

  while (true) {
    if (shouldStop(context)) {
      hasMore = true;
      break;
    }
    const rows = database
      .prepare(candidatesSql)
      .all(context.cutoff, cursor, context.batchSize) as Array<{ key: string; last_activity: string }>;
    if (rows.length === 0) {
      await dailyRetention(database, () => writeCursor(database, "inquiries", context.cutoff, cursor, true));
      break;
    }
    const batch = database.transaction(() => {
      const before = totalChanges(database);
      const local = { inquiriesDeleted: 0, callsDeleted: 0 };
      for (const row of rows) deleteInquiry(context, row.key, local);
      bumpIfChanged(database, before);
      return local;
    });
    const nextCursor = rows[rows.length - 1].key;
    const applied = await dailyRetention(database, () => {
      const result = batch();
      writeCursor(database, "inquiries", context.cutoff, nextCursor, rows.length < context.batchSize);
      return result;
    });
    counts.inquiriesScanned += rows.length;
    counts.inquiriesDeleted += applied.inquiriesDeleted;
    counts.callsDeleted += applied.callsDeleted;
    cursor = nextCursor;
    markBatch(context);
    if (rows.length < context.batchSize) break;
  }

  return hasMore;
}

async function phaseModelUsageFacts(
  context: BatchContext,
  _counts: AuditRetentionResult
): Promise<boolean> {
  const database = context.database;
  if (!tableExists(database, "model_usage_facts")) return false;
  const modelCutoff = new Date(context.now.getTime() - COST_CAPTURE_RETENTION_MS).toISOString();
  const state = readCursor(database, "model_usage_facts", modelCutoff);
  if (state.done) return false;
  let hasMore = false;
  let cursor = state.cursor == null ? "" : String(state.cursor);
  const expireBefore = Date.parse(modelCutoff);

  while (true) {
    if (shouldStop(context)) {
      hasMore = true;
      break;
    }
    const rows = database
      .prepare(`
        SELECT producer_key, scope_key, model_call_key
        FROM model_usage_facts
        WHERE retention_anchor <= ?
          AND (producer_key || char(0) || scope_key || char(0) || model_call_key) > ?
        ORDER BY producer_key ASC, scope_key ASC, model_call_key ASC
        LIMIT ?
      `)
      .all(expireBefore, cursor, context.batchSize) as Array<{
        producer_key: string;
        scope_key: string;
        model_call_key: string;
      }>;
    if (rows.length === 0) {
      await dailyRetention(database, () => writeCursor(database, "model_usage_facts", modelCutoff, cursor, true));
      break;
    }
    const batch = database.transaction(() => {
      const del = database.prepare(`
        DELETE FROM model_usage_facts
        WHERE producer_key = ? AND scope_key = ? AND model_call_key = ?
          AND retention_anchor <= ?
      `);
      let deleted = 0;
      for (const row of rows) {
        deleted += del.run(row.producer_key, row.scope_key, row.model_call_key, expireBefore).changes;
      }
      return deleted;
    });
    const last = rows[rows.length - 1];
    const nextCursor = `${last.producer_key}\0${last.scope_key}\0${last.model_call_key}`;
    const deleted = await dailyRetention(database, () => {
      const result = batch();
      writeCursor(database, "model_usage_facts", modelCutoff, nextCursor, rows.length < context.batchSize);
      return result;
    });
    bump(context, "model_usage_facts", deleted);
    cursor = nextCursor;
    markBatch(context);
    if (rows.length < context.batchSize) break;
  }
  return hasMore;
}

async function phaseUnlinkedCalls(
  context: BatchContext,
  counts: AuditRetentionResult
): Promise<boolean> {
  const database = context.database;
  const state = readCursor(database, "unlinked_calls", context.cutoff);
  if (state.done) return false;
  let hasMore = false;
  let cursor = state.cursor == null ? 0 : Number(state.cursor);
  const hasInferredTurns = tableExists(database, "inferred_turns");
  const inferredUnlinked = (column: string, alias: string) =>
    hasInferredTurns
      ? `AND (
          al.${column} IS NULL OR al.${column} = ''
          OR NOT EXISTS (SELECT 1 FROM inferred_turns ${alias} WHERE ${alias}.inferred_turn_id = al.${column})
        )`
      : "";

  while (true) {
    if (shouldStop(context)) {
      hasMore = true;
      break;
    }
    const rows = database
      .prepare(`
        SELECT al.id FROM access_log al
        WHERE al.id > ? AND al.ts < ?
          AND (
            al.lucy_turn_id IS NULL OR al.lucy_turn_id = ''
            OR NOT EXISTS (SELECT 1 FROM conversation_turns ct WHERE ct.turn_id = al.lucy_turn_id)
          )
          ${inferredUnlinked("lucy_turn_id", "it")}
          AND (
            al.effective_turn_id IS NULL OR al.effective_turn_id = ''
            OR NOT EXISTS (SELECT 1 FROM conversation_turns ct2 WHERE ct2.turn_id = al.effective_turn_id)
          )
          ${inferredUnlinked("effective_turn_id", "it2")}
          AND (
            al.original_turn_id IS NULL OR al.original_turn_id = ''
            OR NOT EXISTS (SELECT 1 FROM conversation_turns ct3 WHERE ct3.turn_id = al.original_turn_id)
          )
          ${inferredUnlinked("original_turn_id", "it3")}
          AND NOT EXISTS (
            SELECT 1 FROM inferred_turn_access_logs l
            JOIN inferred_turns it ON it.inferred_turn_id = l.inferred_turn_id
            WHERE l.access_log_id = al.id
          )
        ORDER BY al.id ASC
        LIMIT ?
      `)
      .all(cursor, context.cutoff, context.batchSize) as Array<{ id: number }>;
    if (rows.length === 0) {
      await dailyRetention(database, () => writeCursor(database, "unlinked_calls", context.cutoff, cursor, true));
      break;
    }
    const local = { callsDeleted: 0 };
    const ids = rows.map((row) => Number(row.id));
    const apply = database.transaction(() => {
      const before = totalChanges(database);
      deleteCallRows(context, ids, local);
      bumpIfChanged(database, before);
    });
    const nextCursor = Number(rows[rows.length - 1].id);
    await dailyRetention(database, () => {
      apply();
      writeCursor(database, "unlinked_calls", context.cutoff, nextCursor, rows.length < context.batchSize);
    });
    counts.unlinkedCallsDeleted += local.callsDeleted;
    cursor = nextCursor;
    markBatch(context);
    if (rows.length < context.batchSize) break;
  }
  return hasMore;
}

/**
 * D13 一次性迁移：清理「关联调用在库中已不存在」的推断问询。
 *
 * 只针对**存在链接行、但被链接的调用行已不在库中**的推断问询；没有链接行的
 * 空推断问询可能是重建中间态，不在此列。与问询到期时钟分开，可分批续跑。
 */
async function phaseInferredOrphans(context: BatchContext, counts: AuditRetentionResult): Promise<boolean> {
  const database = context.database;
  if (
    !tableExists(database, "inferred_turns")
    || !tableExists(database, "inferred_turn_access_logs")
  ) {
    return false;
  }
  const state = readCursor(database, "inferred_orphans", context.cutoff);
  if (state.done) return false;
  let hasMore = false;
  let cursor = state.cursor == null ? "" : String(state.cursor);

  while (true) {
    if (shouldStop(context)) {
      hasMore = true;
      break;
    }
    const rows = database
      .prepare(`
        SELECT it.inferred_turn_id AS key FROM inferred_turns it
        WHERE it.inferred_turn_id > ?
          AND EXISTS (
            SELECT 1 FROM inferred_turn_access_logs l WHERE l.inferred_turn_id = it.inferred_turn_id
          )
          AND NOT EXISTS (
            SELECT 1 FROM inferred_turn_access_logs l
            JOIN access_log al ON al.id = l.access_log_id
            WHERE l.inferred_turn_id = it.inferred_turn_id
          )
          AND NOT EXISTS (
            SELECT 1 FROM access_log al
            WHERE al.lucy_turn_id = it.inferred_turn_id
               OR al.effective_turn_id = it.inferred_turn_id
               OR al.original_turn_id = it.inferred_turn_id
          )
        ORDER BY it.inferred_turn_id ASC LIMIT ?
      `)
      .all(cursor, context.batchSize) as Array<{ key: string }>;
    if (rows.length === 0) {
      await dailyRetention(database, () => writeCursor(database, "inferred_orphans", context.cutoff, cursor, true));
      break;
    }
    const batch = database.transaction(() => {
      const before = totalChanges(database);
      const local = { inquiriesDeleted: 0, callsDeleted: 0 };
      for (const row of rows) deleteInquiry(context, row.key, local);
      bumpIfChanged(database, before);
      return local;
    });
    const nextCursor = rows[rows.length - 1].key;
    const applied = await dailyRetention(database, () => {
      const result = batch();
      writeCursor(database, "inferred_orphans", context.cutoff, nextCursor, rows.length < context.batchSize);
      return result;
    });
    counts.inferredOrphansDeleted += applied.inquiriesDeleted;
    counts.inquiriesDeleted += applied.inquiriesDeleted;
    counts.callsDeleted += applied.callsDeleted;
    cursor = nextCursor;
    markBatch(context);
    if (rows.length < context.batchSize) break;
  }
  return hasMore;
}

async function phaseRegistrations(context: BatchContext, counts: AuditRetentionResult): Promise<boolean> {
  const database = context.database;
  if (!tableExists(database, "inquiry_registration_requests")) return false;
  const expiry = new Date(context.now.getTime() - INQUIRY_REGISTRATION_TTL_MS).toISOString();
  const state = readCursor(database, "registrations", expiry);
  if (state.done) return false;
  let hasMore = false;
  let cursor = state.cursor == null ? 0 : Number(state.cursor);

  while (true) {
    if (shouldStop(context)) {
      hasMore = true;
      break;
    }
    const rows = database
      .prepare(`
        SELECT rowid AS rid FROM inquiry_registration_requests
        WHERE rowid > ? AND created_at < ?
        ORDER BY rowid ASC LIMIT ?
      `)
      .all(cursor, expiry, context.batchSize) as Array<{ rid: number }>;
    if (rows.length === 0) {
      await dailyRetention(database, () => writeCursor(database, "registrations", expiry, cursor, true));
      break;
    }
    const ids = rows.map((row) => Number(row.rid));
    const apply = database.transaction(() => {
      const deleted = database
        .prepare(`DELETE FROM inquiry_registration_requests WHERE rowid IN (${placeholders(ids.length)})`)
        .run(...ids).changes;
      return deleted;
    });
    const nextCursor = ids[ids.length - 1];
    const deleted = await dailyRetention(database, () => {
      const result = apply();
      writeCursor(database, "registrations", expiry, nextCursor, rows.length < context.batchSize);
      return result;
    });
    counts.registrationRequestsDeleted += deleted;
    bump(context, "inquiry_registration_requests", deleted);
    cursor = nextCursor;
    markBatch(context);
    if (rows.length < context.batchSize) break;
  }
  return hasMore;
}

async function phasePermissionSnapshots(context: BatchContext, counts: AuditRetentionResult): Promise<boolean> {
  const database = context.database;
  if (!tableExists(database, "permission_snapshots")) return false;
  const state = readCursor(database, "permission_snapshots", context.cutoff);
  if (state.done) return false;
  let hasMore = false;
  let cursor = state.cursor == null ? "" : String(state.cursor);

  while (true) {
    if (shouldStop(context)) {
      hasMore = true;
      break;
    }
    const rows = database
      .prepare(`
        SELECT ps.hash FROM permission_snapshots ps
        WHERE ps.hash > ? AND ps.created_at < ?
          AND NOT EXISTS (
            SELECT 1 FROM access_log al WHERE al.permission_snapshot_hash = ps.hash
          )
        ORDER BY ps.hash ASC LIMIT ?
      `)
      .all(cursor, context.cutoff, context.batchSize) as Array<{ hash: string }>;
    if (rows.length === 0) {
      await dailyRetention(database, () => writeCursor(database, "permission_snapshots", context.cutoff, cursor, true));
      break;
    }
    const hashes = rows.map((row) => row.hash);
    const apply = database.transaction(() => {
      return database
        .prepare(`DELETE FROM permission_snapshots WHERE hash IN (${placeholders(hashes.length)})`)
        .run(...hashes).changes;
    });
    const nextCursor = hashes[hashes.length - 1];
    const deleted = await dailyRetention(database, () => {
      const result = apply();
      writeCursor(database, "permission_snapshots", context.cutoff, nextCursor, rows.length < context.batchSize);
      return result;
    });
    counts.permissionSnapshotsDeleted += deleted;
    bump(context, "permission_snapshots", deleted);
    cursor = nextCursor;
    markBatch(context);
    if (rows.length < context.batchSize) break;
  }
  return hasMore;
}

async function phaseSecurityProjections(context: BatchContext, counts: AuditRetentionResult): Promise<boolean> {
  const database = context.database;
  if (!tableExists(database, "security_operation_projection")) return false;
  const state = readCursor(database, "security_projections", context.cutoff);
  if (state.done) return false;
  const cutoffMs = Date.parse(context.cutoff);
  let hasMore = false;
  const seed = parseCompositeCursor(state.cursor);
  let cursorAt = seed.admittedAt;
  let cursorId = seed.operationId;

  while (true) {
    if (shouldStop(context)) {
      hasMore = true;
      break;
    }
    const rows = database
      .prepare(`
        SELECT operation_id, admitted_at FROM security_operation_projection
        WHERE admitted_at < ?
          AND (admitted_at > ? OR (admitted_at = ? AND operation_id > ?))
        ORDER BY admitted_at ASC, operation_id ASC LIMIT ?
      `)
      .all(cutoffMs, cursorAt, cursorAt, cursorId, context.batchSize) as Array<{
        operation_id: string;
        admitted_at: number;
      }>;
    if (rows.length === 0) {
      await dailyRetention(database, () =>
        writeCursor(database, "security_projections", context.cutoff, compositeCursor(cursorAt, cursorId), true));
      break;
    }
    const ids = rows.map((row) => row.operation_id);
    const apply = database.transaction(() => {
      const before = totalChanges(database);
      const changed = database
        .prepare(`DELETE FROM security_operation_projection WHERE operation_id IN (${placeholders(ids.length)})`)
        .run(...ids).changes;
      bumpIfChanged(database, before);
      return changed;
    });
    const last = rows[rows.length - 1];
    const nextAt = Number(last.admitted_at);
    const nextId = last.operation_id;
    const deleted = await dailyRetention(database, () => {
      const result = apply();
      writeCursor(
        database,
        "security_projections",
        context.cutoff,
        compositeCursor(nextAt, nextId),
        rows.length < context.batchSize
      );
      return result;
    });
    counts.securityProjectionsDeleted += deleted;
    bump(context, "security_operation_projection", deleted);
    cursorAt = nextAt;
    cursorId = nextId;
    markBatch(context);
    if (rows.length < context.batchSize) break;
  }
  return hasMore;
}

function compositeCursor(admittedAt: number, operationId: string): string {
  return `${admittedAt}\u0000${operationId}`;
}

function parseCompositeCursor(cursor: string | number | null): {
  admittedAt: number;
  operationId: string;
} {
  if (typeof cursor === "number") return { admittedAt: cursor, operationId: "" };
  if (typeof cursor !== "string" || cursor.length === 0) {
    return { admittedAt: 0, operationId: "" };
  }
  const [at, ...rest] = cursor.split("\u0000");
  const admittedAt = Number(at);
  return {
    admittedAt: Number.isFinite(admittedAt) ? admittedAt : 0,
    operationId: rest.join("\u0000")
  };
}

async function phaseMaintenanceLog(context: BatchContext, counts: AuditRetentionResult): Promise<boolean> {
  const database = context.database;
  if (!tableExists(database, "audit_maintenance_log")) return false;
  const state = readCursor(database, "maintenance_log", context.cutoff);
  if (state.done) return false;
  let hasMore = false;
  let cursor = state.cursor == null ? 0 : Number(state.cursor);

  while (true) {
    if (shouldStop(context)) {
      hasMore = true;
      break;
    }
    const rows = database
      .prepare(`
        SELECT id FROM audit_maintenance_log
        WHERE id > ? AND ts < ?
        ORDER BY id ASC LIMIT ?
      `)
      .all(cursor, context.cutoff, context.batchSize) as Array<{ id: number }>;
    if (rows.length === 0) {
      await dailyRetention(database, () => writeCursor(database, "maintenance_log", context.cutoff, cursor, true));
      break;
    }
    const ids = rows.map((row) => Number(row.id));
    const apply = database.transaction(() => {
      return database
        .prepare(`DELETE FROM audit_maintenance_log WHERE id IN (${placeholders(ids.length)})`)
        .run(...ids).changes;
    });
    const nextCursor = ids[ids.length - 1];
    const deleted = await dailyRetention(database, () => {
      const result = apply();
      writeCursor(database, "maintenance_log", context.cutoff, nextCursor, rows.length < context.batchSize);
      return result;
    });
    counts.maintenanceLogsDeleted += deleted;
    bump(context, "audit_maintenance_log", deleted);
    cursor = nextCursor;
    markBatch(context);
    if (rows.length < context.batchSize) break;
  }
  return hasMore;
}

/** Spec §2.4: 对账结果按窗口结束时间满 365 天删除；窗口主键游标可续。 */
async function phaseReconcileWindows(context: BatchContext, counts: AuditRetentionResult): Promise<boolean> {
  const database = context.database;
  if (!tableExists(database, "ingress_reconcile_window")) return false;
  const cutoffMs = Date.parse(context.cutoff);
  const state = readCursor(database, "reconcile_windows", context.cutoff);
  if (state.done) return false;
  let hasMore = false;
  let cursor = state.cursor == null ? 0 : Number(state.cursor);

  while (true) {
    if (shouldStop(context)) {
      hasMore = true;
      break;
    }
    const rows = database
      .prepare(`
        SELECT window_start_ms FROM ingress_reconcile_window
        WHERE window_start_ms > ? AND window_end_ms < ?
        ORDER BY window_start_ms ASC LIMIT ?
      `)
      .all(cursor, cutoffMs, context.batchSize) as Array<{ window_start_ms: number }>;
    if (rows.length === 0) {
      await dailyRetention(database, () => writeCursor(database, "reconcile_windows", context.cutoff, cursor, true));
      break;
    }
    const ids = rows.map((row) => Number(row.window_start_ms));
    const apply = database.transaction(() => {
      return database
        .prepare(`DELETE FROM ingress_reconcile_window WHERE window_start_ms IN (${placeholders(ids.length)})`)
        .run(...ids).changes;
    });
    const nextCursor = ids[ids.length - 1];
    const deleted = await dailyRetention(database, () => {
      const result = apply();
      writeCursor(database, "reconcile_windows", context.cutoff, nextCursor, rows.length < context.batchSize);
      return result;
    });
    counts.reconcileWindowsDeleted += deleted;
    bump(context, "ingress_reconcile_window", deleted);
    cursor = nextCursor;
    markBatch(context);
    if (rows.length < context.batchSize) break;
  }
  return hasMore;
}

type JourneyFile = {
  question?: string | null;
  questionWrittenAt?: string | null;
  updatedAt?: string;
};

async function phaseJourneyFiles(
  context: BatchContext,
  counts: AuditRetentionResult,
  directory: string
): Promise<boolean> {
  let entries: import("node:fs").Dirent[] = [];
  try {
    entries = await readdir(path.join(directory, "journeys"), { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.startsWith("journey-") && entry.name.endsWith(".json"))
    .slice(0, JOURNEY_FILE_LIMIT);
  let hasMore = entries.some((entry) => entry.isFile()) && entries.length > JOURNEY_FILE_LIMIT;

  for (const entry of files) {
    if (Date.now() - context.startedAt >= context.timeBudgetMs) {
      hasMore = true;
      break;
    }
    const file = path.join(directory, "journeys", entry.name);
    let raw: string;
    try {
      raw = await readFile(file, "utf8");
    } catch {
      continue;
    }
    let journey: JourneyFile;
    try {
      journey = JSON.parse(raw) as JourneyFile;
    } catch {
      // 损坏文件不由清理删除；读取路径仍按 fail-closed 处理。
      continue;
    }
    const updatedAt = journey.updatedAt;
    if (updatedAt && updatedAt < context.cutoff) {
      await dailyWrite("file-remove", () => rm(file, { force: true }));
      counts.journeysDeleted += 1;
      bump(context, "journey_files", 1);
      continue;
    }
    const questionWrittenAt = journey.questionWrittenAt ?? null;
    if (journey.question != null && questionWrittenAt && questionWrittenAt < context.cutoff) {
      const next = { ...journey, question: null, questionWrittenAt: null };
      const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
      await dailyWrite("file-write", () => writeFile(tmp, JSON.stringify(next), "utf8"));
      let currentRaw: string;
      try {
        currentRaw = await readFile(file, "utf8");
      } catch {
        await dailyWrite("file-remove", () => rm(tmp, { force: true }));
        counts.journeyRewritesSkipped += 1;
        bump(context, "journey_rewrites_skipped", 1);
        continue;
      }
      if (currentRaw !== raw) {
        await dailyWrite("file-remove", () => rm(tmp, { force: true }));
        counts.journeyRewritesSkipped += 1;
        bump(context, "journey_rewrites_skipped", 1);
        continue;
      }
      await dailyWrite("file-rename", () => rename(tmp, file));
      counts.journeyQuestionsExpired += 1;
      bump(context, "journey_questions", 1);
    }
  }
  return hasMore;
}


function totalChanges(database: Database.Database): number {
  return Number((database.prepare("SELECT total_changes() AS n").get() as { n: number }).n ?? 0);
}

/** REQ-0220 DTO-3: bump membership generation in the same transaction when rows actually changed. */
function bumpIfChanged(database: Database.Database, before: number): void {
  if (totalChanges(database) > before) bumpMembershipGeneration(database);
}

function writeMaintenanceLog(
  database: Database.Database,
  input: {
    now: Date;
    eventType: string;
    reason: string;
    scanned: number;
    matched: number;
    updated: number;
  }
): void {
  if (!tableExists(database, "audit_maintenance_log")) return;
  database
    .prepare(`
      INSERT INTO audit_maintenance_log
        (ts, event_type, actor, reason, request_id, algorithm_version,
         scanned, matched, updated, before_digest, after_digest)
      VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, '', '')
    `)
    .run(
      input.now.toISOString(),
      input.eventType,
      AUDIT_RETENTION_MAINTENANCE_ACTOR,
      input.reason,
      AUDIT_RETENTION_ALGORITHM_VERSION,
      input.scanned,
      input.matched,
      input.updated
    );
}

function dailyRetention<T>(
  database: Database.Database,
  fn: () => T & (T extends PromiseLike<unknown> ? never : unknown)
): Promise<T> {
  return dailySqlite(database, "audit-retention", fn);
}

/**
 * 手动清理入口（供测试台与对账使用；不新增 HTTP 路由／导航）。
 *
 * 每次最多删除 `batchSize` 行／批，达到 `maxBatches` 或 `timeBudgetMs` 即返回，
 * 游标留在审计库，下一次调用续跑。幂等：候选始终由当前库状态推导。
 */
export async function runAuditRetention(
  options: AuditRetentionOptions
): Promise<AuditRetentionResult> {
  return guardRecoveryJob("retention", () => retain(options));
}

async function retain(options: AuditRetentionOptions): Promise<AuditRetentionResult> {
  const database = options.database;
  const now = options.now ?? new Date();
  const retentionDays = options.retentionDays ?? AUDIT_RETENTION_DAYS;
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
  const batchSize = Math.max(
    1,
    Math.min(MAX_BATCH_SIZE, Math.floor(options.batchSize ?? DEFAULT_BATCH_SIZE))
  );
  const context: BatchContext = {
    database,
    cutoff,
    now,
    batchSize,
    maxBatches: Math.max(0, Math.floor(options.maxBatches ?? Number.POSITIVE_INFINITY)),
    timeBudgetMs: Math.max(0, Math.floor(options.timeBudgetMs ?? DEFAULT_TIME_BUDGET_MS)),
    startedAt: Date.now(),
    batchesUsed: 0,
    deletedByTable: {}
  };
  const result: AuditRetentionResult = {
    cutoff,
    retentionDays,
    inquiriesScanned: 0,
    inquiriesDeleted: 0,
    inferredOrphansDeleted: 0,
    callsDeleted: 0,
    unlinkedCallsDeleted: 0,
    registrationRequestsDeleted: 0,
    permissionSnapshotsDeleted: 0,
    securityProjectionsDeleted: 0,
    maintenanceLogsDeleted: 0,
    reconcileWindowsDeleted: 0,
    journeysDeleted: 0,
    journeyQuestionsExpired: 0,
    journeyRewritesSkipped: 0,
    traceEviction: null,
    deletedByTable: context.deletedByTable,
    hasMore: false,
    durationMs: 0
  };

  await dailyRetention(database, () => ensureRetentionState(database));

  const phaseResults: boolean[] = [];
  phaseResults.push(await phaseRegistrations(context, result));
  phaseResults.push(await phaseInferredOrphans(context, result));
  phaseResults.push(await phaseInquiries(context, result));
  phaseResults.push(await phaseModelUsageFacts(context, result));
  phaseResults.push(await phaseUnlinkedCalls(context, result));
  phaseResults.push(await phasePermissionSnapshots(context, result));
  phaseResults.push(await phaseSecurityProjections(context, result));
  phaseResults.push(await phaseMaintenanceLog(context, result));
  phaseResults.push(await phaseReconcileWindows(context, result));

  const journeyDir = options.journeyStateDir ?? await sourceAmbiguityStateDir();
  const journeyHasMore = await phaseJourneyFiles(context, result, journeyDir);
  phaseResults.push(journeyHasMore);

  const trace = await dailyAdmissionOpen("background")
    ? await purgeTraceEvidence(database, {
      now,
      retentionDays,
      maxRows: options.traceMaxRows,
      maxBytes: options.traceMaxBytes
    })
    : { deletedTraceEvents: 0, deletedEvidenceEvents: 0, hasMore: false, reason: "daily_write_closed", evictedTraceRange: null };
  if (trace.deletedTraceEvents > 0 || trace.deletedEvidenceEvents > 0) {
    // REQ-0133 / REQ-0219 D12: the shared purge path already wrote the
    // trace_evidence_eviction maintenance log, so all three real entry points
    // (worker, proxy lazy purge, unified retention) emit one identical row and
    // no deletion is double-booked.
    const from = trace.evictedTraceRange?.from ?? null;
    const to = trace.evictedTraceRange?.to ?? null;
    result.traceEviction = {
      deletedTraceEvents: trace.deletedTraceEvents,
      deletedEvidenceEvents: trace.deletedEvidenceEvents,
      from,
      to,
      reason: trace.reason
    };
    // Eviction disclosure is written by purgeTraceEvidence itself so every
    // eviction entry (maintenance worker, lazy purge, retention) is covered.
  }
  if (trace.hasMore) phaseResults.push(true);

  result.hasMore = phaseResults.some(Boolean);
  result.durationMs = Date.now() - context.startedAt;

  const changed =
    result.inquiriesDeleted > 0
    || result.unlinkedCallsDeleted > 0
    || result.registrationRequestsDeleted > 0
    || result.permissionSnapshotsDeleted > 0
    || result.securityProjectionsDeleted > 0
    || result.maintenanceLogsDeleted > 0
    || result.reconcileWindowsDeleted > 0
    || result.journeysDeleted > 0
    || result.journeyQuestionsExpired > 0;
  if (changed) {
    await dailyRetention(database, () => writeMaintenanceLog(database, {
      now,
      eventType: "inquiry_retention_purge",
      reason: `cutoff=${cutoff} inquiries=${result.inquiriesDeleted} calls=${result.callsDeleted} unlinked_calls=${result.unlinkedCallsDeleted} registrations=${result.registrationRequestsDeleted} permission_snapshots=${result.permissionSnapshotsDeleted} security_projections=${result.securityProjectionsDeleted} journeys=${result.journeysDeleted} journey_questions=${result.journeyQuestionsExpired}`,
      scanned: result.inquiriesScanned,
      matched: result.inquiriesDeleted,
      updated: result.callsDeleted + result.unlinkedCallsDeleted
    }));
  }

  return result;
}
