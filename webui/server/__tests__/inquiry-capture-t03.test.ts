/**
 * REQ-0218 Plan 步骤 3（T03）— 采集分流、归属、追问链与握手回填下界。
 *
 * 覆盖：
 * - D5：`question` / `followUp` 在摘要、指纹与执行参数之前摘除。
 * - D6/D7：留痕会话值只取 `mcp-session-id`，会话键含身份键；两类关联键同一校验；
 *   当前问询 30 分钟活动窗口与 24 小时创建上界；`session_missing`。
 * - D9：`active` begin 与参数路径的新列、前序与关系随同一插入写入。
 * - D7：握手行回填加 24 小时下界，匹配键不变。
 * - T02b P2：只读续查策略探测不写进程预算缓存。
 */
import Database from "better-sqlite3";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { summarizeArgsForAudit } from "../proxy/audit-privacy.js";
import { splitInquiryCaptureArgs } from "../proxy/inquiry-capture.js";
import { canonicalJson, computeRejectionFingerprint } from "../proxy/rejection-guard.js";
import { canonicalizeLucyQueryArgs } from "../proxy/lucy-query-normalization.js";

const ORIGINAL_QUESTION = "华东区 2026 年第三季度销售额，含换行\n与连续空格   和 sk-very-secret-token";
const RAW_WITH_CAPTURE = {
  connectionId: "mysql-aliyun",
  measures: ["mysql-aliyun.superstore_orders.count"],
  question: ORIGINAL_QUESTION,
  followUp: true
};
const RAW_WITHOUT_CAPTURE = {
  connectionId: "mysql-aliyun",
  measures: ["mysql-aliyun.superstore_orders.count"]
};

let projectRoot: string;
let auditDbPath: string;
let previousAuditDb: string | undefined;
let previousProjectRoot: string | undefined;
let previousFingerprintKey: string | undefined;
let audit: typeof import("../proxy/audit.js");

function newAuditModule(): Promise<typeof import("../proxy/audit.js")> {
  return import("../proxy/audit.js");
}

beforeEach(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-inquiry-t03-"));
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  previousProjectRoot = process.env.KTX_PROJECT_ROOT;
  previousFingerprintKey = process.env.LUCY_REJECTION_FINGERPRINT_KEY;
  process.env.LUCY_AUDIT_DB = auditDbPath;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_REJECTION_FINGERPRINT_KEY = "t03-test-fingerprint-key-0123456789abcdef";
  vi.resetModules();
  audit = await newAuditModule();
});

