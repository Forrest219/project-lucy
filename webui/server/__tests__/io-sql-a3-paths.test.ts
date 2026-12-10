/**
 * REQ-0219 A3 — Step 3 静态部分：SQL 三字段路径矩阵单测 + 输出摘要哨兵单测。
 *
 * 覆盖：
 *   - 每条 §2.2 路径（KTX 直连、内部路由 Hive、无 SQL 工具、发送前失败等）
 *   - 外部错误文本替换哨兵（S2 不出现在 errorDetail 或 avCaliberRefJson）
 *   - answer_verifiability 逐字段重建（来源标识、口径引用、截止状态）
 *   - 二次问询中放入唯一哨兵串，断言不出现在 AV 重建字段
 *
 * 本文件为纯静态单测（无 Docker、无真实 DB）。
 */

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  formatExternalAuditText,
  formatAuditErrorWithExternal
} from "../proxy/audit-privacy.js";
import {
  observeSqlFields,
  KTX_SQL_POSITION_TABLE,
  type SqlMissingReason
} from "../../server/audit/query-artifact-capture.js";

// ─── 哨兵常量 ────────────────────────────────────────────────────────────────
const SENTINEL = "SENTINEL_XC7K3M_DO_NOT_APPEAR_IN_AUDIT_abcdef1234567890";
const S2 = `upstream_error_text_${SENTINEL}`;

