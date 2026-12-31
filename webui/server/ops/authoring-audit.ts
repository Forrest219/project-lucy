/**
 * REQ-0375 — 作者执行审计（`audit.sqlite` 的 `authoring_runs` 表）。
 *
 * 合同（Spec v0.3「S2 冻结：作者制品、规则样例、执行与审计」）：
 * - 追加写，唯一键 `(request_id, target_index)`；`run_id` 是
 *   `${request_id}:${target_index}`（target_index 为 0 基序号，从最后一个冒号切分）。
 * - 只记录执行证据（实例、主体、策略代次、工具、意图、修订、规则摘要、目标/候选摘要、
 *   步骤摘要、耗时、失败类别、计划引用），**绝不存口令、令牌、原始材料、完整正文或候选正文**。
 * - 同步读写，直接使用调用方传入的 better-sqlite3 句柄：处于外层 `db.transaction()` 中时
 *   随外层事务一起提交/回滚（直接预览的审计行与新计划同事务落盘）。本模块不自行开事务、
 *   不关闭连接。
 * - 写入失败必须抛出，由调用方按合同丢弃候选（prepare）或回落 v1 原预览（直接预览）。
 */

import type Database from "better-sqlite3";

export interface AuthorAuditRow {
  /** `${request_id}:${target_index}`，target_index 为 0 基。 */
  run_id: string;
  plan_id?: string;
  actor: string;
  tool: string;
  target_digest: string;
  candidate_digest: string;
  revision: string;
  rules_digest: string;
  status: string;
  elapsed_ms: number;
  steps: unknown;
  policy_generation?: string;
  instance?: string;
  /** 可选扩展（不改变冻结调用形状）：由调用方给出时落库，缺省为 null。 */
  intent?: string;
  target_kind?: string;
  failure_category?: string;
  plan_schema_version?: number;
}

/** 审计步骤只保留 Spec 冻结的摘要字段，其余字段（含任何正文/材料）一律丢弃。 */
const STEP_FIELDS = [
  "step_id",
  "rules_digest",
  "result",
  "checks_applied",
  "findings_count",
  "duration_ms",
  "failure_category"
] as const;

const STEP_STRING_MAX = 512;

const CREATE_SQL = `
  CREATE TABLE IF NOT EXISTS authoring_runs (
    request_id          TEXT NOT NULL,
    target_index        INTEGER NOT NULL,
    ts                  TEXT NOT NULL,
    instance_id         TEXT,
    actor               TEXT NOT NULL,
    policy_generation   TEXT,
    tool                TEXT NOT NULL,
    intent              TEXT,
    revision            TEXT NOT NULL,
    rules_digest        TEXT NOT NULL,
    target_kind         TEXT,
    target_digest       TEXT NOT NULL,
    candidate_digest    TEXT NOT NULL,
    status              TEXT NOT NULL,
    steps_json          TEXT NOT NULL,
    duration_ms         INTEGER NOT NULL,
    failure_category    TEXT,
    plan_id             TEXT,
    plan_schema_version INTEGER,
    PRIMARY KEY (request_id, target_index)
  );
  CREATE INDEX IF NOT EXISTS idx_authoring_runs_plan ON authoring_runs(plan_id);
`;

const INSERT_SQL = `
  INSERT INTO authoring_runs (
    request_id, target_index, ts, instance_id, actor, policy_generation, tool,
    intent, revision, rules_digest, target_kind, target_digest, candidate_digest,
    status, steps_json, duration_ms, failure_category, plan_id, plan_schema_version
  ) VALUES (
    @request_id, @target_index, @ts, @instance_id, @actor, @policy_generation, @tool,
    @intent, @revision, @rules_digest, @target_kind, @target_digest, @candidate_digest,
    @status, @steps_json, @duration_ms, @failure_category, @plan_id, @plan_schema_version
  )
`;

const ensuredDatabases = new WeakSet<object>();

function ensureAuthoringAuditSchema(db: Database.Database): void {
  if (ensuredDatabases.has(db)) return;
  db.exec(CREATE_SQL);
  ensuredDatabases.add(db);
}

function isMissingTableError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as { code?: unknown; message?: unknown };
  if (record.code === "SQLITE_ERROR" && typeof record.message === "string") {
    return /no such table:\s*authoring_runs/i.test(record.message);
  }
  return typeof record.message === "string" && /no such table:\s*authoring_runs/i.test(record.message);
}

function parseRunId(runId: string): { requestId: string; targetIndex: number } | null {
  if (typeof runId !== "string") return null;
  const separator = runId.lastIndexOf(":");
  if (separator <= 0 || separator === runId.length - 1) return null;
  const requestId = runId.slice(0, separator);
  const rawIndex = runId.slice(separator + 1);
  if (!/^(0|[1-9][0-9]*)$/.test(rawIndex)) return null;
  const targetIndex = Number(rawIndex);
  if (!Number.isSafeInteger(targetIndex) || targetIndex < 0) return null;
  return { requestId, targetIndex };
}

