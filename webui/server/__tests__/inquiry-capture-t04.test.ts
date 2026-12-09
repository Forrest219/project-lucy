/**
 * REQ-0218 Plan 步骤 4（T04）— 比较键、请求记录与事务内归并。
 *
 * 覆盖 D8：
 * - 比较键只做 NFC／去首尾空白／连续空白合并后的哈希；
 * - 未声明 `followUp` 时同比较键归并，显式 `followUp` 总是新开；
 * - 每次登记（含归并）写一条 30 分钟有效的请求记录；
 * - 同请求 ID 同签名返回原结果；同请求 ID 不同签名按请求 ID 复用处理；
 * - 隐私开关关闭时无比较键、不按文本归并，签名改用原文码点长度。
 */
import Database from "better-sqlite3";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let projectRoot: string;
let auditDbPath: string;
let previousAuditDb: string | undefined;
let previousProjectRoot: string | undefined;
let previousPreviewSwitch: string | undefined;
let audit: typeof import("../proxy/audit.js");

const NOW = Date.parse("2026-12-09T12:00:00.000Z");
const MINUTE = 60 * 1000;

beforeEach(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-inquiry-t04-"));
  auditDbPath = path.join(projectRoot, "audit.sqlite");
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  previousProjectRoot = process.env.KTX_PROJECT_ROOT;
  previousPreviewSwitch = process.env.LUCY_STORE_QUESTION_PREVIEW;
  process.env.LUCY_AUDIT_DB = auditDbPath;
  process.env.KTX_PROJECT_ROOT = projectRoot;
  delete process.env.LUCY_STORE_QUESTION_PREVIEW;
  vi.resetModules();
  audit = await import("../proxy/audit.js");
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
  if (previousPreviewSwitch === undefined) delete process.env.LUCY_STORE_QUESTION_PREVIEW;
  else process.env.LUCY_STORE_QUESTION_PREVIEW = previousPreviewSwitch;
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

function baseInput(overrides: Partial<Parameters<typeof audit.registerInquiry>[0]>) {
  return {
    userId: "agent-t04",
    tokenHashPrefix: "tok-t04",
    sessionId: "mcp-session-t04",
    capturePath: "param" as const,
    tool: "lucy_query",
    now: NOW,
    ...overrides
  };
}

describe("REQ-0218 D8 — 比较键", () => {
  it("NFC、首尾空白与连续空白合并后得到同一比较键，内容不同则不同", () => {
    expect(audit.inquiryCompareKey("  \u212B 销售额\t\t明细  ")).toBe(
      audit.inquiryCompareKey("A\u030A 销售额 明细")
    );
    expect(audit.inquiryCompareKey("华东区   销售额")).toBe(
      audit.inquiryCompareKey("华东区 销售额")
    );
    expect(audit.inquiryCompareKey("华东区 销售额")).not.toBe(
      audit.inquiryCompareKey("华东区 销售量")
    );
  });
});

describe("REQ-0218 D8 — 归并与请求记录", () => {
  it("未声明 followUp 时同比较键归并，且每次登记都写请求记录", async () => {
    const first = await audit.registerInquiry(baseInput({
      text: "华东区 销售额",
      rpcRequestId: "r1",
      correlationKey: "lucy_rec_t04_a"
    }));
    const second = await audit.registerInquiry(baseInput({
      // 仅空白差异，比较键相同。
      text: "  华东区\t销售额  ",
      rpcRequestId: "r2",
      correlationKey: "lucy_rec_t04_b",
      now: NOW + 1000
    }));

    expect(first).toMatchObject({ merged: false, sessionMissing: false });
    expect(second).toMatchObject({ merged: true, sessionMissing: false });
    expect(second.inquiry.turnId).toBe("lucy_rec_t04_a");
    expect(second.inquiry.compareKey).toBe(first.inquiry.compareKey);
    expect(first.inquiry.compareKey).not.toBeNull();
    // 归并也写请求记录，返回值须与库内活动时间现值一致。
    const mergedActivity = readRow<{ ts: string }>(
      `SELECT MAX(created_at) AS ts FROM inquiry_registration_requests WHERE result_inquiry_id = ?`,
      "lucy_rec_t04_a"
    );
    expect(second.inquiry.lastActivityAt).toBe(mergedActivity?.ts);
    expect(second.inquiry.lastActivityAt).toBe(new Date(NOW + 1000).toISOString());

    const turns = readRows<Record<string, unknown>>(
      `SELECT turn_id, compare_key, relation, prev_inquiry_id FROM conversation_turns ORDER BY created_at`
    );
    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({
      turn_id: "lucy_rec_t04_a",
      relation: "new",
      prev_inquiry_id: null
    });

    const records = readRows<Record<string, unknown>>(
      `SELECT request_id, request_signature, result_inquiry_id FROM inquiry_registration_requests ORDER BY request_id`
    );
    expect(records).toHaveLength(2);
    expect(records.map((record) => record.result_inquiry_id)).toEqual([
      "lucy_rec_t04_a",
      "lucy_rec_t04_a"
    ]);
  });

  it("显式 followUp=true/false 总是新开一条，并按 D9 记录关系", async () => {
    const first = await audit.registerInquiry(baseInput({
      text: "同一句话",
      rpcRequestId: "follow-1",
      correlationKey: "lucy_rec_t04_follow_1"
    }));
    const followUp = await audit.registerInquiry(baseInput({
      text: "同一句话",
      followUp: true,
      rpcRequestId: "follow-2",
      correlationKey: "lucy_rec_t04_follow_2",
      now: NOW + 1000
    }));
    const explicitNew = await audit.registerInquiry(baseInput({
      text: "同一句话",
      followUp: false,
      rpcRequestId: "follow-3",
      correlationKey: "lucy_rec_t04_follow_3",
      now: NOW + 2000
    }));

    expect(followUp).toMatchObject({ merged: false });
    expect(followUp.inquiry.inquiryNo).not.toBe(first.inquiry.inquiryNo);
    expect(explicitNew).toMatchObject({ merged: false });

    const rows = readRows<Record<string, unknown>>(
      `SELECT turn_id, relation, prev_inquiry_id, prev_inquiry_no, follow_up_of
       FROM conversation_turns ORDER BY created_at`
    );
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ relation: "new", prev_inquiry_id: null });
    expect(rows[1]).toMatchObject({
      relation: "follow_up",
      prev_inquiry_id: "lucy_rec_t04_follow_1",
      follow_up_of: "lucy_rec_t04_follow_1"
    });
    expect(rows[2]).toMatchObject({
      relation: "new",
      prev_inquiry_id: "lucy_rec_t04_follow_2",
      follow_up_of: null
    });
  });

  it("同请求 ID 同签名重发返回原结果，不新增问询行", async () => {
    const first = await audit.registerInquiry(baseInput({
      text: "重发问题",
      rpcRequestId: "retry-1",
      correlationKey: "lucy_rec_t04_retry"
    }));
    const retry = await audit.registerInquiry(baseInput({
      text: "重发问题",
      rpcRequestId: "retry-1",
      correlationKey: "lucy_rec_t04_retry_ignored",
      now: NOW + 5 * MINUTE
    }));

    expect(retry).toMatchObject({ replayed: true, merged: false });
    expect(retry.inquiry.turnId).toBe(first.inquiry.turnId);
    expect(readRows(`SELECT turn_id FROM conversation_turns`)).toHaveLength(1);
    expect(readRows(`SELECT request_id FROM inquiry_registration_requests`)).toHaveLength(1);
  });

  it("A 新增、B 归并、C 新增后重发 B 仍返回 A", async () => {
    const a = await audit.registerInquiry(baseInput({
      text: "A",
      rpcRequestId: "a",
      correlationKey: "lucy_rec_t04_a"
    }));
    const b = await audit.registerInquiry(baseInput({
      text: "A",
      rpcRequestId: "b",
      correlationKey: "lucy_rec_t04_b",
      now: NOW + 1000
    }));
    const c = await audit.registerInquiry(baseInput({
      text: "C",
      rpcRequestId: "c",
      correlationKey: "lucy_rec_t04_c",
      now: NOW + 2000
    }));
    const retryB = await audit.registerInquiry(baseInput({
      text: "A",
      rpcRequestId: "b",
      correlationKey: "lucy_rec_t04_b_ignored",
      now: NOW + 3000
    }));

    expect(a.inquiry.turnId).toBe("lucy_rec_t04_a");
    expect(b).toMatchObject({ merged: true, inquiry: { turnId: "lucy_rec_t04_a" } });
    expect(c.inquiry.turnId).toBe("lucy_rec_t04_c");
    expect(retryB).toMatchObject({ replayed: true, inquiry: { turnId: "lucy_rec_t04_a" } });

    const rows = readRows<Record<string, unknown>>(
      `SELECT turn_id FROM conversation_turns ORDER BY created_at`
    );
    expect(rows.map((row) => row.turn_id)).toEqual(["lucy_rec_t04_a", "lucy_rec_t04_c"]);
  });

  it("同请求 ID 用于不同内容按新请求处理，覆盖请求记录", async () => {
    const first = await audit.registerInquiry(baseInput({
      text: "第一段",
      rpcRequestId: "reuse-1",
      correlationKey: "lucy_rec_t04_reuse_1"
    }));
    const reused = await audit.registerInquiry(baseInput({
      text: "第二段",
      rpcRequestId: "reuse-1",
      correlationKey: "lucy_rec_t04_reuse_2",
      now: NOW + 1000
    }));
    const retry = await audit.registerInquiry(baseInput({
      text: "第二段",
      rpcRequestId: "reuse-1",
      correlationKey: "lucy_rec_t04_reuse_2_ignored",
      now: NOW + 2000
    }));

    expect(first.inquiry.turnId).toBe("lucy_rec_t04_reuse_1");
    expect(reused.inquiry.turnId).toBe("lucy_rec_t04_reuse_2");
    expect(retry).toMatchObject({ replayed: true, inquiry: { turnId: "lucy_rec_t04_reuse_2" } });

    const record = readRow<Record<string, unknown>>(
      `SELECT result_inquiry_id FROM inquiry_registration_requests WHERE request_id = ?`,
      "reuse-1"
    );
    expect(record).toEqual({ result_inquiry_id: "lucy_rec_t04_reuse_2" });
  });

  it("5 个并发同会话同文本未声明请求只生成 1 条问询", async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, index) => audit.registerInquiry(baseInput({
        text: "并发同文本",
        rpcRequestId: `concurrent-${index}`,
        correlationKey: `lucy_rec_t04_concurrent_${index}`
      })))
    );
    expect(new Set(results.map((result) => result.inquiry.turnId)).size).toBe(1);
    expect(readRows(`SELECT turn_id FROM conversation_turns`)).toHaveLength(1);
    expect(readRows(`SELECT request_id FROM inquiry_registration_requests`)).toHaveLength(5);
  });

  it("并发不同文本各生成 1 条且前序关系无交叉", async () => {
    const [left, right] = await Promise.all([
      audit.registerInquiry(baseInput({
        text: "并发文本一",
        rpcRequestId: "concurrent-a",
        correlationKey: "lucy_rec_t04_concurrent_a"
      })),
      audit.registerInquiry(baseInput({
        text: "并发文本二",
        rpcRequestId: "concurrent-b",
        correlationKey: "lucy_rec_t04_concurrent_b"
      }))
    ]);
    expect(left.inquiry.turnId).not.toBe(right.inquiry.turnId);
    expect(readRows(`SELECT turn_id FROM conversation_turns`)).toHaveLength(2);

    for (const row of readRows<{ turn_id: string; prev_inquiry_id: string | null }>(
      `SELECT turn_id, prev_inquiry_id FROM conversation_turns`
    )) {
      expect(row.prev_inquiry_id).not.toBe(row.turn_id);
    }
  });
});

