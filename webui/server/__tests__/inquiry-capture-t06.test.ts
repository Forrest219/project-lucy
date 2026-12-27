/**
 * REQ-0218 Plan 步骤 6（T06）— 调用级与问询级接入类别。
 *
 * 覆盖 D15：
 * - 调用级在 access_log 投影写入点统一计算：评测标记＋来源／参数特征为
 *   `probe`，否则按身份 workloadClass 为 `integration` / `interactive`；
 * - 协议、begin、被拒与早退调用走同一函数；
 * - 问询级任一调用为 probe 则升为 probe，否则取身份判定值，且与调用行同一事务；
 * - 客户端自报名称不参与。
 */
import Database from "better-sqlite3";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { classifyAccessClass } from "../proxy/usage-classification";

let projectRoot: string;
let auditDbPath: string;
let previousAuditDb: string | undefined;
let previousProjectRoot: string | undefined;
let audit: typeof import("../proxy/audit.js");

beforeEach(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-inquiry-t06-"));
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  previousProjectRoot = process.env.KTX_PROJECT_ROOT;
  process.env.LUCY_AUDIT_DB = auditDbPath;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  vi.resetModules();
  audit = await import("../proxy/audit.js");
});

afterEach(async () => {
  try {
    await audit.closeAuditDb();
  } catch {
    // ignore teardown failures
  }
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  if (previousProjectRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousProjectRoot;
  vi.resetModules();
  await rm(projectRoot, { recursive: true, force: true });
});

function readRows<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T[] {
  const db = new Database(auditDbPath, { readonly: true });
  try {
    return db.prepare(sql).all(...params) as T[];
  } finally {
    db.close();
  }
}

function readRow<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T | undefined {
  const db = new Database(auditDbPath, { readonly: true });
  try {
    return db.prepare(sql).get(...params) as T | undefined;
  } finally {
    db.close();
  }
}

function logEntry(overrides: Partial<Parameters<typeof audit.writeLog>[0]>) {
  return {
    ts: "2026-12-09T12:00:00.000Z",
    userId: "agent-t06",
    tool: "lucy_query",
    outcome: "ok" as const,
    durationMs: 1,
    requestId: "t06-call",
    ...overrides
  };
}

async function writeTurn(
  turnId: string,
  workloadClass: "interactive" | "integration" = "interactive"
): Promise<void> {
  await audit.writeConversationTurn({
    turnId,
    sessionId: "mcp-session-t06",
    userId: "agent-t06",
    tokenHashPrefix: "tok-t06",
    questionSource: "reported_tool",
    capturePath: "begin",
    workloadClass
  });
}

describe("REQ-0218 D15 — 调用级接入类别函数", () => {
  it("评测标记必须与来源／参数特征同时满足，否则按身份判定", () => {
    expect(classifyAccessClass({ workloadClass: "integration" })).toBe("integration");
    expect(classifyAccessClass({})).toBe("interactive");
    expect(classifyAccessClass({
      workloadClass: "integration",
      evalMark: true,
      args: { connectionId: "probe-lake" }
    })).toBe("probe");
    expect(classifyAccessClass({
      workloadClass: "integration",
      evalMark: true,
      sourceNames: ["rds-test"]
    })).toBe("probe");
    // 仅名称特征、无评测标记 → 仍是身份判定值。
    expect(classifyAccessClass({
      workloadClass: "integration",
      evalMark: false,
      args: { source: "demo-mysql" }
    })).toBe("integration");
    expect(classifyAccessClass({
      workloadClass: "interactive",
      evalMark: true,
      sourceNames: ["demo-mysql"]
    })).toBe("probe");
    // 有评测标记但无来源／参数特征 → 不是 probe。
    expect(classifyAccessClass({
      workloadClass: "interactive",
      evalMark: true,
      args: { limit: 10 }
    })).toBe("interactive");
    // 客户端自报名称不在输入中，不参与分类。
    expect(classifyAccessClass({
      workloadClass: "integration",
      evalMark: true,
      sourceNames: [],
      args: { limit: 10 }
    })).toBe("integration");
  });
});

describe("REQ-0218 D15 — 调用流水投影写入点", () => {
  it("probe 只由规范执行参数特征触发，argsSummary 文本不再参与", async () => {
    await audit.writeLog(logEntry({
      requestId: "t06-canonical-probe",
      workloadClass: "integration",
      evalMark: true,
      argsSummary: { connectionId: "probe-summary-only" },
      accessClassificationArgs: { connectionId: "probe-canonical" }
    }));
    await audit.writeLog(logEntry({
      requestId: "t06-summary-only",
      workloadClass: "integration",
      evalMark: true,
      argsSummary: { connectionId: "probe-summary-only" }
    }));

    expect(readRows<{ request_id: string; call_access_class: string }>(
      `SELECT request_id, call_access_class FROM access_log
       WHERE request_id IN ('t06-canonical-probe', 't06-summary-only') ORDER BY id`
    )).toEqual([
      { request_id: "t06-canonical-probe", call_access_class: "probe" },
      { request_id: "t06-summary-only", call_access_class: "integration" }
    ]);
  });

  it("integration 身份、probe 规则、协议、begin、被拒与早退调用走同一函数", async () => {
    await audit.writeLog(logEntry({
      requestId: "t06-integration",
      workloadClass: "integration",
      argsSummary: { connectionId: "mysql-aliyun" }
    }));
    await audit.writeLog(logEntry({
      requestId: "t06-probe-args",
      workloadClass: "interactive",
      evalMark: true,
      accessClassificationArgs: { source: "probe-orders" }
    }));
    await audit.writeLog(logEntry({
      requestId: "t06-probe-source",
      workloadClass: "integration",
      evalMark: true,
      argsSummary: { limit: 10 },
      accessSourceNames: ["demo-mysql", "demo.superstore_orders"]
    }));
    await audit.writeLog(logEntry({
      requestId: "t06-name-without-mark",
      workloadClass: "integration",
      evalMark: false,
      argsSummary: { table: "rds-test" }
    }));
    await audit.writeLog(logEntry({
      requestId: "t06-protocol",
      tool: "initialize",
      workloadClass: "integration",
      evalMark: true
    }));
    await audit.writeLog(logEntry({
      requestId: "t06-begin",
      tool: "lucy_begin_question",
      workloadClass: "integration",
      evalMark: true
    }));
    await audit.writeLog(logEntry({
      requestId: "t06-denied",
      outcome: "denied",
      workloadClass: "interactive",
      evalMark: true,
      accessClassificationArgs: { connection: "probe-denied" }
    }));
    await audit.writeLog(logEntry({
      requestId: "t06-early-exit",
      outcome: "error",
      workloadClass: "interactive",
      evalMark: true,
      accessClassificationArgs: { database: "demo-mysql" }
    }));
    await audit.writeLog(logEntry({
      requestId: "t06-client-name",
      client: "probe-client",
      workloadClass: "interactive",
      evalMark: false,
      argsSummary: { limit: 10 }
    }));

    const rows = readRows<{ request_id: string; call_access_class: string }>(
      `SELECT request_id, call_access_class FROM access_log
       WHERE request_id LIKE 't06-%' ORDER BY id`
    );
    expect(rows).toEqual([
      { request_id: "t06-integration", call_access_class: "integration" },
      { request_id: "t06-probe-args", call_access_class: "probe" },
      { request_id: "t06-probe-source", call_access_class: "probe" },
      { request_id: "t06-name-without-mark", call_access_class: "integration" },
      { request_id: "t06-protocol", call_access_class: "integration" },
      { request_id: "t06-begin", call_access_class: "integration" },
      { request_id: "t06-denied", call_access_class: "probe" },
      { request_id: "t06-early-exit", call_access_class: "probe" },
      { request_id: "t06-client-name", call_access_class: "interactive" }
    ]);
  });
});

describe("REQ-0218 D15 — 问询级接入类别", () => {
  it("begin → 普通查询 → 探针查询：问询随 probe 升级且不回退", async () => {
    await writeTurn("lucy_t06_forward", "integration");
    await audit.writeLog(logEntry({
      requestId: "t06-forward-begin",
      tool: "lucy_begin_question",
      lucyTurnId: "lucy_t06_forward",
      workloadClass: "integration"
    }));
    await audit.writeLog(logEntry({
      requestId: "t06-forward-normal",
      lucyTurnId: "lucy_t06_forward",
      workloadClass: "integration",
      argsSummary: { connectionId: "mysql-aliyun" }
    }));
    await audit.writeLog(logEntry({
      requestId: "t06-forward-probe",
      lucyTurnId: "lucy_t06_forward",
      workloadClass: "integration",
      evalMark: true,
      accessClassificationArgs: { connectionId: "probe-forward" }
    }));
    await audit.writeLog(logEntry({
      requestId: "t06-forward-after",
      lucyTurnId: "lucy_t06_forward",
      workloadClass: "integration",
      argsSummary: { connectionId: "mysql-aliyun" }
    }));

    expect(readRow<{ inquiry_access_class: string | null }>(
      "SELECT inquiry_access_class FROM conversation_turns WHERE turn_id = ?",
      "lucy_t06_forward"
    )).toEqual({ inquiry_access_class: "probe" });
    expect(readRows<{ request_id: string; call_access_class: string }>(
      `SELECT request_id, call_access_class FROM access_log
       WHERE lucy_turn_id = ? ORDER BY id`,
      "lucy_t06_forward"
    )).toEqual([
      { request_id: "t06-forward-begin", call_access_class: "integration" },
      { request_id: "t06-forward-normal", call_access_class: "integration" },
      { request_id: "t06-forward-probe", call_access_class: "probe" },
      { request_id: "t06-forward-after", call_access_class: "integration" }
    ]);
  });

  it("探针查询 → begin → 普通查询：探针先到时问询级保持 probe", async () => {
    await writeTurn("lucy_t06_reverse");
    await audit.writeLog(logEntry({
      requestId: "t06-reverse-probe",
      lucyTurnId: "lucy_t06_reverse",
      workloadClass: "interactive",
      evalMark: true,
      accessClassificationArgs: { table: "demo-mysql" }
    }));
    await audit.writeLog(logEntry({
      requestId: "t06-reverse-begin",
      tool: "lucy_begin_question",
      lucyTurnId: "lucy_t06_reverse",
      workloadClass: "interactive"
    }));
    await audit.writeLog(logEntry({
      requestId: "t06-reverse-normal",
      lucyTurnId: "lucy_t06_reverse",
      workloadClass: "interactive",
      argsSummary: { connectionId: "mysql-aliyun" }
    }));

    expect(readRow<{ inquiry_access_class: string | null }>(
      "SELECT inquiry_access_class FROM conversation_turns WHERE turn_id = ?",
      "lucy_t06_reverse"
    )).toEqual({ inquiry_access_class: "probe" });
    expect(readRows<{ request_id: string; call_access_class: string }>(
      `SELECT request_id, call_access_class FROM access_log
       WHERE lucy_turn_id = ? ORDER BY id`,
      "lucy_t06_reverse"
    )).toEqual([
      { request_id: "t06-reverse-probe", call_access_class: "probe" },
      { request_id: "t06-reverse-begin", call_access_class: "interactive" },
      { request_id: "t06-reverse-normal", call_access_class: "interactive" }
    ]);
  });

  it("问询级首次非 probe 调用取身份判定值", async () => {
    await writeTurn("lucy_t06_integration", "integration");
    await audit.writeLog(logEntry({
      requestId: "t06-inquiry-integration",
      lucyTurnId: "lucy_t06_integration",
      workloadClass: "integration",
      argsSummary: { connectionId: "mysql-aliyun" }
    }));

    expect(readRow<{ inquiry_access_class: string | null }>(
      "SELECT inquiry_access_class FROM conversation_turns WHERE turn_id = ?",
      "lucy_t06_integration"
    )).toEqual({ inquiry_access_class: "integration" });
  });

  it("问询级更新与调用行同一事务：更新失败时调用行回滚", async () => {
    await writeTurn("lucy_t06_atomic");
    const db = new Database(auditDbPath);
    try {
      db.exec(`
        CREATE TRIGGER fail_t06_inquiry_class
        BEFORE UPDATE OF inquiry_access_class ON conversation_turns
        WHEN NEW.turn_id = 'lucy_t06_atomic'
        BEGIN
          SELECT RAISE(ABORT, 'forced_t06_failure');
        END;
      `);
    } finally {
      db.close();
    }

    await expect(audit.writeLog(logEntry({
      requestId: "t06-atomic",
      lucyTurnId: "lucy_t06_atomic",
      workloadClass: "integration"
    }))).rejects.toMatchObject({ code: "SQLITE_CONSTRAINT_TRIGGER" });

    expect(readRow<{ n: number }>(
      "SELECT COUNT(*) AS n FROM access_log WHERE request_id = ?",
      "t06-atomic"
    )).toEqual({ n: 0 });
    expect(readRow<{ inquiry_access_class: string | null }>(
      "SELECT inquiry_access_class FROM conversation_turns WHERE turn_id = ?",
      "lucy_t06_atomic"
    )).toEqual({ inquiry_access_class: null });
  });
});