function sanitizeSteps(steps: unknown): { json: string; failureCategory: string | null } {
  if (!Array.isArray(steps)) return { json: "[]", failureCategory: null };
  let failureCategory: string | null = null;
  const cleaned: Array<Record<string, unknown>> = [];
  for (const rawStep of steps) {
    if (!rawStep || typeof rawStep !== "object" || Array.isArray(rawStep)) continue;
    const source = rawStep as Record<string, unknown>;
    const step: Record<string, unknown> = {};
    for (const field of STEP_FIELDS) {
      if (!(field in source)) continue;
      const value = source[field];
      if (value === undefined) continue;
      if (typeof value === "string") {
        step[field] = value.slice(0, STEP_STRING_MAX);
      } else if (typeof value === "number" || typeof value === "boolean" || value === null) {
        step[field] = value;
      }
    }
    if (Object.keys(step).length === 0) continue;
    if (failureCategory === null && typeof step.failure_category === "string" && step.failure_category.length > 0) {
      failureCategory = step.failure_category;
    }
    cleaned.push(step);
  }
  return { json: JSON.stringify(cleaned), failureCategory };
}

function toStringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function toSafeDuration(value: unknown): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < 0) return 0;
  return Math.round(numeric);
}

/**
 * 同步写入一条作者执行审计行。
 *
 * 直接执行单条 INSERT，不开启独立事务：外层 `db.transaction()` 可把本行与新计划行
 * 一起提交或回滚。唯一键冲突（同一 run_id 重复写入）原样抛出，绝不静默覆盖。
 */
export function writeAuthorAudit(db: Database.Database, row: AuthorAuditRow): void {
  if (!db || typeof db.prepare !== "function") {
    throw new Error("ops_authoring_audit_invalid_db");
  }
  const parsed = parseRunId(row.run_id);
  if (!parsed) {
    throw new Error("ops_authoring_audit_invalid_run_id");
  }

  const planId = toStringOrNull(row.plan_id);
  const sanitized = sanitizeSteps(row.steps);
  const failureCategory = toStringOrNull(row.failure_category) ?? sanitized.failureCategory;
  const planSchemaVersion =
    row.plan_schema_version !== undefined
      ? row.plan_schema_version
      : planId !== null
        ? 2
        : null;

  const params = {
    request_id: parsed.requestId,
    target_index: parsed.targetIndex,
    ts: new Date().toISOString(),
    instance_id: toStringOrNull(row.instance),
    actor: row.actor,
    policy_generation: toStringOrNull(row.policy_generation),
    tool: row.tool,
    intent: toStringOrNull(row.intent),
    revision: row.revision,
    rules_digest: row.rules_digest,
    target_kind: toStringOrNull(row.target_kind),
    target_digest: row.target_digest,
    candidate_digest: row.candidate_digest,
    status: row.status,
    steps_json: sanitized.json,
    duration_ms: toSafeDuration(row.elapsed_ms),
    failure_category: failureCategory,
    plan_id: planId,
    plan_schema_version: planSchemaVersion
  };

  const insert = (): void => {
    db.prepare(INSERT_SQL).run(params);
  };

  ensureAuthoringAuditSchema(db);
  try {
    insert();
  } catch (error) {
    // 首次调用若发生在外层事务中并随后回滚，表可能被一并回滚；这里重建并重试一次。
    if (isMissingTableError(error)) {
      ensuredDatabases.delete(db);
      ensureAuthoringAuditSchema(db);
      insert();
      return;
    }
    throw error;
  }
}

/**
 * 提交 v2 计划前核验对应审计行是否存在：`request_id`/`target_index` 来自 `runId`，
 * 且 `plan_id` 与 `candidate_digest` 精确匹配。表不存在时视为不存在（返回 false）。
 */
export function hasAuthorAudit(
  db: Database.Database,
  runId: string,
  planId: string,
  candidateDigest: string
): boolean {
  if (!db || typeof db.prepare !== "function") return false;
  const parsed = parseRunId(runId);
  if (!parsed) return false;
  if (typeof planId !== "string" || planId.length === 0) return false;
  if (typeof candidateDigest !== "string" || candidateDigest.length === 0) return false;
  try {
    const found = db
      .prepare(
        `SELECT 1 AS found FROM authoring_runs
         WHERE request_id = ? AND target_index = ? AND plan_id = ? AND candidate_digest = ?
         LIMIT 1`
      )
      .get(parsed.requestId, parsed.targetIndex, planId, candidateDigest);
    return found !== undefined;
  } catch (error) {
    if (isMissingTableError(error)) return false;
    throw error;
  }
}