describe("REQ-0218 T04b — 宿主重试、begin 签名与无会话事务", () => {
  it("同一请求 ID 同签名并发只写一条请求记录并返回同一问询", async () => {
    const results = await Promise.all(
      Array.from({ length: 3 }, () => audit.registerInquiry(baseInput({
        text: "同一重试",
        rpcRequestId: "same-retry",
        correlationKey: `lucy_rec_t04_same_${Math.random()}`
      })))
    );
    expect(new Set(results.map((result) => result.inquiry.turnId)).size).toBe(1);
    expect(readRows(`SELECT turn_id FROM conversation_turns`)).toHaveLength(1);
    expect(readRows(`SELECT request_id FROM inquiry_registration_requests`)).toHaveLength(1);
  });

  it("仅登记 begin 无原文时纳入 intentSummary，不把复用请求 ID 的不同意图误判为重试", async () => {
    const first = await audit.registerInquiry(baseInput({
      capturePath: "begin",
      tool: "lucy_begin_question",
      intentSummary: "查销售额",
      rpcRequestId: "begin-reuse",
      correlationKey: "lucy_rec_t04_begin_1"
    }));
    const reused = await audit.registerInquiry(baseInput({
      capturePath: "begin",
      tool: "lucy_begin_question",
      intentSummary: "查库存",
      rpcRequestId: "begin-reuse",
      correlationKey: "lucy_rec_t04_begin_2",
      now: NOW + 1000
    }));
    const retry = await audit.registerInquiry(baseInput({
      capturePath: "begin",
      tool: "lucy_begin_question",
      intentSummary: "查库存",
      rpcRequestId: "begin-reuse",
      correlationKey: "lucy_rec_t04_begin_3",
      now: NOW + 2000
    }));

    expect(first).toMatchObject({ replayed: false, merged: false });
    expect(reused).toMatchObject({ replayed: false, merged: false, inquiry: { turnId: "lucy_rec_t04_begin_2" } });
    expect(retry).toMatchObject({ replayed: true, inquiry: { turnId: "lucy_rec_t04_begin_2" } });
    expect(readRows(`SELECT turn_id FROM conversation_turns`)).toHaveLength(2);

    const record = readRow<Record<string, unknown>>(
      `SELECT result_inquiry_id FROM inquiry_registration_requests WHERE request_id = ?`,
      "begin-reuse"
    );
    expect(record).toEqual({ result_inquiry_id: "lucy_rec_t04_begin_2" });
  });

  it("空串 intentSummary 与缺省 intentSummary 是可区分的签名", async () => {
    const first = await audit.registerInquiry(baseInput({
      capturePath: "begin",
      tool: "lucy_begin_question",
      rpcRequestId: "begin-empty-intent",
      correlationKey: "lucy_rec_t04_begin_empty_1"
    }));
    const emptyIntent = await audit.registerInquiry(baseInput({
      capturePath: "begin",
      tool: "lucy_begin_question",
      intentSummary: "",
      rpcRequestId: "begin-empty-intent",
      correlationKey: "lucy_rec_t04_begin_empty_2",
      now: NOW + 1000
    }));
    const retryEmpty = await audit.registerInquiry(baseInput({
      capturePath: "begin",
      tool: "lucy_begin_question",
      intentSummary: "",
      rpcRequestId: "begin-empty-intent",
      correlationKey: "lucy_rec_t04_begin_empty_3",
      now: NOW + 2000
    }));

    expect(first).toMatchObject({ replayed: false, merged: false });
    expect(emptyIntent).toMatchObject({
      replayed: false,
      inquiry: { turnId: "lucy_rec_t04_begin_empty_2" }
    });
    expect(retryEmpty).toMatchObject({
      replayed: true,
      inquiry: { turnId: "lucy_rec_t04_begin_empty_2" }
    });
  });

  it("无会话登记不写请求记录，每次分配独立序号", async () => {
    const first = await audit.registerInquiry(baseInput({
      sessionId: null,
      text: "无会话问题",
      rpcRequestId: "no-session-1",
      correlationKey: "lucy_rec_t04_no_session_1"
    }));
    const second = await audit.registerInquiry(baseInput({
      sessionId: null,
      text: "无会话问题",
      rpcRequestId: "no-session-2",
      correlationKey: "lucy_rec_t04_no_session_2",
      now: NOW + 1000
    }));

    expect(first).toMatchObject({ sessionMissing: true, merged: false });
    expect(second).toMatchObject({ sessionMissing: true, merged: false });
    expect(first.inquiry.inquiryNo).not.toBe(second.inquiry.inquiryNo);
    expect(readRows(`SELECT request_id FROM inquiry_registration_requests`)).toHaveLength(0);
  });

  it("无 requestId 的归并也刷新活动时间", async () => {
    const first = await audit.registerInquiry(baseInput({
      text: "无请求 ID 文本",
      correlationKey: "lucy_rec_t04_no_request_id"
    }));
    const merged = await audit.registerInquiry(baseInput({
      text: "无请求 ID 文本",
      correlationKey: "lucy_rec_t04_no_request_id_ignored",
      now: NOW + 30 * MINUTE
    }));
    const stillMerged = await audit.registerInquiry(baseInput({
      text: "无请求 ID 文本",
      correlationKey: "lucy_rec_t04_no_request_id_ignored_2",
      now: NOW + 60 * MINUTE
    }));
    const expired = await audit.registerInquiry(baseInput({
      text: "无请求 ID 文本",
      correlationKey: "lucy_rec_t04_no_request_id_expired",
      now: NOW + 90 * MINUTE + 1
    }));

    expect(first.inquiry.turnId).toBe("lucy_rec_t04_no_request_id");
    expect(merged).toMatchObject({ merged: true, inquiry: { turnId: "lucy_rec_t04_no_request_id" } });
    expect(merged.inquiry.lastActivityAt).toBe(new Date(NOW + 30 * MINUTE).toISOString());
    expect(stillMerged).toMatchObject({ merged: true, inquiry: { turnId: "lucy_rec_t04_no_request_id" } });
    expect(stillMerged.inquiry.lastActivityAt).toBe(new Date(NOW + 60 * MINUTE).toISOString());
    expect(expired).toMatchObject({
      merged: false,
      inquiry: { turnId: "lucy_rec_t04_no_request_id_expired" }
    });
  });
});

