/**
 * REQ-0218 Plan 步骤 5（T05）— 原文存储、专用清洗、隐私开关与选表旅程 D12a。
 *
 * 覆盖 D12／D12a／D13：
 * - 原文原样落库（换行与连续空格保留），只清洗凭据，邮箱／手机号不遮盖；
 * - 8,000 码点截断、原始长度与清洗命中次数；
 * - 隐私开关关闭时不写原文与比较键，只记长度与抑制标记；
 * - 旅程原话与问询行共用同一存储值；关闭态文件无原话，内存供闸门读取；
 * - 同进程两态闸门判定相同，重启后只用意图摘要；
 * - `questionWrittenAt` 不因候选快照／确认更新而顺延。
 */
import Database from "better-sqlite3";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildStoredInquiryQuestion,
  scrubInquiryQuestionCredentials
} from "../proxy/audit-privacy";
import {
  beginBindingSessionPreparation,
  commitBindingSession,
  readBindingSession,
  setCaliberBindingStateDir
} from "../proxy/caliber-binding-session";
import {
  ambiguityScopeKey,
  attestSourceConfirmation,
  checkSourceAmbiguityGate,
  normalizeAmbiguityText,
  persistAmbiguityCandidateSnapshot,
  readSourceAmbiguityJourney,
  resetSourceAmbiguityJourneyMemoryForTests,
  setSourceAmbiguityStateDir,
  upsertJourneyOnBegin,
  type MatchableSource
} from "../proxy/source-ambiguity-gate";

const NOW = Date.parse("2026-12-09T12:00:00.000Z");

describe("REQ-0218 D12 — 原文存储值与专用清洗", () => {
  it("保留换行、连续空格与引号，不改写原文", () => {
    const raw = "第一行\n第二行   连续空格 \"引号\" 😀";
    const stored = buildStoredInquiryQuestion(raw);
    expect(stored.text).toBe(raw);
    expect(stored.originalLength).toBe(Array.from(raw).length);
    expect(stored.truncated).toBe(false);
    expect(stored.scrubHits).toBe(0);
  });

  it("清洗裸 sk／Bearer／键值与嵌套 JSON，邮箱和手机号原样保留", () => {
    const raw = [
      "请查 password=abc123 token=xyz",
      "Bearer sk-live-1234567890",
      "sk-proj-abc123",
      'json {"password":"nested","token":"jwt"}',
      "联系 alice@example.com 或 13800138000"
    ].join(" ");
    const scrubbed = scrubInquiryQuestionCredentials(raw);
    expect(scrubbed.hits).toBe(6);
    expect(scrubbed.text).not.toContain("abc123");
    expect(scrubbed.text).not.toContain("xyz");
    expect(scrubbed.text).not.toContain("sk-live-1234567890");
    expect(scrubbed.text).not.toContain("sk-proj-abc123");
    expect(scrubbed.text).not.toContain("nested");
    expect(scrubbed.text).not.toContain("jwt");
    expect(scrubbed.text).toContain("alice@example.com");
    expect(scrubbed.text).toContain("13800138000");
  });

  it("按 Unicode 码点截断到 8,000，并记录原始长度", () => {
    const raw = "😀".repeat(8001);
    const stored = buildStoredInquiryQuestion(raw);
    expect(stored.text).toBe("😀".repeat(8000));
    expect(stored.originalLength).toBe(8001);
    expect(stored.truncated).toBe(true);
  });
});