afterEach(async () => {
  try {
    audit.closeAuditDb();
  } catch {
    // ignore teardown failures
  }
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  if (previousProjectRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousProjectRoot;
  if (previousFingerprintKey === undefined) delete process.env.LUCY_REJECTION_FINGERPRINT_KEY;
  else process.env.LUCY_REJECTION_FINGERPRINT_KEY = previousFingerprintKey;
  vi.resetModules();
  await rm(projectRoot, { recursive: true, force: true });
});

function readAuditRow<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T {
  const db = new Database(auditDbPath, { readonly: true });
  try {
    return db.prepare(sql).get(...params) as T;
  } finally {
    db.close();
  }
}

function readAuditRows<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T[] {
  const db = new Database(auditDbPath, { readonly: true });
  try {
    return db.prepare(sql).all(...params) as T[];
  } finally {
    db.close();
  }
}

function executeAudit(sql: string, ...params: unknown[]): void {
  const db = new Database(auditDbPath);
  try {
    db.prepare(sql).run(...params);
  } finally {
    db.close();
  }
}

describe("REQ-0218 D5 — 采集分流与上游参数等价", () => {
  it("question/followUp 从执行参数摘除，规范化上游参数与不带采集字段时一致", () => {
    const withCapture = splitInquiryCaptureArgs(RAW_WITH_CAPTURE);
    const withoutCapture = splitInquiryCaptureArgs(RAW_WITHOUT_CAPTURE);
    expect(withCapture.capture).toEqual({ text: ORIGINAL_QUESTION, followUp: true });
    expect(withCapture.execArgs).toEqual(RAW_WITHOUT_CAPTURE);
    expect(JSON.stringify(withCapture.execArgs)).not.toContain("question");
    expect(JSON.stringify(withCapture.execArgs)).not.toContain("followUp");
    expect(JSON.stringify(withCapture.execArgs)).not.toContain("华东区");

    const withNormalized = canonicalizeLucyQueryArgs(withCapture.execArgs, "lucy_query");
    const withoutNormalized = canonicalizeLucyQueryArgs(withoutCapture.execArgs, "lucy_query");
    expect(withNormalized.ok).toBe(true);
    expect(withoutNormalized.ok).toBe(true);
    if (withNormalized.ok && withoutNormalized.ok) {
      expect(canonicalJson(withNormalized.args)).toBe(canonicalJson(withoutNormalized.args));
    }
  });

  it("args_summary 与拒绝指纹不含采集键或原文特征串", async () => {
    const split = splitInquiryCaptureArgs(RAW_WITH_CAPTURE);
    const summary = summarizeArgsForAudit(
      "lucy_query",
      split.execArgs as Record<string, unknown>
    );
    const serialized = JSON.stringify(summary);
    expect(summary).not.toHaveProperty("question");
    expect(summary).not.toHaveProperty("followUp");
    expect(serialized).not.toContain("华东区");
    expect(serialized).not.toContain("very-secret-token");

    const withFingerprint = await computeRejectionFingerprint(split.execArgs);
    const withoutFingerprint = await computeRejectionFingerprint(RAW_WITHOUT_CAPTURE);
    expect(withFingerprint).toBe(withoutFingerprint);
    expect(withFingerprint).toBeDefined();
    expect(withFingerprint).not.toContain("华东区");
    expect(withFingerprint).not.toContain("very-secret-token");
  });
});

describe("REQ-0218 D9 — 追问关系与 active begin 同一插入", () => {
  it("deriveInquiryRelation 覆盖 new / follow_up / unspecified", () => {
    const prev = { turnId: "lucy_prev", inquiryNo: 7 };
    expect(audit.deriveInquiryRelation(null, undefined).relation).toBe("new");
    expect(audit.deriveInquiryRelation(prev, false)).toMatchObject({
      relation: "new",
      prevInquiryId: "lucy_prev",
      prevInquiryNo: 7,
      followUpOf: null
    });
    expect(audit.deriveInquiryRelation(prev, true)).toMatchObject({
      relation: "follow_up",
      prevInquiryId: "lucy_prev",
      prevInquiryNo: 7,
      followUpOf: "lucy_prev"
    });
    expect(audit.deriveInquiryRelation(prev, undefined)).toMatchObject({
      relation: "unspecified",
      prevInquiryId: "lucy_prev",
      prevInquiryNo: 7,
      followUpOf: null
    });
  });

  it("writeConversationTurn 在同一插入写入 capture_path、前序与关系", async () => {
    await audit.writeConversationTurn({
      turnId: "lucy_t03_a",
      sessionId: "mcp-session-t03",
      userId: "agent-t03",
      tokenHashPrefix: "tok-t03",
      questionSummary: "第一条",
      questionSource: "reported_tool",
      capturePath: "begin",
      questionOriginalLength: 3,
      questionTruncated: false
    });
    await audit.writeConversationTurn({
      turnId: "lucy_t03_b",
      sessionId: "mcp-session-t03",
      userId: "agent-t03",
      tokenHashPrefix: "tok-t03",
      questionSummary: "第二条",
      questionSource: "reported_tool",
      capturePath: "begin",
      followUp: true,
      questionOriginalLength: 3,
      questionTruncated: false
    });
    await audit.writeConversationTurn({
      turnId: "lucy_t03_c",
      sessionId: "mcp-session-t03",
      userId: "agent-t03",
      tokenHashPrefix: "tok-t03",
      questionSummary: "第三条",
      questionSource: "reported_tool",
      capturePath: "param",
      followUp: false,
      questionOriginalLength: 3,
      questionTruncated: false
    });

    const first = readAuditRow<{
      capture_path: string;
      relation: string;
      prev_inquiry_id: string | null;
      prev_inquiry_no: number | null;
      follow_up_of: string | null;
      inquiry_no: number;
    }>(
      `SELECT capture_path, relation, prev_inquiry_id, prev_inquiry_no, follow_up_of, inquiry_no
       FROM conversation_turns WHERE turn_id = ?`,
      "lucy_t03_a"
    );
    const second = readAuditRow<Record<string, unknown>>(
      `SELECT capture_path, relation, prev_inquiry_id, prev_inquiry_no, follow_up_of
       FROM conversation_turns WHERE turn_id = ?`,
      "lucy_t03_b"
    );
    expect(first).toMatchObject({
      capture_path: "begin",
      relation: "new",
      prev_inquiry_id: null,
      prev_inquiry_no: null,
      follow_up_of: null
    });
    expect(second).toMatchObject({
      capture_path: "begin",
      relation: "follow_up",
      prev_inquiry_id: "lucy_t03_a",
      prev_inquiry_no: first.inquiry_no,
      follow_up_of: "lucy_t03_a"
    });
    const third = readAuditRow<Record<string, unknown>>(
      `SELECT relation, prev_inquiry_id, prev_inquiry_no, follow_up_of
       FROM conversation_turns WHERE turn_id = ?`,
      "lucy_t03_c"
    );
    expect(third).toMatchObject({
      relation: "new",
      prev_inquiry_id: "lucy_t03_b",
      prev_inquiry_no: first.inquiry_no + 1,
      follow_up_of: null
    });
  });
});

describe("REQ-0218 D6/D7 — 归属与会话续接", () => {
  async function seedReportedTurn(input: {
    turnId: string;
    sessionId: string;
    userId?: string;
    tokenHashPrefix?: string;
  }): Promise<void> {
    await audit.writeConversationTurn({
      turnId: input.turnId,
      sessionId: input.sessionId,
      userId: input.userId ?? "agent-t03",
      tokenHashPrefix: input.tokenHashPrefix ?? "tok-t03",
      questionSummary: "种子问询",
      questionSource: "reported_tool",
      capturePath: "begin"
    });
  }

  it("本次原话优先于请求头：新登记 param 行并返回 lucy_rec_ 关联键", async () => {
    await seedReportedTurn({ turnId: "lucy_old", sessionId: "mcp-session-t03" });
    const result = await audit.attributeInquiryCall({
      userId: "agent-t03",
      tokenHashPrefix: "tok-t03",
      sessionId: "mcp-session-t03",
      capture: { text: "新原文", followUp: true },
      headerKey: "lucy_old",
      correlationKey: "lucy_rec_t03_param"
    });
    expect(result.kind).toBe("registered");
    if (result.kind !== "registered") throw new Error("expected registered");
    expect(result.inquiry.turnId).toBe("lucy_rec_t03_param");
    const row = readAuditRow<Record<string, unknown>>(
      `SELECT capture_path, relation, prev_inquiry_id, question_original_length, question_truncated
       FROM conversation_turns WHERE turn_id = ?`,
      "lucy_rec_t03_param"
    );
    expect(row).toMatchObject({
      capture_path: "param",
      relation: "follow_up",
      prev_inquiry_id: "lucy_old",
      question_original_length: 3,
      question_truncated: 0
    });
  });

  it("同会话当前问询可续接；新会话不建前序；无会话为空", async () => {
    await seedReportedTurn({ turnId: "lucy_current", sessionId: "mcp-session-t03" });
    const same = await audit.attributeInquiryCall({
      userId: "agent-t03",
      tokenHashPrefix: "tok-t03",
      sessionId: "mcp-session-t03"
    });
    expect(same).toMatchObject({
      kind: "linked",
      mode: "session_bound",
      inquiry: { turnId: "lucy_current" }
    });

    const newSession = await audit.attributeInquiryCall({
      userId: "agent-t03",
      tokenHashPrefix: "tok-t03",
      sessionId: "mcp-session-new"
    });
    expect(newSession.kind).toBe("none");

    const noSession = await audit.attributeInquiryCall({
      userId: "agent-t03",
      tokenHashPrefix: "tok-t03",
      sessionId: null
    });
    expect(noSession.kind).toBe("none");
  });

  it("Proxy 重启后同会话仍按审计库续接（不依赖内存归属表）", async () => {
    await seedReportedTurn({ turnId: "lucy_survives", sessionId: "mcp-session-t03" });
    audit.closeAuditDb();
    vi.resetModules();
    audit = await newAuditModule();
    const linked = await audit.attributeInquiryCall({
      userId: "agent-t03",
      tokenHashPrefix: "tok-t03",
      sessionId: "mcp-session-t03"
    });
    expect(linked).toMatchObject({ kind: "linked", inquiry: { turnId: "lucy_survives" } });
  });

  it("跨身份、跨会话与缺会话值的关联键均不挂到目标行", async () => {
    await seedReportedTurn({ turnId: "lucy_victim", sessionId: "victim-session" });
    // 跨会话（模拟伪造 x-lucy-session-id：留痕仍只认 mcp-session-id）。
    expect(await audit.attributeInquiryCall({
      userId: "agent-t03",
      tokenHashPrefix: "tok-t03",
      sessionId: "attacker-session",
      headerKey: "lucy_victim"
    })).toEqual({ kind: "conflict" });
    // 跨身份。
    expect(await audit.attributeInquiryCall({
      userId: "other-agent",
      tokenHashPrefix: "other-token",
      sessionId: "victim-session",
      headerKey: "lucy_victim"
    })).toEqual({ kind: "conflict" });
    // 缺 mcp-session-id。
    expect(await audit.attributeInquiryCall({
      userId: "agent-t03",
      tokenHashPrefix: "tok-t03",
      sessionId: null,
      headerKey: "lucy_victim"
    })).toEqual({ kind: "session_missing" });
    // 已删除的键。
    expect(await audit.attributeInquiryCall({
      userId: "agent-t03",
      tokenHashPrefix: "tok-t03",
      sessionId: "victim-session",
      headerKey: "lucy_missing"
    })).toEqual({ kind: "conflict" });
  });

  it("无会话原文只登记为单次问询并标 session_missing", async () => {
    const first = await audit.attributeInquiryCall({
      userId: "agent-t03",
      tokenHashPrefix: "tok-t03",
      sessionId: null,
      capture: { text: "同一条无会话问题" },
      correlationKey: "lucy_rec_t03_nosession_1"
    });
    const second = await audit.attributeInquiryCall({
      userId: "agent-t03",
      tokenHashPrefix: "tok-t03",
      sessionId: null,
      capture: { text: "同一条无会话问题" },
      correlationKey: "lucy_rec_t03_nosession_2"
    });
    expect(first).toMatchObject({ kind: "registered", sessionMissing: true });
    expect(second).toMatchObject({ kind: "registered", sessionMissing: true });
    expect(readAuditRows(`SELECT turn_id, session_id FROM conversation_turns ORDER BY turn_id`)).toEqual([
      { turn_id: "lucy_rec_t03_nosession_1", session_id: null },
      { turn_id: "lucy_rec_t03_nosession_2", session_id: null }
    ]);
  });

  it("30 分钟活动窗口与 24 小时创建上界按审计事实判定", async () => {
    const now = Date.parse("2026-12-09T12:00:00.000Z");
    await seedReportedTurn({ turnId: "lucy_idle", sessionId: "idle-session" });
    executeAudit(
      `UPDATE conversation_turns SET created_at = ? WHERE turn_id = ?`,
      new Date(now - 2 * 60 * 60 * 1000).toISOString(),
      "lucy_idle"
    );
    await audit.writeLog({
      ts: new Date(now - 31 * 60 * 1000).toISOString(),
      userId: "agent-t03",
      tokenHashPrefix: "tok-t03",
      lucyTurnId: "lucy_idle",
      tool: "lucy_query",
      outcome: "ok",
      durationMs: 1,
      requestId: "idle-call"
    });
    expect(await audit.findCurrentConversationTurn({
      userId: "agent-t03",
      tokenHashPrefix: "tok-t03",
      sessionId: "idle-session",
      now
    })).toBeNull();

    await seedReportedTurn({ turnId: "lucy_old24", sessionId: "old-session" });
    executeAudit(
      `UPDATE conversation_turns SET created_at = ? WHERE turn_id = ?`,
      new Date(now - 25 * 60 * 60 * 1000).toISOString(),
      "lucy_old24"
    );
    await audit.writeLog({
      ts: new Date(now - 60 * 1000).toISOString(),
      userId: "agent-t03",
      tokenHashPrefix: "tok-t03",
      lucyTurnId: "lucy_old24",
      tool: "lucy_query",
      outcome: "ok",
      durationMs: 1,
      requestId: "old24-call"
    });
    expect(await audit.findCurrentConversationTurn({
      userId: "agent-t03",
      tokenHashPrefix: "tok-t03",
      sessionId: "old-session",
      now
    })).toBeNull();
  });
});

describe("REQ-0218 D7 — 握手行回填 24 小时下界", () => {
  it("只回填 24 小时内的协议握手行，24 小时前的保持未归属", async () => {
    const now = Date.parse("2026-12-09T12:00:00.000Z");
    await audit.writeLog({
      ts: new Date(now - 25 * 60 * 60 * 1000).toISOString(),
      userId: "agent-t03",
      tokenHashPrefix: "tok-t03",
      lucySessionId: "bind-session",
      tool: "initialize",
      outcome: "ok",
      durationMs: 1,
      requestId: "old-initialize"
    });
    await audit.writeLog({
      ts: new Date(now - 60 * 1000).toISOString(),
      userId: "agent-t03",
      tokenHashPrefix: "tok-t03",
      lucySessionId: "bind-session",
      tool: "initialize",
      outcome: "ok",
      durationMs: 1,
      requestId: "recent-initialize"
    });
    const updated = await audit.bindPriorSessionCalls({
      turnId: "lucy_bind_target",
      userId: "agent-t03",
      tokenHashPrefix: "tok-t03",
      sessionId: "bind-session",
      at: new Date(now).toISOString()
    });
    expect(updated).toBe(1);
    const rows = readAuditRows<Record<string, unknown>>(
      `SELECT request_id, lucy_turn_id FROM access_log ORDER BY ts`
    );
    expect(rows).toEqual([
      { request_id: "old-initialize", lucy_turn_id: null },
      { request_id: "recent-initialize", lucy_turn_id: "lucy_bind_target" }
    ]);
  });
});

describe("T02b P2 — 只读续查策略不写预算缓存", () => {
  it("readContinuationPolicy 不污染 turns Map", async () => {
    vi.resetModules();
    const qe = await import("../proxy/question-experience.js");
    qe.questionBudget.resetForTests();
    const identityKey = "agent-t03|tok-t03";
    const sessionId = "readonly-session";
    const scopeKey = qe.budgetScopeKey(identityKey, sessionId);
    qe.installBudgetPersistence({
      load: async () => ({
        row: {
          scopeKey,
          round: 1,
          turnId: null,
          windowId: 1,
          calls: 2,
          busyMs: 5,
          metaCalls: 0,
          inflight: 0,
          attempts: 2,
          peakConcurrency: 1,
          currentConcurrency: 0,
          continuations: 0,
          pendingToken: null,
          presentedToken: null,
          continuationPolicy: "inactive" as const,
          generation: 1,
          pendingReopen: null,
          archivedBusyMsByWindow: {},
          startedAt: 1,
          originStartedAt: 1,
          loaded: true,
          processUnavailable: false,
          commitUnverified: false,
          unverifiedKey: null
        },
        appliedKeys: []
      }),
      save: async () => undefined,
      listScopes: async () => []
    });
    try {
      const policy = await qe.questionBudget.readContinuationPolicy({ identityKey, sessionId });
      expect(policy).toEqual({ readable: true, continuationPolicy: "inactive" });
      expect(qe.questionBudget.snapshotScope(scopeKey)).toBeNull();
    } finally {
      qe.installBudgetPersistence(null);
      qe.questionBudget.resetForTests();
    }
  });
});