describe("REQ-0218 T04b — 活动时间热路径索引", () => {
  it("按 result_inquiry_id 读最近登记时间的子查询使用专用索引", async () => {
    await audit.registerInquiry(baseInput({
      text: "索引探针",
      rpcRequestId: "index-probe",
      correlationKey: "lucy_rec_t04_index_probe"
    }));

    const plan = readRows<{ detail: string }>(
      `EXPLAIN QUERY PLAN
       SELECT MAX(r.created_at) FROM inquiry_registration_requests r
       WHERE r.result_inquiry_id = ?`,
      "lucy_rec_t04_index_probe"
    );
    const details = plan.map((row) => row.detail).join("\n");
    expect(details).toMatch(/SEARCH .*USING (COVERING )?INDEX idx_irr_result_inquiry/);
    expect(details).not.toMatch(/SCAN inquiry_registration_requests/);
  });
});

describe("REQ-0218 D8 — 30 分钟窗口边界", () => {
  it("恰好 30 分钟活动窗口仍归并，超过 1ms 后同文本新增", async () => {
    await audit.registerInquiry(baseInput({
      sessionId: "session-exact",
      text: "边界文本",
      rpcRequestId: "exact-1",
      correlationKey: "lucy_rec_t04_exact_1"
    }));
    const exact = await audit.registerInquiry(baseInput({
      sessionId: "session-exact",
      text: "边界文本",
      rpcRequestId: "exact-2",
      correlationKey: "lucy_rec_t04_exact_2",
      now: NOW + 30 * MINUTE
    }));
    expect(exact).toMatchObject({ merged: true, inquiry: { turnId: "lucy_rec_t04_exact_1" } });

    await audit.registerInquiry(baseInput({
      sessionId: "session-expired",
      text: "过期文本",
      rpcRequestId: "expired-1",
      correlationKey: "lucy_rec_t04_expired_1"
    }));
    const expired = await audit.registerInquiry(baseInput({
      sessionId: "session-expired",
      text: "过期文本",
      rpcRequestId: "expired-2",
      correlationKey: "lucy_rec_t04_expired_2",
      now: NOW + 30 * MINUTE + 1
    }));
    expect(expired).toMatchObject({ merged: false, inquiry: { turnId: "lucy_rec_t04_expired_2" } });
  });

  it("请求记录恰好 30 分钟仍可重放，超过后按新请求处理", async () => {
    await audit.registerInquiry(baseInput({
      sessionId: "session-record",
      text: "请求记录文本",
      rpcRequestId: "record-1",
      correlationKey: "lucy_rec_t04_record_1"
    }));
    const exactRetry = await audit.registerInquiry(baseInput({
      sessionId: "session-record",
      text: "请求记录文本",
      rpcRequestId: "record-1",
      correlationKey: "lucy_rec_t04_record_exact",
      now: NOW + 30 * MINUTE
    }));
    expect(exactRetry).toMatchObject({ replayed: true, inquiry: { turnId: "lucy_rec_t04_record_1" } });

    const expiredRetry = await audit.registerInquiry(baseInput({
      sessionId: "session-record",
      text: "请求记录文本",
      rpcRequestId: "record-1",
      correlationKey: "lucy_rec_t04_record_expired",
      now: NOW + 30 * MINUTE + 1
    }));
    // 请求记录过期后按新请求处理；原问询也已超出活动窗口，故新开一条。
    expect(expiredRetry).toMatchObject({ replayed: false, merged: false });
    expect(expiredRetry.inquiry.turnId).toBe("lucy_rec_t04_record_expired");
  });
});