describe("REQ-0218 D12/D13 — 问询行原文与隐私开关", () => {
  let projectRoot: string;
  let auditDbPath: string;
  let previousAuditDb: string | undefined;
  let previousProjectRoot: string | undefined;
  let previousPreviewSwitch: string | undefined;
  let audit: typeof import("../proxy/audit.js");

  beforeEach(async () => {
    projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-inquiry-t05-"));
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
      userId: "agent-t05",
      tokenHashPrefix: "tok-t05",
      sessionId: "mcp-session-t05",
      capturePath: "param" as const,
      tool: "lucy_query",
      now: NOW,
      ...overrides
    };
  }

  it("原文落库：凭据清洗、邮箱手机号保留、比较键可用", async () => {
    const raw = "华东区销售额\n  保留连续空格 password=pw123 alice@example.com 13800138000";
    await audit.registerInquiry(baseInput({
      text: raw,
      rpcRequestId: "t05-store",
      correlationKey: "lucy_rec_t05_store"
    }));

    const row = readRow<Record<string, unknown>>(
      `SELECT question_text, question_truncated, question_original_length,
              question_scrub_hits, question_text_suppressed, compare_key
       FROM conversation_turns WHERE turn_id = ?`,
      "lucy_rec_t05_store"
    );
    expect(row).toMatchObject({
      question_text: "华东区销售额\n  保留连续空格 password=[REDACTED] alice@example.com 13800138000",
      question_truncated: 0,
      question_original_length: Array.from(raw).length,
      question_scrub_hits: 1,
      question_text_suppressed: null
    });
    expect(row?.compare_key).toBeTruthy();
  });

  it("隐私开关关闭：不写原文与比较键，只记长度与抑制标记", async () => {
    process.env.LUCY_STORE_QUESTION_PREVIEW = "false";
    const raw = "华东区销售额\n  保留连续空格 token=secret123";
    await audit.registerInquiry(baseInput({
      text: raw,
      rpcRequestId: "t05-private",
      correlationKey: "lucy_rec_t05_private"
    }));

    const row = readRow<Record<string, unknown>>(
      `SELECT question_text, compare_key, question_original_length,
              question_truncated, question_scrub_hits, question_text_suppressed
       FROM conversation_turns WHERE turn_id = ?`,
      "lucy_rec_t05_private"
    );
    expect(row).toMatchObject({
      question_text: null,
      compare_key: null,
      question_original_length: Array.from(raw).length,
      question_truncated: 0,
      question_scrub_hits: null,
      question_text_suppressed: 1
    });
  });

  it("active begin 的同一插入写入原文、截断元数据与比较键", async () => {
    const raw = "现在有多少台资产\n保留空格 token=secret123";
    const stored = buildStoredInquiryQuestion(raw);
    await audit.writeConversationTurn({
      turnId: "lucy_active_t05",
      sessionId: "mcp-session-t05",
      userId: "agent-t05",
      tokenHashPrefix: "tok-t05",
      questionSummary: "资产台数",
      questionSource: "reported_tool",
      capturePath: "begin",
      questionText: stored.text,
      questionScrubHits: stored.scrubHits,
      questionTextSuppressed: null,
      compareKey: audit.inquiryCompareKey(raw),
      questionOriginalLength: stored.originalLength,
      questionTruncated: stored.truncated
    });

    const row = readRow<Record<string, unknown>>(
      `SELECT question_text, question_scrub_hits, question_text_suppressed,
              question_original_length, question_truncated, compare_key
       FROM conversation_turns WHERE turn_id = ?`,
      "lucy_active_t05"
    );
    expect(row).toMatchObject({
      question_text: "现在有多少台资产\n保留空格 token=[REDACTED]",
      question_scrub_hits: 1,
      question_text_suppressed: null,
      question_original_length: Array.from(raw).length,
      question_truncated: 0
    });
    expect(row?.compare_key).toBeTruthy();
  });
});

