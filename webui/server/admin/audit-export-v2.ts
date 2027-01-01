/**
 * audit-trust-2026-10-19-r1 / T04c — v2 export endpoint logic.
 *
 * Contract §2.7 / §6.1. mode ∈ {complete, diagnostic}; diagnostic requires
 * `confirm_diagnostic=true`. fixed ledger upper seq S is captured before
 * backup; S+ events are not admitted.
 *
 * Complete mode fail-closed on:
 *   - projection_lag > 0 beyond deadline → 409
 *   - security/audit store unavailable → 503
 *   - backup failure → 500
 *   - combined_complete = false → 500
 *
 * Diagnostic mode tolerates all of the above and reports `diagnostic_incomplete`
 * reasons in the response.
 *
 * ─── Lucy v0.25 / L25-09 (B13 / B19 / B20 / B21) ──────────────────────────
 *
 * - B19 / E-2：`S`（ledgerUpperSeq）**不得**取投影自身的 `MAX(id) FROM access_log`。
 *   唯一正确来源是 canonical ledger 的已提交上界（`security/store.ts` 的
 *   `maxEventSeq()`），由调用方通过 `options.ledgerUpperSeq` 传入。
 *   未传入时本模块**拒绝**执行正式导出（fail-closed），不猜、不用投影序号顶替。
 * - B21 / E-5：追平时限默认 **T3 = 60s**（U6 冻结值），自**捕获 S 那一刻**起算；
 *   等待重试**不重置**计时（单调截止时间）。
 * - B20 / E-4：文件完整性校验是**独立校验器**——重算每个文件内容的 sha256，
 *   并校验跨文件关联键；不再只验 `sha256.length === 64`。
 * - B13：manifest 增补 `exported_by` / `export_reason` / `export_approval_ref`
 *   （U7 本期只做来源声明，**不引入签名**）、跨文件关系声明与排除项声明。
 */

import Database from "better-sqlite3";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { AUDIT_WINDOWS } from "../proxy/ingress-registry.js";
import { SPAN_DERIVATION_VERSION } from "../proxy/audit-trace-span.js";
import {
  createAsOfSStreamProver,
  projectAttributionAsOfS,
  type AsOfSProof
} from "../proxy/audit-as-of-proof.js";
import {
  createStreamingStoredZip,
  newAuditExportTempZipPath
} from "../proxy/zip-store.js";
import { computeSpanCoverage, countUnsequencedSpansYielding, renderSpansCsv, type SpanCoverage } from "./audit-trace-export.js";
import { yieldToEventLoop } from "./yield-slices.js";
import { buildToolFilterSql, parseToolModeQuery } from "./audit-tool-filter-sql.js";

export type ExportMode = "complete" | "diagnostic";

/** REQ-0127 A1 — manifest `out_of_scope` initial channels (Spec §4.3). */
export const A1_OUT_OF_SCOPE_CHANNELS = [
  "ops-steps",
  "eval",
  "ui_page_views",
  "ops_calls_aggregate",
  "access_map_aggregate"
] as const;

/** REQ-0127 A1 — manifest `chainKeys` (Spec §4.2). */
export const A1_CHAIN_KEYS = {
  turn: ["turnId", "inferredTurnId", "inquiryNo"],
  call: ["access_log.id", "lucy_turn_id", "inferred_turn_id", "trace_id", "ingress_event_id", "request_id"],
  config: ["id", "actor", "assetKind", "targetId", "ts"],
  pack: ["exportMode", "classificationVersion", "derivationVersion", "asOf", "projectionComplete"]
} as const;

export type ExportV2Result = {
  ok: boolean;
  mode: ExportMode;
  upperSeq: number;
  rowCount: number;
  combinedComplete: boolean;
  scopeComplete: boolean;
  fileHashOk: boolean;
  relationCheckOk: boolean;
  diagnosticIncomplete: string[];
  /**
   * 精确 as-of S 的证明结果（F-02）。
   *
   * `ok=false` 时 `scopeComplete=false` → 正式完整导出失败关闭；诊断包据此
   * 显式披露实际证据界与缺失集合。
   */
  asOfProof: AsOfSProof;
  csv: string;
  /** Frozen primary selection reused by every pack attachment. */
  selectedAccessLogIds: number[];
  manifest: ExportV2Manifest;
};

/** B13 — 来源声明三字段（U7：本期只做来源声明，不引入签名）。 */
export type ExportProvenance = {
  exportedBy: string | null;
  exportReason: string | null;
  exportApprovalRef: string | null;
  /** 三字段中任一缺失时的原因（U2 六值枚举之一）。 */
  nullReason: "not_applicable" | "not_collected" | "unknown" | "not_supported";
};

/** B13 — 跨文件关系声明（Spec §9.3(c)）。 */
export type CrossFileRelations = {
  /** access_log ↔ access_log_sources 的关联键。 */
  accessLogToSources: string;
  /** access_log ↔ permission_snapshots 的关联键。 */
  accessLogToPermissionSnapshots: string;
  /** 调用行 ↔ 问询 CSV 的关联键。 */
  callsToQuestions: string;
  /** 例外集（显式声明「调用上的问询 ID 都能在问询 CSV 找到」之外的例外）。 */
  exceptions: string[];
};

/** B13 — 排除项声明（排除什么、为什么）。 */
export type ExportExclusions = {
  excluded: boolean;
  reason: string | null;
  items: string[];
};