describe("REQ-0218 D8/D13 — 隐私开关关闭", () => {
  it("不写比较键、不按文本归并，请求签名按原文码点长度", async () => {
    process.env.LUCY_STORE_QUESTION_PREVIEW = "false";

    const first = await audit.registerInquiry(baseInput({
      text: "abc",
      rpcRequestId: "private-1",
      correlationKey: "lucy_rec_t04_private_1"
    }));
    // 同文本、新请求 ID：关闭态不按文本归并。
    const sameText = await audit.registerInquiry(baseInput({
      text: "abc",
      rpcRequestId: "private-2",
      correlationKey: "lucy_rec_t04_private_2",
      now: NOW + 1000
    }));
    // 同请求 ID、同长度、不同原文：按重试返回原结果（接受此限制）。
    const sameLengthReplay = await audit.registerInquiry(baseInput({
      text: "xyz",
      rpcRequestId: "private-1",
      correlationKey: "lucy_rec_t04_private_replay",
      now: NOW + 2000
    }));
    // 不同请求 ID、不同长度：新开一条。
    const differentLength = await audit.registerInquiry(baseInput({
      text: "abcd",
      rpcRequestId: "private-3",
      correlationKey: "lucy_rec_t04_private_3",
      now: NOW + 3000
    }));

    expect(first.inquiry.compareKey).toBeNull();
    expect(sameText).toMatchObject({ merged: false, inquiry: { turnId: "lucy_rec_t04_private_2" } });
    expect(sameLengthReplay).toMatchObject({ replayed: true, inquiry: { turnId: "lucy_rec_t04_private_1" } });
    expect(differentLength).toMatchObject({ merged: false, inquiry: { turnId: "lucy_rec_t04_private_3" } });

    const turns = readRows<Record<string, unknown>>(
      `SELECT turn_id, compare_key, question_text FROM conversation_turns ORDER BY created_at`
    );
    expect(turns).toHaveLength(3);
    for (const turn of turns) {
      expect(turn.compare_key).toBeNull();
      expect(turn.question_text).toBeNull();
    }
  });

  it("参数路径通过 attributeInquiryCall 同样遵守归并与请求记录", async () => {
    const first = await audit.attributeInquiryCall({
      userId: "agent-t04",
      tokenHashPrefix: "tok-t04",
      sessionId: "mcp-session-t04",
      capture: { text: "归属路径同文本" },
      correlationKey: "lucy_rec_t04_attr_1",
      rpcRequestId: "attr-1",
      tool: "lucy_query",
      now: NOW
    });
    const second = await audit.attributeInquiryCall({
      userId: "agent-t04",
      tokenHashPrefix: "tok-t04",
      sessionId: "mcp-session-t04",
      capture: { text: "归属路径同文本" },
      correlationKey: "lucy_rec_t04_attr_2",
      rpcRequestId: "attr-2",
      tool: "lucy_query",
      now: NOW + 1000
    });

    expect(first).toMatchObject({ kind: "registered", inquiry: { turnId: "lucy_rec_t04_attr_1" } });
    expect(second).toMatchObject({ kind: "registered", inquiry: { turnId: "lucy_rec_t04_attr_1" } });
    expect(readRows(`SELECT turn_id FROM conversation_turns`)).toHaveLength(1);
    expect(readRows(`SELECT request_id FROM inquiry_registration_requests`)).toHaveLength(2);
  });
});