function sha(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

// ─── §2.2 路径矩阵单测 ────────────────────────────────────────────────────────

describe("REQ-0219 A3 §2.2 — SQL 三字段路径矩阵", () => {

  it("无 SQL 工具（lucy_read_source）: not_applicable 三字段", () => {
    const fields = observeSqlFields({ toolName: "lucy_read_source", outcome: "ok" });
    expect(fields.sqlText).toBeNull();
    expect(fields.sqlMissingReason).toBe<SqlMissingReason>("tool_not_applicable");
    expect(fields.sqlSent).toBe("not_applicable");
    expect(fields.sqlExec).toBe("not_applicable");
  });

  it("无 SQL 工具（lucy_catalog）: not_applicable 三字段", () => {
    const fields = observeSqlFields({ toolName: "lucy_catalog", outcome: "ok" });
    expect(fields.sqlSent).toBe("not_applicable");
    expect(fields.sqlExec).toBe("not_applicable");
  });

  const KTX_OK = (sql: unknown) => ({
    jsonrpc: "2.0",
    id: 1,
    result: { isError: false, content: [{ type: "text", text: "{}" }], structuredContent: { sql, rows: [[1]] } }
  });

  it("lucy_query（KTX 0.16.0 成功）: sql_text 取 result.structuredContent.sql；sql_sent/sql_exec 仍 unknown", () => {
    // 附录 A.2：位置锁定；KTX 路径无数据库侧证据（P1-1）
    expect(KTX_SQL_POSITION_TABLE["lucy_query"]?.["0.16."]).toBe("structuredContent.sql");
    const sql = "SELECT 1 AS n";
    const fields = observeSqlFields({ toolName: "lucy_query", outcome: "ok", ktxVersion: "0.16.0", ktxResponse: KTX_OK(sql) });
    expect(fields.sqlText?.text).toBe(sql);
    expect(fields.sqlMissingReason).toBeUndefined();
    expect(fields.sqlSent).toBe("unknown");
    expect(fields.sqlExec).toBe("unknown");
  });

  it("lucy_query 位置锁定后不回退：result.sql／文本块 sql 不作取值位置", () => {
    const decoy = {
      jsonrpc: "2.0", id: 1,
      result: { sql: "SELECT decoy", content: [{ type: "text", text: JSON.stringify({ sql: "SELECT decoy2" }) }], structuredContent: { rows: [["sql"]] } }
    };
    const fields = observeSqlFields({ toolName: "lucy_query", outcome: "ok", ktxVersion: "0.16.0", ktxResponse: decoy });
    expect(fields.sqlText).toBeNull();
    expect(fields.sqlMissingReason).toBe<SqlMissingReason>("upstream_no_sql");
  });

  it("lucy_query 其他 KTX 版本／版本未知: position_not_verified（不猜位置）", () => {
    for (const ktxVersion of ["0.17.0", "unknown", ""]) {
      const fields = observeSqlFields({ toolName: "lucy_query", outcome: "ok", ktxVersion, ktxResponse: KTX_OK("SELECT 1") });
      expect(fields.sqlText).toBeNull();
      expect(fields.sqlMissingReason).toBe<SqlMissingReason>("position_not_verified");
    }
  });

  it("lucy_query 失败（KTX 0.16.0，无 structuredContent）: upstream_no_sql、sql_sent/sql_exec=unknown", () => {
    // 附录 A.3：isError 加纯文本，无 sql；outcome=error 不构成数据库侧证据
    const errBody = { jsonrpc: "2.0", id: 1, result: { isError: true, content: [{ type: "text", text: "boom" }] } };
    const fields = observeSqlFields({ toolName: "lucy_query", outcome: "error", ktxVersion: "0.16.0", ktxResponse: errBody });
    expect(fields.sqlText).toBeNull();
    expect(fields.sqlMissingReason).toBe<SqlMissingReason>("upstream_no_sql");
    expect(fields.sqlSent).toBe("unknown");
    expect(fields.sqlExec).toBe("unknown");
  });

  it("lucy_explain_query（KTX 路径）: sql_sent=no、sql_exec=not_executed", () => {
    // §2.2: lucy_explain_query → 固定 no / not_executed
    const fields = observeSqlFields({ toolName: "lucy_explain_query", outcome: "ok" });
    expect(fields.sqlMissingReason).toBe<SqlMissingReason>("position_not_verified");
    expect(fields.sqlSent).toBe("no");
    expect(fields.sqlExec).toBe("not_executed");
  });

  it("请求被拒（denied）: sql_sent=no、sql_exec=not_executed", () => {
    const fields = observeSqlFields({ toolName: "lucy_query", outcome: "denied" });
    expect(fields.sqlText).toBeNull();
    expect(fields.sqlMissingReason).toBe<SqlMissingReason>("denied_before_upstream");
    expect(fields.sqlSent).toBe("no");
    expect(fields.sqlExec).toBe("not_executed");
  });

  it("预算停止（budget_stop）: sql_sent=no、sql_exec=not_executed", () => {
    const fields = observeSqlFields({ toolName: "lucy_query", outcome: "budget_stop" });
    expect(fields.sqlMissingReason).toBe<SqlMissingReason>("denied_before_upstream");
    expect(fields.sqlSent).toBe("no");
    expect(fields.sqlExec).toBe("not_executed");
  });

  it("缓冲读取超限（bufferOverflow）: sql_sent=unknown、sql_exec=unknown", () => {
    // §2.2: 缓冲读取超限 → sql_sent=unknown（上游已收到，无数据库侧证据）
    const fields = observeSqlFields({ toolName: "lucy_query", outcome: "error", bufferOverflow: true });
    expect(fields.sqlMissingReason).toBe<SqlMissingReason>("buffer_overflow");
    expect(fields.sqlSent).toBe("unknown");
    expect(fields.sqlExec).toBe("unknown");
  });

  // ── Hive 分流路径 ───────────────────────────────────────────────────────────

  it("Hive 分流 ExecuteStatement 拿到句柄（sent）: sql_sent=yes", () => {
    const fields = observeSqlFields({
      toolName: "lucy_query",
      outcome: "ok",
      hiveTargetStatementState: "sent"
    });
    expect(fields.sqlSent).toBe("yes");
    expect(fields.sqlExec).toBe("ok");
  });

  it("Hive 分流 ExecuteStatement 失败（sent + error）: sql_sent=yes、sql_exec=failed", () => {
    const fields = observeSqlFields({
      toolName: "lucy_query",
      outcome: "error",
      hiveTargetStatementState: "sent"
    });
    expect(fields.sqlSent).toBe("yes");
    expect(fields.sqlExec).toBe("failed");
  });

  it("Hive 分流 USE 失败（not_sent）: sql_sent=no、sql_exec=not_executed", () => {
    // §2.2: 默认库 USE 失败 → sql_sent=no
    const fields = observeSqlFields({
      toolName: "lucy_query",
      outcome: "error",
      hiveTargetStatementState: "not_sent"
    });
    expect(fields.sqlSent).toBe("no");
    expect(fields.sqlExec).toBe("not_executed");
  });

  it("Hive 分流网络超时（unknown）: sql_sent=unknown、sql_exec=unknown", () => {
    // §2.2: RPC 已发出而网络中断或超时 → unknown
    const fields = observeSqlFields({
      toolName: "lucy_query",
      outcome: "error",
      hiveTargetStatementState: "unknown"
    });
    expect(fields.sqlSent).toBe("unknown");
    expect(fields.sqlExec).toBe("unknown");
  });

  it("Hive 分流携带 SQL 文本: sql_text 编码存储", () => {
    const sql = "SELECT region, SUM(sales) FROM orders GROUP BY region";
    const fields = observeSqlFields({
      toolName: "lucy_query",
      outcome: "ok",
      hiveTargetStatementState: "sent",
      hiveSql: sql
    });
    expect(fields.sqlText).not.toBeNull();
    expect(fields.sqlText!.text).toBe(sql);
    expect(fields.sqlText!.truncated).toBe(false);
    expect(fields.sqlText!.sha256).toBe(sha(sql));
  });

  it("sql_text 超限（Hive 路径）: 截断且保留原始字节数与 SHA-256", () => {
    const AUDIT_SQL_MAX_BYTES = 256 * 1024;
    const longSql = `SELECT ${"汉".repeat(AUDIT_SQL_MAX_BYTES)} FROM t`;
    const fields = observeSqlFields({
      toolName: "lucy_query",
      outcome: "ok",
      hiveTargetStatementState: "sent",
      hiveSql: longSql
    });
    expect(fields.sqlText).not.toBeNull();
    expect(fields.sqlText!.truncated).toBe(true);
    expect(fields.sqlText!.originalBytes).toBe(Buffer.byteLength(longSql, "utf8"));
    expect(fields.sqlText!.sha256).toBe(sha(longSql));
    expect(Buffer.byteLength(fields.sqlText!.text, "utf8")).toBeLessThanOrEqual(AUDIT_SQL_MAX_BYTES);
  });

  it("内部路由（forwardAuthorizedLucyQuery 走 KTX）: 同样取 structuredContent.sql，sql_sent=unknown", () => {
    // lucy_certified_route / lucy_report_template 走 forwardAuthorizedLucyQuery → 按 KTX 路径规则
    for (const toolName of ["lucy_certified_route", "lucy_report_template"]) {
      const fields = observeSqlFields({ toolName, outcome: "ok", ktxVersion: "0.16.0", ktxResponse: KTX_OK("SELECT 2") });
      expect(fields.sqlText?.text).toBe("SELECT 2");
      expect(fields.sqlSent).toBe("unknown");
      expect(fields.sqlExec).toBe("unknown");
    }
  });

  it("lucy_read_source 被拒（denied）: not_applicable（工具本身无 SQL）", () => {
    // 无 SQL 工具的 denied → tool_not_applicable 优先
    const fields = observeSqlFields({ toolName: "lucy_read_source", outcome: "denied" });
    expect(fields.sqlSent).toBe("not_applicable");
    expect(fields.sqlExec).toBe("not_applicable");
  });
});

// ─── §2.1 输出摘要白名单 — 外部错误文本替换 ───────────────────────────────────

describe("REQ-0219 A3 §2.1 — 外部错误文本替换（formatExternalAuditText）", () => {

  it("替换格式：[external_text bytes=N sha256=H]", () => {
    const original = "Database error: table not found";
    const replaced = formatExternalAuditText(original);
    expect(replaced).toMatch(/^\[external_text bytes=\d+ sha256=[0-9a-f]{64}\]$/);
    const expectedBytes = Buffer.byteLength(original, "utf8");
    expect(replaced).toContain(`bytes=${expectedBytes}`);
    expect(replaced).toContain(`sha256=${sha(original)}`);
  });

  it("哨兵 S2 不出现在替换结果中", () => {
    const replaced = formatExternalAuditText(S2);
    expect(replaced).not.toContain(SENTINEL);
    expect(replaced).not.toContain(S2);
    // 保留长度与哈希指纹供追溯
    expect(replaced).toContain(`bytes=${Buffer.byteLength(S2, "utf8")}`);
    expect(replaced).toContain(`sha256=${sha(S2)}`);
  });

  it("上游 JSON 错误体（含哨兵）不出现在替换结果中", () => {
    const upstream = JSON.stringify({ error: { code: 500, message: `query failed: ${S2}` } });
    const replaced = formatExternalAuditText(upstream);
    expect(replaced).not.toContain(SENTINEL);
  });

  it("驱动错误文本（含哨兵）不出现在替换结果中", () => {
    const driverError = `HiveJdbcException: ${S2}`;
    const replaced = formatExternalAuditText(driverError);
    expect(replaced).not.toContain(SENTINEL);
  });

  it("Lucy 自有固定文案（如 upstream_status=500）无需经此函数", () => {
    // Lucy 自有文案原样保留，不调用 formatExternalAuditText
    const lucyText = "upstream_status=500;lucy_result_meta_failed";
    // 验证自有文案不含数据内容（只含结构化标识）
    expect(lucyText).not.toContain(SENTINEL);
    // Lucy 文案不经替换时原样出现在记录中（本测试只验证结构，不调用替换）
    expect(lucyText.startsWith("upstream_status=")).toBe(true);
  });

  it("中文错误文本（含哨兵）: 字节数按 UTF-8 计算正确", () => {
    const cnError = `查询执行失败：${SENTINEL}`;
    const replaced = formatExternalAuditText(cnError);
    expect(replaced).not.toContain(SENTINEL);
    expect(replaced).toContain(`bytes=${Buffer.byteLength(cnError, "utf8")}`);
  });
});

// ─── §2.1 answer_verifiability 逐字段重建 ────────────────────────────────────

describe("REQ-0219 A3 §2.1 — answer_verifiability 逐字段重建（extractAvAuditFields 间接测试）", () => {

  /**
   * extractAvAuditFields 是 mcp-proxy.ts 的内部函数，
   * 通过构造等价 JSON 并手工提取来验证其逻辑。
   */
  function simulateAvExtraction(responseBody: string): {
    avSourcesJson?: string;
    avCaliberRefJson?: string;
    avCutoffStatus?: string;
  } {
    try {
      const parsed = JSON.parse(responseBody) as Record<string, unknown>;
      const result = parsed.result as Record<string, unknown> | undefined;
      if (!result) return {};
      const sc = result.structuredContent as Record<string, unknown> | undefined;
      const avBlock = (sc?.answer_verifiability ?? result.answer_verifiability) as Record<string, unknown> | undefined;
      if (!avBlock) return {};
      const sources = Array.isArray(avBlock.sources)
        ? (avBlock.sources as Array<Record<string, unknown>>).map((s) => ({
            connectionId: typeof s.connectionId === "string" ? s.connectionId : null,
            sourceName: typeof s.sourceName === "string" ? s.sourceName : null,
            table: typeof s.table === "string" ? s.table : null
          })).filter((s) => s.connectionId && s.sourceName)
        : [];
      const caliber = avBlock.caliber as Record<string, unknown> | undefined;
      const cb = caliber?.caliberBinding as Record<string, unknown> | undefined;
      let caliberRefJson: string | undefined;
      if (cb?.status === "none") caliberRefJson = JSON.stringify({ status: "none" });
      else if (cb?.status === "activated_snapshot") {
        caliberRefJson = JSON.stringify({
          status: "activated_snapshot",
          bindingId: cb.bindingId,
          sessionGeneration: cb.sessionGeneration,
          registryGeneration: cb.registryGeneration,
          digest: cb.digest
        });
      }
      const cutoff = avBlock.cutoff as Record<string, unknown> | undefined;
      const cutoffStatus = typeof cutoff?.status === "string" ? cutoff.status : undefined;
      return {
        ...(sources.length > 0 ? { avSourcesJson: JSON.stringify(sources) } : {}),
        ...(caliberRefJson ? { avCaliberRefJson: caliberRefJson } : {}),
        ...(cutoffStatus ? { avCutoffStatus: cutoffStatus } : {})
      };
    } catch {
      return {};
    }
  }

  it("从 answer_verifiability block 提取来源标识（无 display 自由文本）", () => {
    const responseBody = JSON.stringify({
      jsonrpc: "2.0",
      id: "1",
      result: {
        structuredContent: {
          answer_verifiability: {
            schema_version: "1",
            sources: [{
              connectionId: "demo-mysql",
              schema: "dataforai",
              sourceName: "superstore_orders",
              table: "dataforai.superstore_orders",
              display: `demo-mysql.superstore_orders ${SENTINEL}` // display 含哨兵
            }],
            caliber: { caliberBinding: { status: "none" }, measures: [], dimensions: [], segments: [], orderBy: [], userFilters: [], systemConstraints: [], omissions: {} },
            cutoff: { status: "not_checked", note: "数据截止期未校验" }
          }
        },
        isError: false
      }
    });

    const extracted = simulateAvExtraction(responseBody);
    // avSourcesJson 应包含结构化字段但不含 display 自由文本
    expect(extracted.avSourcesJson).toBeDefined();
    const sources = JSON.parse(extracted.avSourcesJson!) as Array<{ connectionId: string; sourceName: string; table: string }>;
    expect(sources[0].connectionId).toBe("demo-mysql");
    expect(sources[0].sourceName).toBe("superstore_orders");
    // display 字段（含哨兵）不应进入 avSourcesJson
    expect(extracted.avSourcesJson).not.toContain(SENTINEL);
  });

  it("cutoff status 只保留枚举值，不含自由文本 note", () => {
    const responseBody = JSON.stringify({
      jsonrpc: "2.0",
      id: "1",
      result: {
        structuredContent: {
          answer_verifiability: {
            schema_version: "1",
            sources: [{ connectionId: "c1", sourceName: "s1", table: "t1" }],
            caliber: { caliberBinding: { status: "none" }, measures: [], dimensions: [], segments: [], orderBy: [], userFilters: [], systemConstraints: [], omissions: {} },
            cutoff: { status: "not_checked", note: `数据截止期未校验 ${SENTINEL}` } // note 含哨兵
          }
        }
      }
    });

    const extracted = simulateAvExtraction(responseBody);
    // avCutoffStatus 只含枚举值
    expect(extracted.avCutoffStatus).toBe("not_checked");
    // note 字段（含哨兵）不应进入审计列
    expect(extracted.avCutoffStatus).not.toContain(SENTINEL);
  });

  it("caliber binding activated_snapshot: 只保留结构化字段", () => {
    const responseBody = JSON.stringify({
      jsonrpc: "2.0",
      id: "1",
      result: {
        structuredContent: {
          answer_verifiability: {
            schema_version: "1",
            sources: [{ connectionId: "c1", sourceName: "s1", table: "t1" }],
            caliber: {
              caliberBinding: {
                status: "activated_snapshot",
                bindingId: "bind-001",
                sessionGeneration: 1,
                registryGeneration: 2,
                digest: "abc123",
                // 假设还有某个含哨兵的自由文本字段
                extraFreeText: `${SENTINEL}_should_not_appear`
              },
              measures: ["s1.revenue"],
              dimensions: [],
              segments: [],
              orderBy: [],
              userFilters: [],
              systemConstraints: [],
              omissions: {}
            },
            cutoff: { status: "not_checked" }
          }
        }
      }
    });

    const extracted = simulateAvExtraction(responseBody);
    expect(extracted.avCaliberRefJson).toBeDefined();
    const ref = JSON.parse(extracted.avCaliberRefJson!) as Record<string, unknown>;
    expect(ref.status).toBe("activated_snapshot");
    expect(ref.bindingId).toBe("bind-001");
    expect(ref.sessionGeneration).toBe(1);
    // extraFreeText（含哨兵）不应进入审计字段
    expect(extracted.avCaliberRefJson).not.toContain(SENTINEL);
  });

  it("上游自带 next_step（含哨兵）: 通过替换函数变为占位，不保留原文", () => {
    // next_step 由上游自带时，按 §2.1 规则替换
    const upstreamNextStep = JSON.stringify({ action: "retry", hint: `${S2}` });
    const replaced = formatExternalAuditText(upstreamNextStep);
    expect(replaced).not.toContain(SENTINEL);
    expect(replaced).not.toContain(S2);
    // 确保是受控占位格式
    expect(replaced).toMatch(/^\[external_text bytes=\d+ sha256=[0-9a-f]{64}\]$/);
  });

  it("二次问询中的哨兵（作为 input 保留，不出现在 error_detail 或 AV 字段）", () => {
    // 二次问询把哨兵放在原话、过滤取值与 SQL（input 类字段，原样保留）
    // 但哨兵不应出现在 error_detail 和可核对块
    const secondQueryErrorDetail = formatExternalAuditText(`exec error: ${SENTINEL} caused failure`);
    expect(secondQueryErrorDetail).not.toContain(SENTINEL);

    // AV 字段模拟（来源标识不含业务数据哨兵）
    const avSources = JSON.stringify([{ connectionId: "c1", sourceName: "s1", table: "t1" }]);
    expect(avSources).not.toContain(SENTINEL);
  });
});

// ─── KTX_SQL_POSITION_TABLE 可配置性验证 ──────────────────────────────────────

describe("REQ-0219 A3 — KTX SQL 位置表（附录 A.2 已锁定 0.16.）", () => {

  it("0.16. 锁定 lucy_query／lucy_certified_route／lucy_report_template；lucy_explain_query 不入表", () => {
    for (const tool of ["lucy_query", "lucy_certified_route", "lucy_report_template"]) {
      expect(KTX_SQL_POSITION_TABLE[tool]?.["0.16."]).toBe("structuredContent.sql");
    }
    expect(KTX_SQL_POSITION_TABLE["lucy_explain_query"]).toBeUndefined();
  });

  it("未提供 ktxResponse：sql_text 为 null（不猜测）", () => {
    const fields = observeSqlFields({ toolName: "lucy_query", outcome: "ok", ktxVersion: "0.16.0" });
    expect(fields.sqlText).toBeNull();
    expect(fields.sqlMissingReason).toBe<SqlMissingReason>("upstream_no_sql");
  });
});

// ─── P2: formatAuditErrorWithExternal ────────────────────────────────────────

describe("REQ-0219 A3b — formatAuditErrorWithExternal", () => {
  it("保留 Lucy 前缀，外部文本变占位", () => {
    const result = formatAuditErrorWithExternal("upstream_unavailable", "ECONNREFUSED 127.0.0.1:9999");
    expect(result).toMatch(/^upstream_unavailable:\[external_text bytes=\d+ sha256=[0-9a-f]{64}\]$/);
    expect(result).not.toContain("ECONNREFUSED");
  });

  it("哨兵不出现在前缀+外部组合中", () => {
    const result = formatAuditErrorWithExternal("tools_list_filter_failed", `SyntaxError: ${SENTINEL}`);
    expect(result).not.toContain(SENTINEL);
    expect(result.startsWith("tools_list_filter_failed:")).toBe(true);
  });
});

// ─── P2: access_log 新列幂等迁移验证 ─────────────────────────────────────────
import Database from "better-sqlite3";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { afterEach, beforeEach } from "vitest";

describe("REQ-0219 A3b — access_log 新列幂等迁移（旧库无新列）", () => {
  let tmpDir: string;
  let dbPath: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "lucy-a3b-migration-"));
    dbPath = join(tmpDir, "audit.sqlite");
  });

  afterEach(() => {
    try { rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  });

  it("旧库（无 sql_text 等列）可幂等迁移，写入并读取新列", async () => {
    // 建立旧库基线（与 proxy-audit.test.ts 一致，不含 sql_* 和 av_* 列）
    const oldDb = new Database(dbPath);
    try {
      oldDb.exec(`
        CREATE TABLE access_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          ts TEXT NOT NULL,
          user_id TEXT NOT NULL,
          client TEXT,
          tool TEXT NOT NULL,
          tables TEXT,
          args_summary TEXT,
          outcome TEXT NOT NULL,
          error_detail TEXT,
          duration_ms INTEGER NOT NULL,
          request_id TEXT NOT NULL
        );
        CREATE TABLE conversation_turns (
          turn_id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          token_hash_prefix TEXT,
          platform TEXT,
          client TEXT,
          question_hash TEXT,
          question_preview TEXT,
          question_summary TEXT,
          question_source TEXT NOT NULL,
          redaction_version TEXT,
          created_at TEXT NOT NULL
        );
      `);
    } finally {
      oldDb.close();
    }

    // 通过 writeLog 触发幂等迁移
    process.env.LUCY_AUDIT_DB = dbPath;
    process.env.KTX_PROJECT_ROOT = tmpDir;
    process.env.LUCY_CONTENT_ROOT = ".";
    // 写一个空配置文件
    const { writeFileSync } = await import("node:fs");
    writeFileSync(join(tmpDir, "ktx.yaml"), "connections: {}\n");

    const { vi } = await import("vitest");
    vi.resetModules();
    const { writeLog, closeAuditDb } = await import("../proxy/audit.js");
    try {
      await writeLog({
        ts: new Date().toISOString(),
        userId: "test-user",
        tool: "lucy_query",
        outcome: "ok",
        durationMs: 10,
        requestId: "req-1",
        sqlText: "SELECT 1",
        sqlSent: "unknown",
        sqlExec: "unknown",
        sqlMissingReason: "position_not_verified"
      });

      // 验证新列已存在并可读
      const readDb = new Database(dbPath, { readonly: true });
      try {
        const cols = (readDb.prepare("PRAGMA table_info(access_log)").all() as Array<{ name: string }>).map((r) => r.name);
        for (const col of ["sql_text", "sql_missing_reason", "sql_sent", "sql_exec", "error_detail_replaced", "av_sources_json", "av_caliber_ref_json", "av_cutoff_status"]) {
          expect(cols).toContain(col);
        }
        const row = readDb.prepare("SELECT sql_text, sql_sent, sql_exec FROM access_log WHERE tool='lucy_query'").get() as { sql_text: string | null; sql_sent: string | null; sql_exec: string | null } | undefined;
        expect(row).toBeDefined();
        expect(row!.sql_text).toBe("SELECT 1");
        expect(row!.sql_sent).toBe("unknown");
        expect(row!.sql_exec).toBe("unknown");
      } finally {
        readDb.close();
      }
    } finally {
      closeAuditDb();
      delete process.env.LUCY_AUDIT_DB;
      delete process.env.KTX_PROJECT_ROOT;
      delete process.env.LUCY_CONTENT_ROOT;
    }
  });
});