describe("REQ-0218 D12a — 选表旅程原话与闸门读取", () => {
  let tmpRoot: string;
  let sagDir: string;
  let cbDir: string;
  let previousProjectRoot: string | undefined;
  let previousPreviewSwitch: string | undefined;

  beforeEach(async () => {
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-t05-journey-"));
    sagDir = path.join(tmpRoot, "sag");
    cbDir = path.join(tmpRoot, "cb");
    await mkdir(sagDir, { recursive: true });
    await mkdir(cbDir, { recursive: true });
    await writeFile(path.join(tmpRoot, "ktx.yaml"), "connections: {}\n", "utf8");
    setSourceAmbiguityStateDir(sagDir);
    setCaliberBindingStateDir(cbDir);
    previousProjectRoot = process.env.KTX_PROJECT_ROOT;
    previousPreviewSwitch = process.env.LUCY_STORE_QUESTION_PREVIEW;
    process.env.KTX_PROJECT_ROOT = tmpRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    delete process.env.LUCY_STORE_QUESTION_PREVIEW;
    resetSourceAmbiguityJourneyMemoryForTests();
  });

  afterEach(async () => {
    setSourceAmbiguityStateDir(null);
    setCaliberBindingStateDir(null);
    if (previousProjectRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
    else process.env.KTX_PROJECT_ROOT = previousProjectRoot;
    delete process.env.LUCY_CONTENT_ROOT;
    if (previousPreviewSwitch === undefined) delete process.env.LUCY_STORE_QUESTION_PREVIEW;
    else process.env.LUCY_STORE_QUESTION_PREVIEW = previousPreviewSwitch;
    resetSourceAmbiguityJourneyMemoryForTests();
    await rm(tmpRoot, { recursive: true, force: true });
  });

  async function beginSession(identityKey: string, sessionId: string): Promise<number> {
    const cbScope = `cb:${identityKey}:${sessionId}`;
    await beginBindingSessionPreparation(cbScope, {
      turnId: "t05-turn",
      registryGeneration: 1,
      bindingId: null,
      boundKey: null,
      caliberSnapshot: null
    });
    await commitBindingSession(cbScope, {
      turnId: "t05-turn",
      registryGeneration: 1,
      bindingId: null,
      boundKey: null,
      caliberSnapshot: null
    });
    return (await readBindingSession(cbScope)).record!.generation;
  }

  function source(identity: string, description: string): MatchableSource {
    return {
      identity: {
        connectionId: "c05",
        schema: "s",
        sourceName: identity,
        physicalTable: `s.${identity}`
      },
      sourceName: identity,
      table: `s.${identity}`,
      description,
      descriptionState: "present",
      descriptionHealth: { status: "ok" },
      measureNames: [],
      dimensionNames: []
    };
  }

  function permissions() {
    return {
      roleIds: [],
      tools: ["lucy_query"],
      tables: [],
      connections: ["c05"],
      sources: [
        { connectionId: "c05", schema: "s", sourceName: "a", table: "s.a" },
        { connectionId: "c05", schema: "s", sourceName: "b", table: "s.b" }
      ],
      capabilities: [],
      metaTools: [],
      opsTools: []
    } as never;
  }

  const identityKey = "agent:t05-journey";
  const sessionId = "s05-journey";

  it("开关打开：文件写入同一存储值与 question_written_at，更新不顺延写入时间", async () => {
    const generation = await beginSession(identityKey, sessionId);
    const sagScope = ambiguityScopeKey(identityKey, sessionId);
    const stored = buildStoredInquiryQuestion("第一行\n第二行   空格 token=secret123");
    await upsertJourneyOnBegin({
      scopeKey: sagScope,
      generation,
      intentSummary: "查询数据",
      question: stored.text
    });

    const journey = await readSourceAmbiguityJourney(sagScope);
    expect(journey.question).toBe(stored.text);
    expect(journey.question).toContain("第一行\n第二行   空格");
    expect(journey.question).not.toContain("secret123");
    expect(journey.questionWrittenAt).toBeTruthy();
    const writtenAt = journey.questionWrittenAt;

    await persistAmbiguityCandidateSnapshot({
      scopeKey: sagScope,
      generation,
      candidates: [
        { connectionId: "c05", schema: "s", sourceName: "a", physicalTable: "s.a" }
      ]
    });
    await attestSourceConfirmation({
      scopeKey: sagScope,
      generation,
      selectedIdentity: {
        connectionId: "c05",
        schema: "s",
        sourceName: "a",
        physicalTable: "s.a"
      },
      attestedAt: new Date(Date.now() + 1000).toISOString()
    });
    const updated = await readSourceAmbiguityJourney(sagScope);
    expect(updated.questionWrittenAt).toBe(writtenAt);
    expect(Date.parse(updated.updatedAt)).toBeGreaterThanOrEqual(Date.parse(journey.updatedAt));
  });

  it("开关关闭：旅程文件无原话及其规范化形式，原话只用于同进程闸门", async () => {
    process.env.LUCY_STORE_QUESTION_PREVIEW = "false";
    const generation = await beginSession(identityKey, sessionId);
    const sagScope = ambiguityScopeKey(identityKey, sessionId);
    const rawQuestion = "华东区销售额\n  保留空格 password=pw123";
    const stored = buildStoredInquiryQuestion(rawQuestion);
    await upsertJourneyOnBegin({
      scopeKey: sagScope,
      generation,
      intentSummary: "查询数据",
      question: stored.text
    });

    const journey = await readSourceAmbiguityJourney(sagScope);
    expect(journey.question).toBeNull();
    expect(journey.questionWrittenAt).toBeNull();

    const files = await readdir(path.join(sagDir, "journeys"));
    const raw = await readFile(path.join(sagDir, "journeys", files[0]!), "utf8");
    expect(raw).not.toContain("华东区销售额");
    expect(raw).not.toContain(normalizeAmbiguityText(rawQuestion).replace(/\s+/g, ""));
    expect(raw).not.toContain("pw123");
  });

  it("同进程两态闸门判定相同；重启后关闭态只用意图摘要", async () => {
    const generation = await beginSession(identityKey, sessionId);
    const sagScope = ambiguityScopeKey(identityKey, sessionId);
    await upsertJourneyOnBegin({
      scopeKey: sagScope,
      generation,
      intentSummary: "查询数据",
      question: "华东区销售额"
    });

    const matchableSources = [
      source("a", "华东区销售额"),
      source("b", "华东区销售额明细")
    ];
    const args = {};

    const on = await checkSourceAmbiguityGate({
      identityKey,
      sessionId,
      toolName: "lucy_query",
      args,
      permissions: permissions(),
      matchableSources
    });
    expect(on.kind).toBe("deny");

    process.env.LUCY_STORE_QUESTION_PREVIEW = "false";
    const off = await checkSourceAmbiguityGate({
      identityKey,
      sessionId,
      toolName: "lucy_query",
      args,
      permissions: permissions(),
      matchableSources
    });
    expect(off.kind).toBe(on.kind);
    if (off.kind === "deny" && on.kind === "deny") {
      expect(off.denial.candidates.map((c) => c.displayName)).toEqual(
        on.denial.candidates.map((c) => c.displayName)
      );
    }

    // 模拟进程重启：内存清空，关闭态下文件中的旧原话（本例原本由打开态写入）不再读取。
    resetSourceAmbiguityJourneyMemoryForTests();
    const restarted = await checkSourceAmbiguityGate({
      identityKey,
      sessionId,
      toolName: "lucy_query",
      args,
      permissions: permissions(),
      matchableSources
    });
    expect(restarted.kind).toBe("allow");
  });
});