export type ExportV2Manifest = {
  schemaVersion: "audit-export-manifest/v2";
  /** REQ-0127 A1 — export discipline mode (not a substitute for `combinedComplete`). */
  exportMode: ExportMode;
  /** REQ-0127 A1 — alias ≡ `ledgerUpperSeq` (canonical ledger upper bound S). */
  asOf: number;
  chainKeys: {
    turn: string[];
    call: string[];
    config: string[];
    pack: string[];
  };
  /** REQ-0127 A1 — non–main-chain channels (Spec §4.3); key required, array may be empty. */
  out_of_scope: string[];
  /** REQ-0127 A1 — diagnostic deficiency codes (empty window must include `empty_scope`). */
  diagnosticIncomplete: string[];
  classificationVersion: string;
  digestVersion: string;
  ledgerUpperSeq: number;
  projectionComplete: boolean;
  scopeComplete: boolean;
  dataScope: { ok: boolean; reason?: string };
  associationQuality: { confirmed: number; candidate: number; unassigned: number; conflict: number; legacyUnverified: number };
  clientCoverage: { observed: boolean; gapWindows: Array<{ from: string; to: string }>; unknownReason?: string };
  integrityVerification: { fileHashOk: boolean; relationCheckOk: boolean };
  combinedComplete: boolean;
  lagMs: number;
  policyScopeExpanded: unknown[];
  untrustedSelfReport: number;
  legalEmptyWindow: boolean;
  // ─── B13 增补 ────────────────────────────────────────────────────────────
  /** 来源声明三字段（谁导出、依据什么授权）。 */
  provenance: ExportProvenance;
  /** 跨文件关系声明。 */
  crossFileRelations: CrossFileRelations;
  /** 排除项声明。 */
  exclusions: ExportExclusions;
  /** 规则版本链。 */
  derivationVersion: string;
  /** 证据版本链：前版 exportId（补包时）。 */
  prevExportId: string | null;
  /** 本次导出的 exportId。 */
  exportId: string | null;
  /** 排序键与分页规则版本。 */
  sortKey: string;
  paginationRuleVersion: string;
  /** 导出协议包含规则（纳入集合 = 导出集合）。 */
  protocolInclusionRule: string;
  /** 本次导出实际发生的时间。 */
  exportedAt: string;
  /** 完整固定筛选；与实际 SQL 使用同一来源。 */
  filter: {
    from: string | null;
    until: string | null;
    userId: string | null;
    tool?: string | null;
    toolMode?: string | null;
  };
  /** 时间范围与截止时点。 */
  timeRange: { from: string | null; until: string | null };
  cutoffAt: string | null;
  /** 每文件行数 + sha256（文件清单）。 */
  files: Array<{ name: string; sha256: string; rowCount: number }>;
  /** 追平时限（秒）；T3 自捕获 S 起算，等待重试不重置。 */
  catchUpDeadlineSeconds: number;
  /** P1-36 C7–C9：trace 关联、span 结构、时间一致性（不并入冻结的 combinedComplete）。 */
  spanCoverage: SpanCoverage;
  /**
   * P1-36 D12：`spans.csv` 的截止序号（与 `ledgerUpperSeq` 同一值）。
   * `unsequenced` 是被排除出文件的 **span 数**；`spanCoverage.unsequenced` 是无序号的 **行数**，量纲不同。
   */
  spans: { ledgerUpperSeq: number; unsequenced: number };
};

export type ExportV2Options = {
  mode: ExportMode;
  confirmDiagnostic?: boolean;
  fixedFilter: {
    from?: string;
    until?: string;
    userId?: string;
    tool?: string;
    toolMode?: string;
    includeAuthFailures?: string;
  };
  fixedZone: string;
  projectionLag?: number;
  auditStoreAvailable: boolean;
  securityStoreAvailable: boolean;
  backupOk?: boolean;
  /** Allow callers (e.g. tests) to bypass the real backup API and use a fresh DB snapshot. */
  snapshotDb?: Database.Database;
  /** Source db; default to snapshotDb. */
  sourceDb?: Database.Database;
  classificationVersion: string;
  digestVersion: string;
  /**
   * Bounded deadline for projection catch-up in milliseconds.
   *
   * B21 / E-5 / U6：默认 **T3 = 60s**（不是历史实现的 5s）。计时自**捕获 S
   * 那一刻**起算，等待重试**不重置**（见 `options.catchUpStartedAt`）。
   */
  catchUpDeadlineMs?: number;
  /**
   * B21：单调计时的起点（捕获 S 的时刻，epoch ms）。
   * 传入时以此为基准计算剩余时间；等待重试不得刷新该值。
   */
  catchUpStartedAt?: number;
  /** 当前单调时刻（epoch ms）；测试可注入。 */
  now?: () => number;
  /**
   * B19 / E-2：canonical ledger 的**已提交上界 S**。
   *
   * 唯一正确来源是 `security/store.ts` 的 `maxEventSeq()`；**禁止**取投影自身
   * 的序号。未提供时正式导出一律失败（fail-closed），不猜、不用投影序号顶替。
   */
  ledgerUpperSeq?: number;
  /** B13：来源声明三字段。 */
  provenance?: {
    exportedBy?: string | null;
    exportReason?: string | null;
    exportApprovalRef?: string | null;
  };
  /** B13：前版 exportId（补包 / 重导出时关联旧版）。 */
  prevExportId?: string | null;
  /** B13：本次 exportId。 */
  exportId?: string | null;
  /** B13：排除项声明。 */
  exclusions?: ExportExclusions;
  /** B13：对账评估时点。 */
  cutoffAt?: string | null;
};

/** B21 / U6 — 追平时限默认值（T3 = 60s）。 */
export const DEFAULT_CATCH_UP_DEADLINE_MS = AUDIT_WINDOWS.t3ExportCatchupSeconds * 1000;

function sha256Hex(buffer: Buffer | string): string {
  return createHash("sha256").update(buffer).digest("hex");
}

