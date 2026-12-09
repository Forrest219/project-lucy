import { createHash } from "node:crypto";
import { encodeAuditSqlText, type EncodedAuditSql } from "../proxy/audit-privacy.js";
import type { QueryArtifactKind } from "./query-artifact-crypto.js";

const SEMANTIC_KEYS = [
  "measures",
  "dimensions",
  "filters",
  "segments",
  "order_by",
  "orderBy",
  "limit",
  "connectionId",
  "source",
  "sources"
] as const;

export type CapturedQueryPayload = {
  kind: QueryArtifactKind;
  plaintext: string;
  queryHash: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

export function extractRawSqlFromArgs(toolArgs: unknown): string | undefined {
  const record = asRecord(toolArgs);
  if (!record) return undefined;
  for (const key of ["sql", "query"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
}

export function extractSqlFromToolResult(body: unknown): string | undefined {
  const root = asRecord(body);
  if (!root) return undefined;
  const result = asRecord(root.result) ?? root;

  const structured = asRecord(result.structuredContent);
  if (typeof structured?.sql === "string" && structured.sql.trim()) {
    return structured.sql;
  }
  if (typeof result.sql === "string" && result.sql.trim()) {
    return result.sql;
  }

  const content = result.content;
  if (Array.isArray(content)) {
    for (const item of content) {
      const block = asRecord(item);
      if (!block) continue;
      if (typeof block.text === "string") {
        try {
          const parsed = JSON.parse(block.text) as unknown;
          const parsedRecord = asRecord(parsed);
          if (typeof parsedRecord?.sql === "string" && parsedRecord.sql.trim()) {
            return parsedRecord.sql;
          }
        } catch {
          // not JSON text
        }
      }
    }
  }
  return undefined;
}

export function buildSemanticQueryPlaintext(toolArgs: unknown): string | undefined {
  const record = asRecord(toolArgs);
  if (!record) return undefined;
  const picked: Record<string, unknown> = {};
  for (const key of SEMANTIC_KEYS) {
    if (record[key] !== undefined) picked[key] = record[key];
  }
  if (Object.keys(picked).length === 0) return undefined;
  return JSON.stringify(picked);
}

export function captureQueryPayload(options: {
  toolArgs: unknown;
  toolResultBody?: unknown;
}): CapturedQueryPayload | null {
  const fromResult = extractSqlFromToolResult(options.toolResultBody);
  if (fromResult) {
    return {
      kind: "generated_sql",
      plaintext: fromResult,
      queryHash: createHash("sha256").update(fromResult).digest("hex")
    };
  }
  const fromArgs = extractRawSqlFromArgs(options.toolArgs);
  if (fromArgs) {
    return {
      kind: "raw_sql",
      plaintext: fromArgs,
      queryHash: createHash("sha256").update(fromArgs).digest("hex")
    };
  }
  const semantic = buildSemanticQueryPlaintext(options.toolArgs);
  if (semantic) {
    return {
      kind: "semantic_query",
      plaintext: semantic,
      queryHash: createHash("sha256").update(semantic).digest("hex")
    };
  }
  return null;
}

// ─── REQ-0219 D8 §2.2 — SQL 三字段观测 ───────────────────────────────────────

/**
 * REQ-0219 D8 — `sql_text` 只取 KTX 编译回显的固定位置。
 *
 * 步骤 0（Docker 实测）尚未完成，所有工具默认 `position_not_verified`。
 * 实测后按工具 + KTX 版本范围补充此表，不再是 `unavailable`。
 *
 * 表结构：toolName → KTX 版本前缀（"" 表示任意） → 提取路径标识
 * 提取路径标识仅供调试，实际提取由 `extractKtxSqlAtPosition` 执行。
 */
export const KTX_SQL_POSITION_TABLE: Readonly<
  Record<string, Record<string, "structuredContent.sql" | "unavailable">>
> = {
  // After Docker step-0 verification, fill entries like:
  // lucy_query: { "": "structuredContent.sql" }
  // lucy_explain_query: { "": "structuredContent.sql" }
  // etc.
};

/** REQ-0219 D8 — `sql_text` 缺失原因。 */
export type SqlMissingReason =
  | "position_not_verified"    // 步骤 0 未做，不可得
  | "tool_not_applicable"      // 无 SQL 工具（read_source、catalog 等）
  | "denied_before_upstream"   // 请求被拒，未到达上游
  | "upstream_no_sql"          // 上游响应存在但未携带 SQL
  | "buffer_overflow"          // 缓冲读取超限，未读完整响应
  | "hive_sql_from_args";      // Hive 路径，SQL 来自请求参数

/** REQ-0219 §2.2 — `sql_sent` 取值。 */
export type SqlSentValue = "yes" | "no" | "unknown" | "not_applicable";

/** REQ-0219 §2.2 — `sql_exec` 取值。 */
export type SqlExecValue = "ok" | "failed" | "not_executed" | "unknown" | "not_applicable";

/** REQ-0219 D8 §2.2 — SQL 三字段观测结果。 */
export type ObservedSqlFields = {
  /** `sql_text`：编码后 SQL；null 表示不可得，原因见 `sqlMissingReason`。*/
  sqlText: EncodedAuditSql | null;
  /** `sql_text` 缺失原因（`sqlText` 不为 null 时为 undefined）。 */
  sqlMissingReason?: SqlMissingReason;
  /** `sql_sent`：SQL 是否已到达数据库（§2.2 观测点，不由请求已发出推断）。 */
  sqlSent: SqlSentValue;
  /** `sql_exec`：SQL 执行结果。 */
  sqlExec: SqlExecValue;
};

/**
 * REQ-0219 D8 §2.2 — 按工具与路径计算 SQL 三字段。
 *
 * `outcome`: "ok" | "error" | "denied" | "budget_stop"
 * `isDbError`: KTX 返回明示数据库错误（isError=true in result）
 * `hiveTargetStatementState`: Hive 子进程 ExecuteStatement 应答状态（Hive 路径专用）
 * `hiveSql`: Hive 路径：Lucy 实际发给桥的 SQL
 * `bufferOverflow`: 缓冲读取超限早退
 */
export function observeSqlFields(options: {
  toolName: string;
  outcome: "ok" | "error" | "denied" | "budget_stop";
  isDbError?: boolean;
  hiveTargetStatementState?: "sent" | "not_sent" | "unknown";
  hiveSql?: string;
  bufferOverflow?: boolean;
}): ObservedSqlFields {
  const { toolName, outcome, isDbError, hiveTargetStatementState, hiveSql, bufferOverflow } = options;

  // ── 无 SQL 工具（lucy_read_source、lucy_catalog 等）────────────────────────
  const NO_SQL_TOOLS = new Set([
    "lucy_read_source",
    "lucy_catalog",
    "lucy_freshness",
    "lucy_skill_search",
    "lucy_skill_read",
    "wiki_search",
    "wiki_read",
    "lucy_begin_question",
    "lucy_continue_question",
    "connection_list"
  ]);
  if (NO_SQL_TOOLS.has(toolName)) {
    return { sqlText: null, sqlMissingReason: "tool_not_applicable", sqlSent: "not_applicable", sqlExec: "not_applicable" };
  }

  // ── 请求被拒（参数、ACL、预算、选表）──────────────────────────────────────
  if (outcome === "denied" || outcome === "budget_stop") {
    return { sqlText: null, sqlMissingReason: "denied_before_upstream", sqlSent: "no", sqlExec: "not_executed" };
  }

  // ── 缓冲读取超限（上游已收到请求，无数据库侧证据）────────────────────────
  if (bufferOverflow) {
    return { sqlText: null, sqlMissingReason: "buffer_overflow", sqlSent: "unknown", sqlExec: "unknown" };
  }

  // ── lucy_explain_query（KTX 路径）──────────────────────────────────────────
  if (toolName === "lucy_explain_query") {
    // sql_text：从 KTX 编译结果提取，位置未经 Docker 验证 → not_verified
    const posEntry = (KTX_SQL_POSITION_TABLE[toolName] ?? {})[""] ?? "unavailable";
    if (posEntry === "unavailable") {
      return { sqlText: null, sqlMissingReason: "position_not_verified", sqlSent: "no", sqlExec: "not_executed" };
    }
    return { sqlText: null, sqlMissingReason: "position_not_verified", sqlSent: "no", sqlExec: "not_executed" };
  }

  // ── Hive 分流路径 ──────────────────────────────────────────────────────────
  if (hiveTargetStatementState !== undefined) {
    // sql_text：Lucy 发给桥的 SQL，直接可得
    const sqlText = hiveSql?.trim() ? encodeAuditSqlText(hiveSql) : null;
    if (!sqlText) {
      return { sqlText: null, sqlMissingReason: "upstream_no_sql", sqlSent: mapHiveSqlSent(hiveTargetStatementState), sqlExec: mapHiveSqlExec(hiveTargetStatementState, outcome) };
    }
    return {
      sqlText,
      sqlMissingReason: undefined,
      sqlSent: mapHiveSqlSent(hiveTargetStatementState),
      sqlExec: mapHiveSqlExec(hiveTargetStatementState, outcome)
    };
  }

  // ── KTX 路径（lucy_query、lucy_certified_route、lucy_report_template）──────
  const posEntry = (KTX_SQL_POSITION_TABLE[toolName] ?? {})[""] ?? "unavailable";
  if (posEntry === "unavailable") {
    // 步骤 0 未做：sql_text 不可得；sql_sent/sql_exec 按 §2.2 KTX 行推断
    return {
      sqlText: null,
      sqlMissingReason: "position_not_verified",
      sqlSent: mapKtxSqlSent(outcome, isDbError),
      sqlExec: mapKtxSqlExec(outcome, isDbError)
    };
  }
  // posEntry === "structuredContent.sql" (populated after Docker step-0)
  return {
    sqlText: null,
    sqlMissingReason: "position_not_verified",
    sqlSent: mapKtxSqlSent(outcome, isDbError),
    sqlExec: mapKtxSqlExec(outcome, isDbError)
  };
}

/** §2.2 KTX 行 — `sql_sent` 推断：结果行或明示数据库错误为 yes，其余 unknown。 */
function mapKtxSqlSent(outcome: string, isDbError?: boolean): SqlSentValue {
  if (outcome === "ok") return "yes";       // 有结果行
  if (isDbError) return "yes";             // 明示数据库错误
  return "unknown";
}

/** §2.2 KTX 行 — `sql_exec` 推断。 */
function mapKtxSqlExec(outcome: string, isDbError?: boolean): SqlExecValue {
  if (outcome === "ok") return "ok";
  if (isDbError) return "failed";
  return "unknown";
}

/** §2.2 Hive 行 — `sql_sent` 由 ExecuteStatement 应答判定。 */
function mapHiveSqlSent(state: "sent" | "not_sent" | "unknown"): SqlSentValue {
  if (state === "sent") return "yes";
  if (state === "not_sent") return "no";
  return "unknown";
}

/** §2.2 Hive 行 — `sql_exec` 由 ExecuteStatement 应答与 outcome 判定。 */
function mapHiveSqlExec(state: "sent" | "not_sent" | "unknown", outcome: string): SqlExecValue {
  if (state === "not_sent") return "not_executed";
  if (state === "unknown") return "unknown";
  if (outcome === "ok") return "ok";
  return "failed";
}

export function mergeIncludeSql(args: Record<string, unknown>): Record<string, unknown> {
  const include = args.include;
  const list = Array.isArray(include)
    ? include.filter((item): item is string => typeof item === "string")
    : [];
  if (!list.includes("sql")) list.push("sql");
  return { ...args, include: list };
}