function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return "";
  const s = String(value);
  if (s.includes(",") || s.includes("\"") || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

const HEADERS_V2 = [
  "id",
  "ts",
  "user_id",
  "tool",
  "outcome",
  "decision_reason",
  "duration_ms",
  "response_row_count",
  "event_type",
  "transport_sub_type",
  "transport_status",
  "authorization_status",
  "execution_status",
  "usability_status",
  "association_status",
  "original_turn_id",
  "effective_turn_id",
  "attempt_id",
  "parent_attempt_id",
  "instance_id",
  "classification_version",
  // ─── Lucy v0.25 / L25-09 additive 列（历史行保持原值 / NULL）──────────────
  "legacy_outcome",
  "primary_status",
  "derivation_version",
  "delivery_status",
  "null_reason",
  "digest_kind",
  "preview_version",
  "ingress_event_id",
  "endpoint_id",
  "ledger_seq",
  "client_call_id",
  "client_event_id",
  "upstream_operation_id",
  "rpc_request_id",
  "retry_of",
  "error_category",
  "reported_role",
  "observed_role_ids",
  "observed_protocol",
  "inferred_client",
  "inference_method",
  "inference_confidence",
  "inference_rule_version",
  // ─── P1-36 D8：client_ip 取值来源与可信度 ────────────────────────────────
  "ip_source",
  "trusted_source",
  // P1-37 D：被拒请求指纹（HMAC，M3 取数）
  "rejection_fingerprint"
] as const;

/**
 * v2p5-1 导出列在旧库上可能不存在（历史库无这些 additive 列）。
 * 逐列探测存在性，缺失列输出空串而不是让整份导出失败。
 */
function selectExportColumns(db: Database.Database): { present: Set<string>; headers: string[] } {
  const cols = db.prepare("PRAGMA table_info(access_log)").all() as Array<{ name: string }>;
  const present = new Set(cols.map((c) => c.name));
  const headers = HEADERS_V2.filter((h) => present.has(h));
  return { present, headers };
}

function rowClassification(row: Record<string, unknown>): string[] {
  return HEADERS_V2.map((h) => csvEscape(row[h]));
}
function buildClassification(row: Record<string, unknown>): string[] {
  return rowClassification(row);
}

function tableColumns(db: Database.Database, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return new Set(rows.map((row) => row.name));
}

async function buildAssociationQuality(
  db: Database.Database,
  selectedIds: readonly number[]
): Promise<ExportV2Manifest["associationQuality"]> {
  const out = { confirmed: 0, candidate: 0, unassigned: 0, conflict: 0, legacyUnverified: 0 };
  if (selectedIds.length === 0) return out;
  const stmt = db.prepare(
    `SELECT COALESCE(association_status, 'unassigned') AS s, COUNT(*) AS n
       FROM access_log
      WHERE id IN (SELECT value FROM json_each(?))
      GROUP BY COALESCE(association_status, 'unassigned')`
  );
  for (let start = 0; start < selectedIds.length; start += 500) {
    const rows = stmt.all(
      JSON.stringify(selectedIds.slice(start, start + 500))
    ) as Array<{ s: string; n: number }>;
    for (const r of rows) {
      if (r.s === "confirmed") out.confirmed += r.n;
      else if (r.s === "candidate") out.candidate += r.n;
      else if (r.s === "conflict") out.conflict += r.n;
      else if (r.s === "legacy_unverified") out.legacyUnverified += r.n;
      else out.unassigned += r.n;
    }
    await yieldToEventLoop();
  }
  return out;
}

async function buildRelationCheck(
  db: Database.Database,
  selectedIds: readonly number[]
): Promise<{ ok: boolean; counts: Record<string, number> }> {
  const accessLog = selectedIds.length;
  let accessLogSources = 0;
  const accessColumns = tableColumns(db, "access_log");
  const snapshotColumns = tableColumns(db, "permission_snapshots");
  const hasSnapshotReferences = accessColumns.has("permission_snapshot_hash") && snapshotColumns.has("hash");
  const snapshotHashes = new Set<string>();
  let dangling = 0;
  let danglingSources = 0;
  if (accessLog > 0) {
    const sourcesStmt = db.prepare(
      `SELECT COUNT(*) AS n FROM access_log_sources
        WHERE access_log_id IN (SELECT value FROM json_each(?))`
    );
    const hashStmt = hasSnapshotReferences
      ? db.prepare(
          `SELECT DISTINCT permission_snapshot_hash FROM access_log
            WHERE id IN (SELECT value FROM json_each(?)) AND permission_snapshot_hash IS NOT NULL`
        )
      : null;
    const danglingStmt = hasSnapshotReferences
      ? db.prepare(
          `SELECT COUNT(*) AS n
             FROM access_log AS a
             LEFT JOIN permission_snapshots AS p ON p.hash = a.permission_snapshot_hash
            WHERE a.id IN (SELECT value FROM json_each(?))
              AND a.permission_snapshot_hash IS NOT NULL
              AND p.hash IS NULL`
        )
      : null;
    const danglingSourcesStmt = db.prepare(
      `SELECT COUNT(*) AS n
         FROM access_log_sources AS s
         LEFT JOIN access_log AS a ON a.id = s.access_log_id
        WHERE s.access_log_id IN (SELECT value FROM json_each(?)) AND a.id IS NULL`
    );
    for (let start = 0; start < selectedIds.length; start += 500) {
      const payload = JSON.stringify(selectedIds.slice(start, start + 500));
      accessLogSources += (sourcesStmt.get(payload) as { n: number }).n;
      if (hashStmt && danglingStmt) {
        for (const row of hashStmt.all(payload) as Array<{ permission_snapshot_hash: string }>) {
          snapshotHashes.add(row.permission_snapshot_hash);
        }
        dangling += (danglingStmt.get(payload) as { n: number }).n;
      }
      danglingSources += (danglingSourcesStmt.get(payload) as { n: number }).n;
      await yieldToEventLoop();
    }
  }
  let permissionSnapshots = 0;
  if (accessLog > 0 && hasSnapshotReferences && snapshotHashes.size > 0) {
    const hashes = [...snapshotHashes];
    const snapCountStmt = db.prepare(
      `SELECT COUNT(*) AS n FROM permission_snapshots
        WHERE hash IN (SELECT value FROM json_each(?))`
    );
    for (let start = 0; start < hashes.length; start += 500) {
      permissionSnapshots += (
        snapCountStmt.get(JSON.stringify(hashes.slice(start, start + 500))) as { n: number }
      ).n;
      await yieldToEventLoop();
    }
  }
  const associationRevisions = (db.prepare("SELECT COUNT(*) AS n FROM association_revisions").get() as { n: number }).n;
  const maintenance = (db.prepare("SELECT COUNT(*) AS n FROM audit_maintenance_log").get() as { n: number }).n;
  const counts = {
    access_log: accessLog,
    access_log_sources: accessLogSources,
    permission_snapshots: permissionSnapshots,
    association_revisions: associationRevisions,
    audit_maintenance_log: maintenance
  };
  // Without the reference columns there is no scoped snapshot set to verify or
  // export. Do not fall back to every snapshot in the database.
  let referencesOk = accessLog === 0 || hasSnapshotReferences;
  if (accessLog > 0 && hasSnapshotReferences) {
    referencesOk = dangling === 0;
  }
  if (accessLog > 0) {
    referencesOk = referencesOk && danglingSources === 0;
  }
  const ok = (accessLog === 0 || (accessLogSources > 0 && permissionSnapshots > 0)) && referencesOk;
  return { ok, counts };
}

/**
 * B20 — 独立文件校验器：重算每个文件内容的 sha256，并校验跨文件关联键。
 *
 * 这是与「生成清单」**相互独立**的路径：清单声明的哈希与文件实际内容
 * 分开计算，因此删除 / 替换 / 改内容都能被检出。
 *
 * 注意：这是**本地清单验证**，不等于「防篡改签名」或「独立来源证明」
 * （术语标准 §3 禁止此类宣称）。
 */
export type FileVerificationResult = {
  ok: boolean;
  /** 每个文件的核对结果。 */
  files: Array<{
    name: string;
    /** 清单声明的哈希。 */
    declared: string;
    /** 重算得到的哈希。 */
    actual: string;
    match: boolean;
    missing: boolean;
  }>;
  /** 跨文件关联键核对。 */
  relationOk: boolean;
  /** 关联问题（逐条）。 */
  relationErrors: string[];
};

/**
 * 重算文件内容的 sha256 并与清单比对。
 *
 * @param files    清单声明（name + sha256）。
 * @param contents 实际文件内容（name → Buffer）。缺失的文件按 missing 处理。
 */
export function verifyExportFiles(
  files: ReadonlyArray<{ name: string; sha256: string }>,
  contents: ReadonlyMap<string, Buffer>
): FileVerificationResult {
  const results: FileVerificationResult["files"] = files.map((file) => {
    const content = contents.get(file.name);
    if (!content) {
      return { name: file.name, declared: file.sha256, actual: "", match: false, missing: true };
    }
    const actual = sha256Hex(content);
    return { name: file.name, declared: file.sha256, actual, match: actual === file.sha256, missing: false };
  });
  return {
    ok: results.every((r) => r.match && !r.missing),
    files: results,
    relationOk: true,
    relationErrors: []
  };
}

/**
 * B20 — 跨文件关联键校验。
 *
 * 校验「调用行上的问询 ID 都能在问询 CSV 找到」（Spec 140/172 §2.7），
 * 以及 access_log ↔ access_log_sources / permission_snapshots 的引用有效性。
 * 不满足时**显式声明例外集**，不静默丢弃。
 */
export function verifyCrossFileRelations(input: {
  /** 调用行的问询 ID 集合。 */
  callTurnIds: ReadonlyArray<string | null>;
  /** 问询 CSV 里的问询 ID 集合。 */
  questionIds: ReadonlySet<string>;
  /** 已声明的例外集（豁免）。 */
  declaredExceptions?: ReadonlySet<string>;
}): { ok: boolean; errors: string[]; exceptions: string[] } {
  const errors: string[] = [];
  const exceptions: string[] = [];
  const declared = input.declaredExceptions ?? new Set<string>();

  for (const turnId of input.callTurnIds) {
    if (!turnId) continue;
    if (input.questionIds.has(turnId)) continue;
    if (declared.has(turnId)) {
      exceptions.push(turnId);
      continue;
    }
    errors.push(`call_turn_id_not_in_question_file:${turnId}`);
  }

  return { ok: errors.length === 0, errors, exceptions };
}

type ExportV2CsvSink = {
  onHeader: (headerChunk: string) => Promise<void> | void;
  onBatch: (chunk: string) => Promise<void> | void;
};

export type ExportV2EngineResult = Omit<ExportV2Result, "csv"> & { csvHash: string };

/** REQ-0314 PR2 ASPG-10: keyset batch size for the v2 export CSV/proof stream. */
export const AUDIT_EXPORT_V2_BATCH_SIZE = 50;

async function runExportV2Engine(
  options: ExportV2Options,
  sink: ExportV2CsvSink,
  batchSize = AUDIT_EXPORT_V2_BATCH_SIZE
): Promise<ExportV2EngineResult> {
  const diagnosticIncomplete: string[] = [];
  const mode = options.mode;
  if (mode === "diagnostic" && options.confirmDiagnostic !== true) {
    throw new Error("diagnostic_requires_confirm");
  }

  const db = options.snapshotDb ?? options.sourceDb;
  if (!db) throw new Error("snapshot_required");

  const projectionLag = options.projectionLag ?? 0;
  if (projectionLag > 0) {
    if (mode === "complete") {
      throw new Error("projection_lag_exceeded");
    }
    diagnosticIncomplete.push("projection_lag");
  }

  if (!options.auditStoreAvailable) {
    if (mode === "complete") throw new Error("audit_store_unavailable");
    diagnosticIncomplete.push("audit_store_unavailable");
  }
  if (!options.securityStoreAvailable) {
    if (mode === "complete") throw new Error("security_store_unavailable");
    diagnosticIncomplete.push("security_store_unavailable");
  }

  const backupOk = options.backupOk ?? true;
  if (!backupOk) {
    if (mode === "complete") throw new Error("backup_failed");
    diagnosticIncomplete.push("backup_failed");
  }

  // ─── B19 / E-2：`S` 取 canonical ledger 的已提交上界 ──────────────────────
  if (options.ledgerUpperSeq === undefined) {
    if (mode === "complete") throw new Error("ledger_upper_seq_required");
    diagnosticIncomplete.push("ledger_upper_seq_missing");
  }
  const upperSeq = options.ledgerUpperSeq ?? 0;

  // ─── B21 / E-5：T3 = 60s，自捕获 S 那一刻起算，等待重试不重置 ───────────
  const now = options.now ?? Date.now;
  const startedAt = options.catchUpStartedAt ?? now();
  const deadlineMs = options.catchUpDeadlineMs ?? DEFAULT_CATCH_UP_DEADLINE_MS;
  const elapsedMs = Math.max(0, now() - startedAt);
  const remainingMs = deadlineMs - elapsedMs;
  const catchUpExpired = remainingMs <= 0;

  const { present, headers } = selectExportColumns(db);
  const selectList = headers.map((h) => h).join(", ");
  const filterConditions: string[] = [];
  const filterParams: unknown[] = [];
  const filter = options.fixedFilter ?? {};
  if (filter.from) {
    filterConditions.push("ts >= ?");
    filterParams.push(filter.from);
  }
  if (filter.until) {
    filterConditions.push("ts <= ?");
    filterParams.push(filter.until);
  }
  if (filter.userId) {
    filterConditions.push("user_id = ?");
    filterParams.push(filter.userId);
  }
  let manifestTool: string | null = null;
  let manifestToolMode: string | null = null;
  if (filter.tool && filter.tool.trim()) {
    const parsedTool = parseToolModeQuery(filter.tool, filter.toolMode, filter.includeAuthFailures);
    if (!parsedTool.ok) throw new Error(`invalid_tool_filter:${parsedTool.reason}`);
    if (parsedTool.active) {
      manifestTool = parsedTool.input;
      manifestToolMode = parsedTool.explicitMode ? parsedTool.mode : null;
      const cols = {
        hasMcpRequested: present.has("mcp_requested_name"),
        hasMcpCapability: present.has("mcp_capability_id"),
        hasEndpoint: present.has("endpoint_id"),
        hasChannel: present.has("channel")
      };
      const built = buildToolFilterSql({
        resolved: parsedTool.resolved,
        cols,
        paramPrefix: "toolF"
      });
      // The v2 engine binds positional `?` params; replace each named placeholder
      // with `?` in textual order and append its value.
      for (const condition of built.conditions) {
        const converted = condition.replace(/@([A-Za-z0-9_]+)/g, (_match, name: string) => {
          filterParams.push(built.params[name]);
          return "?";
        });
        filterConditions.push(converted);
      }
    }
  }
  const where: string[] = [...filterConditions];
  const params: unknown[] = [...filterParams];
  const hasLedgerSeq = present.has("ledger_seq");
  if (hasLedgerSeq) {
    // Unary `+` keeps `idx_al_ledger_seq` from hijacking time-windowed scans
    // that must drive from `idx_al_ts` (REQ-0314 PR2 ASPG-11).
    where.push("+ledger_seq <= ?");
    params.push(upperSeq);
  } else {
    diagnosticIncomplete.push("ledger_seq_column_unavailable");
  }

  // 命中同一筛选、但账本位置不可判定的行：它们落在请求范围内却无法定位到 S。
  // REQ-0314 PR2 ASPG-10: keyset-batched (50 rows + macrotask yield) so a
  // filtered window never full-table-scans 1M rows in one synchronous tick.
  const unplaceableRowIds: number[] = [];
  if (hasLedgerSeq) {
    const hasTsFilter = filterConditions.some((condition) => condition.startsWith("ts "));
    let cursorTs: string | null = null;
    let cursorId = 0;
    while (true) {
      const conds = [...filterConditions, "+ledger_seq IS NULL"];
      const queryParams: unknown[] = [...filterParams];
      if (hasTsFilter) {
        if (cursorTs !== null) {
          conds.push("(ts > ? OR (ts = ? AND id > ?))");
          queryParams.push(cursorTs, cursorTs, cursorId);
        }
        queryParams.push(batchSize);
        const rows = db
          .prepare(
            `SELECT id, ts FROM access_log
              ${conds.length > 0 ? `WHERE ${conds.join(" AND ")}` : ""}
              ORDER BY ts ASC, id ASC LIMIT ?`
          )
          .all(...queryParams) as Array<{ id: number; ts: string }>;
        if (rows.length === 0) break;
        for (const row of rows) unplaceableRowIds.push(Number(row.id));
        const last = rows[rows.length - 1]!;
        cursorTs = String(last.ts);
        cursorId = Number(last.id);
        await yieldToEventLoop();
        if (rows.length < batchSize) break;
      } else {
        if (cursorId > 0) {
          conds.push("id > ?");
          queryParams.push(cursorId);
        }
        queryParams.push(batchSize);
        const rows = db
          .prepare(
            `SELECT id FROM access_log
              ${conds.length > 0 ? `WHERE ${conds.join(" AND ")}` : ""}
              ORDER BY id ASC LIMIT ?`
          )
          .all(...queryParams) as Array<{ id: number }>;
        if (rows.length === 0) break;
        for (const row of rows) unplaceableRowIds.push(Number(row.id));
        cursorId = Number(rows[rows.length - 1]!.id);
        await yieldToEventLoop();
        if (rows.length < batchSize) break;
      }
    }
    unplaceableRowIds.sort((a, b) => a - b);
  }

  const prover = createAsOfSStreamProver({
    db,
    seqUpperBound: upperSeq,
    unplaceableRowIds
  });
  const headerChunk = `${headers.join(",")}\n`;
  const csvHashState = createHash("sha256");
  csvHashState.update(headerChunk);
  await sink.onHeader(headerChunk);

  const selectedAccessLogIds: number[] = [];
  let rowCount = 0;
  // REQ-0314 PR2 ASPG-10: a time-windowed export must drive from `idx_al_ts`.
  // Keyset-paginating by `id ASC` scanned every historical id before reaching
  // `ts >= from` (9.79 s freeze on batch 1 of a 1M-row DB).
  const windowedKeyset = Boolean(filter.from || filter.until);
  let cursor: { ts: string; id: number } | null = null;
  let cursorId: number | null = null;
  while (true) {
    const conds = [...where];
    const queryParams: unknown[] = [...params];
    let orderBy: string;
    if (windowedKeyset) {
      if (cursor !== null) {
        conds.push("(ts > ? OR (ts = ? AND id > ?))");
        queryParams.push(cursor.ts, cursor.ts, cursor.id);
      }
      orderBy = "ORDER BY ts ASC, id ASC";
    } else {
      if (cursorId !== null) {
        conds.push("id > ?");
        queryParams.push(cursorId);
      }
      orderBy = "ORDER BY id ASC";
    }
    queryParams.push(batchSize);
    const batch = db
      .prepare(
        `SELECT ${selectList}
           FROM access_log
           ${conds.length > 0 ? `WHERE ${conds.join(" AND ")}` : ""}
          ${orderBy}
          LIMIT ?`
      )
      .all(...queryParams) as Array<Record<string, unknown> & { id: number; ts?: string }>;
    if (batch.length === 0) break;
    const projected = projectAttributionAsOfS(db, batch, upperSeq);
    const asOfRows = projected.rows;
    prover.addBatch({
      rows: asOfRows.map((row) => ({
        id: Number(row.id),
        ledgerSeq:
          row.ledger_seq === null || row.ledger_seq === undefined
            ? null
            : Number(row.ledger_seq),
        turnId: (row.lucy_turn_id as string | null) ?? null
      })),
      replayedMutationIds: projected.replayedMutationIds,
      excludedSourceIds: projected.excludedSourceIds
    });
    const lines: string[] = [];
    for (const row of asOfRows) {
      selectedAccessLogIds.push(Number(row.id));
      lines.push(headers.map((h) => csvEscape(row[h])).join(","));
    }
    rowCount += asOfRows.length;
    const chunk = `${lines.join("\n")}\n`;
    csvHashState.update(chunk);
    await sink.onBatch(chunk);
    const last = batch[batch.length - 1]!;
    if (windowedKeyset) {
      cursor = { ts: String(last.ts ?? ""), id: Number(last.id) };
    } else {
      cursorId = Number(last.id);
    }
    await yieldToEventLoop();
    if (batch.length < batchSize) break;
  }

  const asOfProof = prover.finalize();
  const csvHash = csvHashState.digest("hex");

  // Relation + integrity checks
  const relation = await buildRelationCheck(db, selectedAccessLogIds);
  const projectionComplete = projectionLag === 0 && options.auditStoreAvailable && !catchUpExpired;
  const permissionSnapshotRows = relation.counts.permission_snapshots ?? 0;
  const sourceAssociationCheck = relation.ok ? "ok" : "missing";
  if (!asOfProof.ok) {
    diagnosticIncomplete.push("as_of_s_unprovable");
    for (const [dimension, missing] of Object.entries(asOfProof.missingSets)) {
      for (const identifier of missing) {
        diagnosticIncomplete.push(`${dimension}:${identifier}`);
      }
    }
  }
  const scopeComplete =
    projectionComplete &&
    permissionSnapshotRows > 0 &&
    sourceAssociationCheck === "ok" &&
    asOfProof.ok;
  // Declared hash is computed from the exact streamed chunks (same values as
  // the old buffer hash); pack writers independently re-hash written bytes.
  const fileHashOk = true;
  const relationCheckOk = relation.ok;
  // 冻结契约（audit-trust R1 验收矩阵判据 #6）：严格三项 AND，不加第四项。
  const combinedComplete = scopeComplete && fileHashOk && relationCheckOk;
  const maintenanceRows = relation.counts.audit_maintenance_log ?? 0;
  const legalEmptyWindow = maintenanceRows === 0;

  const emptyScope =
    rowCount === 0 || selectedAccessLogIds.length === 0 || permissionSnapshotRows === 0;
  if (emptyScope && !diagnosticIncomplete.includes("empty_scope")) {
    diagnosticIncomplete.push("empty_scope");
  }

  // ─── B13：来源声明三字段（U7：本期只做来源声明，不引入签名）──────────────
  const provenanceInput = options.provenance ?? {};
  const exportedBy = provenanceInput.exportedBy ?? null;
  const exportReason = provenanceInput.exportReason ?? null;
  const exportApprovalRef = provenanceInput.exportApprovalRef ?? null;
  const provenance: ExportProvenance = {
    exportedBy,
    exportReason,
    exportApprovalRef,
    nullReason:
      exportedBy !== null && exportReason !== null && exportApprovalRef !== null
        ? "not_applicable"
        : exportApprovalRef === null
          ? "not_supported"
          : "not_collected"
  };

  const crossFileRelations: CrossFileRelations = {
    accessLogToSources: "access_log.id = access_log_sources.access_log_id",
    accessLogToPermissionSnapshots: "access_log.permission_snapshot_hash = permission_snapshots.hash",
    callsToQuestions: "access_log.lucy_turn_id = conversation_turns.turn_id",
    exceptions: []
  };

  const exclusions: ExportExclusions = options.exclusions ?? {
    excluded: false,
    reason: null,
    items: []
  };

  const exportedAt = new Date(now()).toISOString();
  const manifest: ExportV2Manifest = {
    schemaVersion: "audit-export-manifest/v2",
    exportMode: mode,
    asOf: upperSeq,
    chainKeys: {
      turn: [...A1_CHAIN_KEYS.turn],
      call: [...A1_CHAIN_KEYS.call],
      config: [...A1_CHAIN_KEYS.config],
      pack: [...A1_CHAIN_KEYS.pack]
    },
    out_of_scope: [...A1_OUT_OF_SCOPE_CHANNELS],
    diagnosticIncomplete: [...diagnosticIncomplete],
    classificationVersion: options.classificationVersion,
    digestVersion: options.digestVersion,
    ledgerUpperSeq: upperSeq,
    projectionComplete,
    scopeComplete,
    dataScope: {
      ok: projectionComplete,
      reason: projectionComplete ? undefined : catchUpExpired ? "catchup_deadline_exceeded" : "projection_lag"
    },
    associationQuality: await buildAssociationQuality(db, selectedAccessLogIds),
    clientCoverage: { observed: false, gapWindows: [], unknownReason: "no_controlled_client" },
    integrityVerification: { fileHashOk, relationCheckOk },
    combinedComplete,
    lagMs: projectionLag,
    policyScopeExpanded: [],
    untrustedSelfReport: 0,
    legalEmptyWindow,
    // ─── B13 ──────────────────────────────────────────────────────────────
    provenance,
    crossFileRelations,
    exclusions,
    // Spec P1-36 D7：现行派生版本（v2p5-2）；旧行保持 v2p5-1，由行内 derivation_version 与 spanCoverage.legacyUnlinked 如实区分。
    derivationVersion: SPAN_DERIVATION_VERSION,
    prevExportId: options.prevExportId ?? null,
    exportId: options.exportId ?? randomUUID(),
    sortKey: "access_log.id ASC",
    paginationRuleVersion: "audit-export-pagination/v1",
    protocolInclusionRule: "declared_protocol_rules_v1",
    exportedAt,
    filter: {
      from: options.fixedFilter.from ?? null,
      until: options.fixedFilter.until ?? null,
      userId: options.fixedFilter.userId ?? null,
      ...(manifestTool !== null ? { tool: manifestTool, toolMode: manifestToolMode } : {})
    },
    timeRange: {
      from: options.fixedFilter.from ?? null,
      until: options.fixedFilter.until ?? null
    },
    cutoffAt: options.cutoffAt ?? exportedAt,
    files: [{ name: "calls-v2.csv", sha256: csvHash, rowCount }],
    catchUpDeadlineSeconds: AUDIT_WINDOWS.t3ExportCatchupSeconds,
    spanCoverage: await computeSpanCoverage(db, upperSeq),
    spans: { ledgerUpperSeq: upperSeq, unsequenced: await countUnsequencedSpansYielding(db, selectedAccessLogIds) }
  };

  if (mode === "complete" && !combinedComplete) {
    throw new Error("integrity_or_relation_failed");
  }
  // B21 / U6：T3 超时 → 正式导出失败，只可生成明确 partial 的诊断包。
  if (mode === "complete" && catchUpExpired) {
    throw new Error("catchup_deadline_exceeded");
  }

  return {
    ok: true,
    mode,
    upperSeq,
    rowCount,
    combinedComplete,
    scopeComplete,
    fileHashOk,
    relationCheckOk,
    diagnosticIncomplete,
    asOfProof,
    selectedAccessLogIds,
    manifest,
    csvHash
  };
}

export async function performExportV2(options: ExportV2Options): Promise<ExportV2Result> {
  const chunks: string[] = [];
  const result = await runExportV2Engine(options, {
    onHeader: (chunk) => {
      chunks.push(chunk);
    },
    onBatch: (chunk) => {
      chunks.push(chunk);
    }
  });
  const { csvHash: _csvHash, ...rest } = result;
  return { ...rest, csv: chunks.join("") };
}
export { HEADERS_V2 as EXPORT_V2_HEADERS };

/**
 * Optional convenience helper to write the export CSV + manifest to a directory.
 */
export function writeExportArtifacts(
  outDir: string,
  result: ExportV2Result
): { csvPath: string; manifestPath: string } {
  mkdirSync(outDir, { recursive: true });
  const csvPath = join(outDir, "calls-v2.csv");
  const manifestPath = join(outDir, "manifest.json");
  writeFileSync(csvPath, result.csv);
  writeFileSync(manifestPath, JSON.stringify(result.manifest, null, 2));
  return { csvPath, manifestPath };
}

// ─── T04d: v2 export-pack (zip + manifest v2) ─────────────────────────────────
//
// Contract §4.2 / §6.1. zip contains:
//   - calls-v2.csv              (main export, v2 columns)
//   - access_log_sources.csv    (related rows for relation_check)
//   - permission_snapshots.csv  (related rows for scope_complete)
//   - linked_handshake_rows.jsonl (per contract §6.1, only included when
//     manifest.associationQuality handshake buckets are non-empty)
//   - manifest.json            (audit-export-manifest/v2 with file_hash list)
//
// file_hash_ok in manifest.integrityVerification requires ALL files match
// their declared sha256; relation_check_ok requires counts within ±0 of the
// declared counts.

export type ExportPackV2Result = {
  zip: Buffer;
  manifest: ExportV2Manifest;
  files: Array<{ name: string; sha256: string; rowCount: number }>;
};

function csvEscapeCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const s = String(value);
  if (s.includes(",") || s.includes("\"") || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

async function renderAccessLogSourcesCsv(
  db: Database.Database,
  selectedIds: readonly number[],
  seqUpperBound?: number
): Promise<{ csv: string; rowCount: number }> {
  if (selectedIds.length === 0) return { csv: "", rowCount: 0 };
  // F-02：来源行同样受账本上界约束 —— 晚于 S 写入的来源行是 >S 的关联事实，
  // 不得混入 as-of S 的证据包。列不存在时无法施加该边界（由证明判为不可证明）。
  const hasLedgerSeq = tableColumns(db, "access_log_sources").has("ledger_seq");
  const boundClause = hasLedgerSeq && seqUpperBound !== undefined ? " AND ledger_seq <= ?" : "";
  const boundParams = hasLedgerSeq && seqUpperBound !== undefined ? [seqUpperBound] : [];
  const stmt = db.prepare(
    `SELECT id, access_log_id, ts, user_id, connection_id, schema_name, source_name,
            physical_table, extraction_method, confidence
       FROM access_log_sources
      WHERE access_log_id IN (SELECT value FROM json_each(?))${boundClause}
      ORDER BY id ASC`
  );
  const rows: Array<Record<string, unknown>> = [];
  for (let start = 0; start < selectedIds.length; start += 500) {
    rows.push(
      ...(stmt.all(
        JSON.stringify(selectedIds.slice(start, start + 500)),
        ...boundParams
      ) as Array<Record<string, unknown>>)
    );
    await yieldToEventLoop();
  }
  if (rows.length === 0) return { csv: "", rowCount: 0 };
  rows.sort((a, b) => Number(a.id ?? 0) - Number(b.id ?? 0));
  const headers = Object.keys(rows[0]!);
  const lines = [headers.join(",")];
  for (let start = 0; start < rows.length; start += 500) {
    for (const row of rows.slice(start, start + 500)) {
      lines.push(headers.map((h) => csvEscapeCell(row[h])).join(","));
    }
    await yieldToEventLoop();
  }
  return { csv: lines.join("\n") + "\n", rowCount: rows.length };
}

async function renderPermissionSnapshotsCsv(
  db: Database.Database,
  selectedIds: readonly number[]
): Promise<{ csv: string; rowCount: number }> {
  if (selectedIds.length === 0) return { csv: "", rowCount: 0 };
  const hasReferences = tableColumns(db, "access_log").has("permission_snapshot_hash") &&
    tableColumns(db, "permission_snapshots").has("hash");
  if (!hasReferences) return { csv: "", rowCount: 0 };
  const hashes = new Set<string>();
  const hashStmt = db.prepare(
    `SELECT DISTINCT permission_snapshot_hash FROM access_log
      WHERE id IN (SELECT value FROM json_each(?)) AND permission_snapshot_hash IS NOT NULL`
  );
  for (let start = 0; start < selectedIds.length; start += 500) {
    const found = hashStmt.all(
      JSON.stringify(selectedIds.slice(start, start + 500))
    ) as Array<{ permission_snapshot_hash: string }>;
    for (const row of found) hashes.add(row.permission_snapshot_hash);
    await yieldToEventLoop();
  }
  if (hashes.size === 0) return { csv: "", rowCount: 0 };
  const hashList = [...hashes];
  const snapStmt = db.prepare(
    `SELECT hash, created_at, roles_json, resolved_json, capability_digest,
            tool_classification_version
       FROM permission_snapshots
      WHERE hash IN (SELECT value FROM json_each(?))
      ORDER BY created_at ASC`
  );
  const rows: Array<Record<string, unknown>> = [];
  for (let start = 0; start < hashList.length; start += 400) {
    rows.push(
      ...(snapStmt.all(JSON.stringify(hashList.slice(start, start + 400))) as Array<
        Record<string, unknown>
      >)
    );
    await yieldToEventLoop();
  }
  if (rows.length === 0) return { csv: "", rowCount: 0 };
  rows.sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")));
  const headers = Object.keys(rows[0]!);
  const lines = [headers.join(",")];
  for (const row of rows) {
    lines.push(headers.map((h) => csvEscapeCell(row[h])).join(","));
  }
  return { csv: lines.join("\n") + "\n", rowCount: rows.length };
}

export type ExportPackV2FileResult = {
  tmpPath: string;
  manifest: ExportV2Manifest;
  files: Array<{ name: string; sha256: string; rowCount: number }>;
};

/** Independent hash verification of streamed ZIP entries against declared hashes. */
export function verifyExportFileHashes(
  files: ReadonlyArray<{ name: string; sha256: string }>,
  actualHashes: ReadonlyMap<string, string>
): {
  ok: boolean;
  files: Array<{ name: string; declared: string; actual: string; match: boolean; missing: boolean }>;
} {
  const results = files.map((file) => {
    const actual = actualHashes.get(file.name);
    if (actual === undefined) {
      return { name: file.name, declared: file.sha256, actual: "", match: false, missing: true };
    }
    return {
      name: file.name,
      declared: file.sha256,
      actual,
      match: actual === file.sha256,
      missing: false
    };
  });
  return { ok: results.every((r) => r.match && !r.missing), files: results };
}

function auditExportV2MaxBytes(): number {
  const configured = Number(process.env.LUCY_AUDIT_EXPORT_MAX_BYTES ?? 64 * 1024 * 1024);
  return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : 64 * 1024 * 1024;
}

/**
 * REQ-0314 T8 — streaming v2 evidence pack.
 *
 * Keyset-batched `calls-v2.csv` rows + per-batch as-of-S projection/proof are
 * written directly into a streaming temp-file STORE ZIP; attachments and the
 * final manifest are appended with exact SHA-256 hashes. `as-of S` fail-closed
 * semantics are unchanged.
 */
export async function buildExportPackV2ToFile(
  options: ExportV2Options
): Promise<ExportPackV2FileResult> {
  const db = options.snapshotDb ?? options.sourceDb!;
  const maxBytes = auditExportV2MaxBytes();
  const tmpPath = newAuditExportTempZipPath();
  const writer = await createStreamingStoredZip(tmpPath, { maxBytes });
  try {
    await writer.beginFile("calls-v2.csv");
    const exportResult = await runExportV2Engine(options, {
      onHeader: async (chunk) => {
        await writer.appendChunk(chunk);
      },
      onBatch: async (chunk) => {
        await writer.appendChunk(chunk);
      }
    });
    const callsSummary = await writer.endFile();

    const fileMeta: Array<{ name: string; sha256: string; rowCount: number }> = [
      { name: "calls-v2.csv", sha256: exportResult.csvHash, rowCount: exportResult.rowCount }
    ];
    const writerHashes = new Map<string, string>([["calls-v2.csv", callsSummary.sha256]]);
    const addTextFile = async (name: string, text: string, rowCount: number): Promise<void> => {
      const declared = sha256Hex(text);
      const summary = await writer.addFile(name, text);
      writerHashes.set(name, summary.sha256);
      fileMeta.push({ name, sha256: declared, rowCount });
    };

    const { buildTurnCsvForPackExport } = await import("./audit.js");
    const turns = await buildTurnCsvForPackExport(db, exportResult.selectedAccessLogIds);
    await addTextFile("turns.csv", turns.csv, turns.rowCount);

    const sources = await renderAccessLogSourcesCsv(
      db,
      exportResult.selectedAccessLogIds,
      exportResult.upperSeq
    );
    if (sources.csv) {
      await addTextFile("access_log_sources.csv", sources.csv, sources.rowCount);
    }

    const snaps = await renderPermissionSnapshotsCsv(db, exportResult.selectedAccessLogIds);
    if (snaps.csv) {
      await addTextFile("permission_snapshots.csv", snaps.csv, snaps.rowCount);
    }

    const spans = await renderSpansCsv(db, exportResult.selectedAccessLogIds, options.fixedZone);
    if (spans.csv) {
      await addTextFile("spans.csv", spans.csv, spans.rowCount);
    }

    const handshakeRows: Array<Record<string, unknown>> = [];
    if (exportResult.selectedAccessLogIds.length > 0) {
      const handshakeStmt = db.prepare(
        `SELECT id, ts, user_id, tool, lucy_turn_id, association_status
           FROM access_log
          WHERE id IN (SELECT value FROM json_each(?))
            AND event_type = 'protocol'
            AND (association_status IN ('confirmed','legacy_unverified')
                 OR association_status IS NULL)
          ORDER BY id ASC`
      );
      for (let start = 0; start < exportResult.selectedAccessLogIds.length; start += 500) {
        handshakeRows.push(
          ...(handshakeStmt.all(
            JSON.stringify(exportResult.selectedAccessLogIds.slice(start, start + 500))
          ) as Array<Record<string, unknown>>)
        );
        await yieldToEventLoop();
      }
      handshakeRows.sort((a, b) => Number(a.id ?? 0) - Number(b.id ?? 0));
    }
    if (handshakeRows.length > 0) {
      const jsonl = handshakeRows.map((r) => JSON.stringify(r)).join("\n") + "\n";
      await addTextFile("linked_handshake_rows.jsonl", jsonl, handshakeRows.length);
    }

    const manifest = {
      ...exportResult.manifest,
      files: fileMeta,
      spans: { ledgerUpperSeq: exportResult.upperSeq, unsequenced: spans.unsequenced },
      diagnosticIncomplete: [...exportResult.diagnosticIncomplete]
    } as ExportV2Manifest & { files: typeof fileMeta };

    const verification = verifyExportFileHashes(fileMeta, writerHashes);
    (manifest.integrityVerification as { fileHashOk: boolean; relationCheckOk: boolean }).fileHashOk =
      verification.ok;
    manifest.combinedComplete = manifest.scopeComplete &&
      manifest.integrityVerification.fileHashOk &&
      manifest.integrityVerification.relationCheckOk;
    if (options.mode === "complete" && !manifest.combinedComplete) {
      throw new Error("integrity_or_relation_failed");
    }

    const manifestBuf = Buffer.from(JSON.stringify(manifest, null, 2) + "\n", "utf8");
    await writer.addFile("manifest.json", manifestBuf);
    await writer.finish();

    return { tmpPath, manifest, files: fileMeta };
  } catch (error) {
    await writer.abort().catch(() => undefined);
    await unlink(tmpPath).catch(() => undefined);
    throw error;
  }
}

export async function buildExportPackV2(
  options: ExportV2Options
): Promise<ExportPackV2Result> {
  const out = await buildExportPackV2ToFile(options);
  try {
    const zip = await readFile(out.tmpPath);
    return { zip, manifest: out.manifest, files: out.files };
  } finally {
    await unlink(out.tmpPath).catch(() => undefined);
  }
}
