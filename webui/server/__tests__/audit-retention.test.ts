/**
 * REQ-0219 Plan 步骤 5 — 以问询为单位的 365 天保留清理。
 *
 * 覆盖 D3/D12/D13 与 §2.4：364／365／366 天混合父子问询、逐表到期时钟、
 * 会话访问保留、断点续跑、序号不复用、旅程 `question_written_at` 独立到期与
 * `trace_events` 淘汰区间／条数维护日志。
 */
import Database from "better-sqlite3";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SPAN_DERIVATION_VERSION } from "../proxy/audit-trace-span";
import { allocateInquiryNo } from "../admin/audit-inquiry-serial";

const journeyReadHook = vi.hoisted(() => ({
  onRead: null as null | ((file: string) => Promise<void>)
}));

vi.mock("node:fs/promises", async () => {
  const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  const actualReadFile = actual.readFile as (...args: any[]) => Promise<any>;
  return {
    ...actual,
    readFile: async (file: any, options?: any) => {
      const data = await actualReadFile(file, options);
      if (journeyReadHook.onRead) await journeyReadHook.onRead(String(file));
      return data;
    }
  };
});

const NOW = new Date("2026-12-09T12:00:00.000Z");
const DAY = 86_400_000;
const isoAgo = (days: number, offsetMs = 0) =>
  new Date(NOW.getTime() - days * DAY - offsetMs).toISOString();

let root: string;
let db: Database.Database;
let previousAuditDb: string | undefined;
let previousRoot: string | undefined;

beforeEach(async () => {
  vi.resetModules();
  root = await mkdtemp(path.join(os.tmpdir(), "lucy-audit-retention-"));
  await mkdir(root, { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), "connections: {}\n", "utf8");
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  previousRoot = process.env.KTX_PROJECT_ROOT;
  process.env.LUCY_AUDIT_DB = path.join(root, "audit.sqlite");
  process.env.KTX_PROJECT_ROOT = root;
  const { getAuditDatabase } = await import("../proxy/audit");
  const { ensureProjectionSchema } = await import("../security/projector");
  const { ensureTraceEvidenceSchema } = await import("../trace/evidence");
  db = await getAuditDatabase();
  ensureProjectionSchema(db);
  ensureTraceEvidenceSchema(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS query_artifact_access_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      actor TEXT NOT NULL,
      artifact_ref TEXT NOT NULL,
      request_id TEXT,
      query_hash TEXT,
      access_log_id INTEGER,
      outcome TEXT NOT NULL,
      error_detail TEXT
    );
  `);
});

afterEach(async () => {
  journeyReadHook.onRead = null;
  const { closeAuditDb } = await import("../proxy/audit");
  closeAuditDb();
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  await rm(root, { recursive: true, force: true });
});

function insertTurn(
  turnId: string,
  createdAt: string,
  options: { summary?: string; followUpOf?: string; userId?: string } = {}
): void {
  db.prepare(`
    INSERT INTO conversation_turns
      (turn_id, session_id, user_id, question_summary, question_source, created_at, follow_up_of)
    VALUES (?, ?, ?, ?, 'reported_tool', ?, ?)
  `).run(
    turnId,
    "session-1",
    options.userId ?? "user-1",
    options.summary ?? "问询",
    createdAt,
    options.followUpOf ?? null
  );
}

function insertCall(input: {
  ts: string;
  requestId: string;
  lucyTurnId?: string | null;
  effectiveTurnId?: string | null;
  originalTurnId?: string | null;
  permissionSnapshotHash?: string | null;
}): number {
  const info = db.prepare(`
    INSERT INTO access_log
      (ts, user_id, tool, outcome, duration_ms, request_id, lucy_turn_id,
       effective_turn_id, original_turn_id, permission_snapshot_hash)
    VALUES (?, 'user-1', 'lucy_query', 'ok', 1, ?, ?, ?, ?, ?)
  `).run(
    input.ts,
    input.requestId,
    input.lucyTurnId ?? null,
    input.effectiveTurnId ?? null,
    input.originalTurnId ?? null,
    input.permissionSnapshotHash ?? null
  );
  return Number(info.lastInsertRowid);
}

function insertCallChildren(accessLogId: number, ts: string, marker: string): void {
  db.prepare(`
    INSERT INTO access_log_sources
      (access_log_id, ts, user_id, tool, physical_table, extraction_method, confidence, created_at)
    VALUES (?, ?, 'user-1', 'lucy_query', ?, 'parser', 'high', ?)
  `).run(accessLogId, ts, `db.${marker}`, ts);
  db.prepare(`
    INSERT INTO access_trace_span
      (span_id, trace_id, access_log_id, seq, stage, started_at_ms, duration_ms, status, derivation_version)
    VALUES (?, ?, ?, 1, 'admission', ?, 1, 'ok', ?)
  `).run(`span-${marker}`, `trace-${marker}`, accessLogId, Date.parse(ts), SPAN_DERIVATION_VERSION);
  db.prepare(`
    INSERT INTO access_log_attribution_mutations
      (access_log_id, kind, ts) VALUES (?, 'handshake_attachment', ?)
  `).run(accessLogId, ts);
  db.prepare(`
    INSERT INTO query_artifact_access_log
      (ts, actor, artifact_ref, access_log_id, outcome) VALUES (?, 'user-1', ?, ?, 'ok')
  `).run(ts, `artifact-${marker}`, accessLogId);
}

function insertSerial(key: string, inquiryNo: number, highWater: number): void {
  db.prepare(`INSERT INTO inquiry_correlation_serial (correlation_key, inquiry_no) VALUES (?, ?)`)
    .run(key, inquiryNo);
  db.prepare(`
    INSERT INTO inquiry_serial_meta (key, value) VALUES ('high_water', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(String(highWater));
  db.prepare(`
    INSERT INTO inquiry_serial_meta (key, value) VALUES ('backfill_complete', '1')
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run();
}

function insertRevision(turnId: string, ts: string, version: string): void {
  db.prepare(`
    INSERT INTO association_revisions
      (original_turn_id, effective_turn_id, effective_association_status, reason,
       attribution_rule_version, actor_kind, ts, classification_version)
    VALUES (?, ?, 'confirmed', 'retention_test', ?, 'system', ?, 'v1')
  `).run(turnId, turnId, version, ts);
}

function insertInferred(input: {
  id: string;
  startedAt: string;
  endedAt: string;
  updatedAt: string;
  summary: string;
}): void {
  db.prepare(`
    INSERT INTO inferred_turns
      (inferred_turn_id, user_id, started_at, ended_at, call_count, business_call_count,
       tool_summary, source_summary, question_summary, confidence, evidence_json, created_at, updated_at)
    VALUES (?, 'user-1', ?, ?, 1, 1, '[]', '[]', ?, 'high', '{}', ?, ?)
  `).run(input.id, input.startedAt, input.endedAt, input.summary, input.startedAt, input.updatedAt);
}

async function retention(overrides: Record<string, unknown> = {}) {
  const { runAuditRetention } = await import("../proxy/audit-retention");
  return runAuditRetention({ database: db, now: NOW, ...overrides });
}

describe("问询整组到期", () => {
  it("364／365／366 天混合父子：按问询最后活动整体删除，悬挂引用保留", async () => {
    insertSerial("retained-365", 1, 7);
    insertSerial("deleted-366", 2, 7);
    insertSerial("parent-old", 3, 7);
    insertSerial("child-recent", 4, 7);
    insertSerial("child-old", 5, 7);

    insertTurn("retained-365", isoAgo(365));
    const retainedCall = insertCall({ ts: isoAgo(365), requestId: "retained-call", lucyTurnId: "retained-365" });
    insertCallChildren(retainedCall, isoAgo(365), "retained");

    insertTurn("deleted-366", isoAgo(366));
    const deletedCall = insertCall({ ts: isoAgo(366), requestId: "deleted-call", lucyTurnId: "deleted-366" });
    insertCallChildren(deletedCall, isoAgo(366), "deleted");
    insertRevision("deleted-366", isoAgo(366), "v-deleted");
    db.prepare(`
      INSERT INTO inquiry_registration_requests
        (session_key, request_id, request_signature, result_inquiry_id, created_at)
      VALUES ('s', 'r', 'sig', 'deleted-366', ?)
    `).run(isoAgo(366));

    insertTurn("parent-old", isoAgo(366));
    insertCall({ ts: isoAgo(366), requestId: "parent-call", lucyTurnId: "parent-old" });
    insertTurn("child-recent", isoAgo(366), { followUpOf: "parent-old" });
    insertCall({ ts: isoAgo(364), requestId: "child-recent-call", lucyTurnId: "child-recent" });
    insertTurn("child-old", isoAgo(366), { followUpOf: "parent-old" });
    insertCall({ ts: isoAgo(366), requestId: "child-old-call", lucyTurnId: "child-old" });

    const result = await retention({ traceMaxRows: 500_000 });

    expect(result.inquiriesDeleted).toBe(3);
    const remaining = db
      .prepare(`SELECT turn_id, follow_up_of FROM conversation_turns ORDER BY turn_id`)
      .all() as Array<{ turn_id: string; follow_up_of: string | null }>;
    expect(remaining).toEqual([
      { turn_id: "child-recent", follow_up_of: "parent-old" },
      { turn_id: "retained-365", follow_up_of: null }
    ]);
    for (const table of [
      "access_log_sources",
      "access_trace_span",
      "access_log_attribution_mutations",
      "query_artifact_access_log"
    ]) {
      const row = db.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE ${table === "access_log_sources" ? "physical_table = 'db.deleted'" : table === "query_artifact_access_log" ? "artifact_ref = 'artifact-deleted'" : table === "access_trace_span" ? "trace_id = 'trace-deleted'" : "access_log_id = " + deletedCall}`).get() as { c: number };
      expect(row.c).toBe(0);
    }
    expect(db.prepare(`SELECT COUNT(*) AS c FROM association_revisions`).get()).toEqual({ c: 0 });
    expect(db.prepare(`SELECT COUNT(*) AS c FROM inquiry_registration_requests`).get()).toEqual({ c: 0 });
    expect(db.prepare(`SELECT COUNT(*) AS c FROM inquiry_correlation_serial`).get()).toEqual({ c: 2 });
    expect(db.prepare(`SELECT value FROM inquiry_serial_meta WHERE key = 'high_water'`).get()).toEqual({ value: "7" });

    expect(allocateInquiryNo(db, "new-inquiry")).toBe(8);
  });

  it("断点续跑：批数用尽后保留游标，下一次继续完成", async () => {
    for (let i = 1; i <= 5; i += 1) {
      const key = `old-${i}`;
      insertSerial(key, i, 5);
      insertTurn(key, isoAgo(366));
      insertCall({ ts: isoAgo(366), requestId: `old-call-${i}`, lucyTurnId: key });
    }
    let hasMore = true;
    let runs = 0;
    while (hasMore && runs < 6) {
      const result = await retention({
        batchSize: 2,
        maxBatches: 1,
        timeBudgetMs: 60_000,
        traceMaxRows: 500_000
      });
      hasMore = result.hasMore;
      runs += 1;
      if (runs === 1) {
        expect(db.prepare(`SELECT COUNT(*) AS c FROM conversation_turns`).get()).toEqual({ c: 3 });
      }
    }
    expect(runs).toBeLessThanOrEqual(4);
    expect(db.prepare(`SELECT COUNT(*) AS c FROM conversation_turns`).get()).toEqual({ c: 0 });
    expect(db.prepare(`SELECT COUNT(*) AS c FROM access_log`).get()).toEqual({ c: 0 });
  });

  it("会话访问随其调用保留或删除", async () => {
    insertInferred({
      id: "session-recent",
      startedAt: isoAgo(400),
      endedAt: isoAgo(400),
      updatedAt: isoAgo(400),
      summary: "会话建立：client-recent"
    });
    insertInferred({
      id: "session-old",
      startedAt: isoAgo(400),
      endedAt: isoAgo(400),
      updatedAt: isoAgo(400),
      summary: "会话建立：client-old"
    });
    const recentCall = insertCall({ ts: isoAgo(10), requestId: "session-recent-call" });
    db.prepare(`INSERT INTO inferred_turn_access_logs (inferred_turn_id, access_log_id) VALUES (?, ?)`)
      .run("session-recent", recentCall);
    const oldCall = insertCall({ ts: isoAgo(400), requestId: "session-old-call" });
    db.prepare(`INSERT INTO inferred_turn_access_logs (inferred_turn_id, access_log_id) VALUES (?, ?)`)
      .run("session-old", oldCall);

    const result = await retention({ traceMaxRows: 500_000 });

    expect(result.inquiriesDeleted).toBe(1);
    expect(db.prepare(`SELECT inferred_turn_id FROM inferred_turns`).all()).toEqual([
      { inferred_turn_id: "session-recent" }
    ]);
    expect(db.prepare(`SELECT request_id FROM access_log ORDER BY id`).all()).toEqual([
      { request_id: "session-recent-call" }
    ]);
  });

  it("存量孤儿：链接行仍在但关联调用已不存在的推断问询被迁移清理", async () => {
    insertInferred({
      id: "orphan-inferred",
      startedAt: isoAgo(10),
      endedAt: isoAgo(10),
      updatedAt: isoAgo(10),
      summary: "未上报问询原文"
    });
    db.prepare(`INSERT INTO inferred_turn_access_logs (inferred_turn_id, access_log_id) VALUES (?, ?)`)
      .run("orphan-inferred", 99_999);
    insertInferred({
      id: "empty-inferred",
      startedAt: isoAgo(10),
      endedAt: isoAgo(10),
      updatedAt: isoAgo(10),
      summary: "未上报问询原文"
    });

    const result = await retention({ traceMaxRows: 500_000 });

    expect(result.inferredOrphansDeleted).toBe(1);
    expect(db.prepare(`SELECT inferred_turn_id FROM inferred_turns ORDER BY inferred_turn_id`).all()).toEqual([
      { inferred_turn_id: "empty-inferred" }
    ]);
    expect(db.prepare(`SELECT COUNT(*) AS c FROM inferred_turn_access_logs`).get()).toEqual({ c: 0 });
  });

  it("共享调用：仍有存活关联问询时保留，所有关联问询到期后才删除", async () => {
    insertTurn("expired-a", isoAgo(366));
    insertTurn("live-b", isoAgo(10));
    const sharedWithLive = insertCall({
      ts: isoAgo(366),
      requestId: "shared-with-live",
      lucyTurnId: "expired-a",
      effectiveTurnId: "live-b"
    });
    insertTurn("expired-c", isoAgo(366));
    insertTurn("expired-d", isoAgo(366));
    insertCall({
      ts: isoAgo(366),
      requestId: "shared-all-expired",
      lucyTurnId: "expired-c",
      effectiveTurnId: "expired-d"
    });

    const result = await retention({ traceMaxRows: 500_000 });

    expect(result.inquiriesDeleted).toBe(3);
    expect(db.prepare(`SELECT request_id FROM access_log ORDER BY id`).all()).toEqual([
      { request_id: "shared-with-live" }
    ]);
    expect(
      db.prepare(`SELECT turn_id FROM conversation_turns ORDER BY turn_id`).all()
    ).toEqual([{ turn_id: "live-b" }]);
    expect(
      db.prepare(`SELECT COUNT(*) AS c FROM access_log WHERE id = ?`).get(sharedWithLive)
    ).toEqual({ c: 1 });
  });

  it("仅通过问询 ID 指向存活推断问询的调用不被当作无问询删除", async () => {
    insertInferred({
      id: "live-inferred",
      startedAt: isoAgo(10),
      endedAt: isoAgo(10),
      updatedAt: isoAgo(10),
      summary: "未上报问询原文"
    });
    insertCall({ ts: isoAgo(366), requestId: "legacy-effective", effectiveTurnId: "live-inferred" });
    insertCall({ ts: isoAgo(366), requestId: "legacy-lucy", lucyTurnId: "live-inferred" });
    insertCall({ ts: isoAgo(366), requestId: "legacy-original", originalTurnId: "live-inferred" });

    const result = await retention({ traceMaxRows: 500_000 });

    expect(result.unlinkedCallsDeleted).toBe(0);
    expect(db.prepare(`SELECT request_id FROM access_log ORDER BY id`).all()).toEqual([
      { request_id: "legacy-effective" },
      { request_id: "legacy-lucy" },
      { request_id: "legacy-original" }
    ]);
    expect(db.prepare(`SELECT inferred_turn_id FROM inferred_turns`).all()).toEqual([
      { inferred_turn_id: "live-inferred" }
    ]);
  });
});

describe("逐表到期时钟", () => {
  it("未关联调用按自身时间；快照、投影、登记、维护日志各自到期", async () => {
    insertCall({ ts: isoAgo(366), requestId: "unlinked-old" });
    insertCall({ ts: isoAgo(10), requestId: "unlinked-recent" });

    db.prepare(`
      INSERT INTO permission_snapshots (hash, created_at, roles_json, resolved_json)
      VALUES ('old-unreferenced', ?, '[]', '[]'), ('old-referenced', ?, '[]', '[]'), ('recent', ?, '[]', '[]')
    `).run(isoAgo(366), isoAgo(366), isoAgo(10));
    insertCall({
      ts: isoAgo(10),
      requestId: "snapshot-user",
      permissionSnapshotHash: "old-referenced"
    });

    db.prepare(`
      INSERT INTO security_operation_projection
        (operation_id, kind, state, first_seq, last_seq, actor, actor_type, admitted_at, updated_at)
      VALUES ('op-old', 'tools/call', 'delivered', 1, 1, 'a', 'agent', ?, ?),
             ('op-recent', 'tools/call', 'delivered', 1, 1, 'a', 'agent', ?, ?)
    `).run(NOW.getTime() - 366 * DAY, NOW.getTime() - 366 * DAY, NOW.getTime() - 10 * DAY, NOW.getTime() - 10 * DAY);

    db.prepare(`
      INSERT INTO inquiry_registration_requests
        (session_key, request_id, request_signature, result_inquiry_id, created_at)
      VALUES ('s', 'old', 'sig', 'turn-x', ?), ('s', 'recent', 'sig', 'turn-y', ?)
    `).run(isoAgo(0, 31 * 60 * 1000), isoAgo(0, 29 * 60 * 1000));

    db.prepare(`
      INSERT INTO audit_maintenance_log
        (ts, event_type, actor, reason, algorithm_version, scanned, matched, updated, before_digest, after_digest)
      VALUES (?, 'old', 'system', 'r', 'v', 0, 0, 0, '', ''),
             (?, 'recent', 'system', 'r', 'v', 0, 0, 0, '', '')
    `).run(isoAgo(366), isoAgo(10));

    const result = await retention({ traceMaxRows: 500_000 });

    expect(result.unlinkedCallsDeleted).toBe(1);
    expect(db.prepare(`SELECT request_id FROM access_log ORDER BY id`).all()).toEqual([
      { request_id: "unlinked-recent" },
      { request_id: "snapshot-user" }
    ]);
    expect(db.prepare(`SELECT hash FROM permission_snapshots ORDER BY hash`).all()).toEqual([
      { hash: "old-referenced" },
      { hash: "recent" }
    ]);
    expect(db.prepare(`SELECT operation_id FROM security_operation_projection`).all()).toEqual([
      { operation_id: "op-recent" }
    ]);
    expect(db.prepare(`SELECT request_id FROM inquiry_registration_requests ORDER BY request_id`).all()).toEqual([
      { request_id: "recent" }
    ]);
    expect(result.maintenanceLogsDeleted).toBe(1);
    expect(result.traceEviction).toBeNull();
  });

  it("trace_events 触顶按最旧先清，受保护 trace 保留，维护日志记区间与条数", async () => {
    const old = isoAgo(40);
    const older = isoAgo(50);
    db.prepare(`
      INSERT INTO trace_events
        (trace_id, span_id, span_type, actor_kind, status, started_at, created_at)
      VALUES ('trace-protected', 's1', 'tool_call', 'agent', 'ok', ?, ?),
             ('trace-evict', 's2', 'tool_call', 'agent', 'ok', ?, ?)
    `).run(older, older, old, old);
    db.prepare(`
      INSERT INTO evidence_events
        (trace_id, evidence_kind, evidence_ref, relation, created_at)
      VALUES ('trace-protected', 'review', 'r1', 'reviewer_override', ?)
    `).run(older);

    const result = await retention({ traceMaxRows: 2, traceMaxBytes: 1_000_000_000 });

    expect(result.traceEviction).not.toBeNull();
    expect(result.traceEviction?.deletedTraceEvents).toBe(1);
    expect(db.prepare(`SELECT trace_id FROM trace_events`).all()).toEqual([
      { trace_id: "trace-protected" }
    ]);
    const log = db
      .prepare(`SELECT reason, matched, updated FROM audit_maintenance_log WHERE event_type = 'trace_evidence_eviction'`)
      .get() as { reason: string; matched: number; updated: number } | undefined;
    expect(log).toBeTruthy();
    expect(log?.reason).toContain(`range=${old}..${old}`);
    expect(log?.matched).toBe(1);
    expect(log?.updated).toBe(0);
  });
});

describe("选表旅程 D12a", () => {
  it("question 按写入时间独立到期；整文件按最后更新时间删除", async () => {
    const stateDir = path.join(root, "source-ambiguity");
    await mkdir(path.join(stateDir, "journeys"), { recursive: true });
    const questionOldFile = path.join(stateDir, "journeys", "journey-question-old.json");
    const fileOld = path.join(stateDir, "journeys", "journey-file-old.json");
    const recent = path.join(stateDir, "journeys", "journey-recent.json");
    await writeFile(questionOldFile, JSON.stringify({
      scopeKey: "a",
      generation: 1,
      question: "旧原话",
      questionWrittenAt: isoAgo(366),
      updatedAt: isoAgo(10)
    }), "utf8");
    await writeFile(fileOld, JSON.stringify({
      scopeKey: "b",
      generation: 1,
      question: "旧原话",
      questionWrittenAt: isoAgo(10),
      updatedAt: isoAgo(366)
    }), "utf8");
    await writeFile(recent, JSON.stringify({
      scopeKey: "c",
      generation: 1,
      question: "新原话",
      questionWrittenAt: isoAgo(10),
      updatedAt: isoAgo(10)
    }), "utf8");

    const result = await retention({ journeyStateDir: stateDir, traceMaxRows: 500_000 });

    expect(result.journeyQuestionsExpired).toBe(1);
    expect(result.journeysDeleted).toBe(1);
    const expired = JSON.parse(await readFile(questionOldFile, "utf8"));
    expect(expired.question).toBeNull();
    expect(expired.questionWrittenAt).toBeNull();
    const kept = JSON.parse(await readFile(recent, "utf8"));
    expect(kept.question).toBe("新原话");
  });

  it("读取后发生并发更新则放弃改写，不覆盖新状态", async () => {
    const stateDir = path.join(root, "source-ambiguity");
    await mkdir(path.join(stateDir, "journeys"), { recursive: true });
    const raceFile = path.join(stateDir, "journeys", "journey-race.json");
    const initial = {
      scopeKey: "race",
      generation: 1,
      question: "旧原话",
      questionWrittenAt: isoAgo(366),
      updatedAt: isoAgo(10),
      marker: "initial"
    };
    await writeFile(raceFile, JSON.stringify(initial), "utf8");
    let injected = false;
    journeyReadHook.onRead = async (file) => {
      if (file !== raceFile || injected) return;
      injected = true;
      journeyReadHook.onRead = null;
      await writeFile(
        raceFile,
        JSON.stringify({ ...initial, question: "并发新原话", marker: "concurrent" }),
        "utf8"
      );
    };

    const result = await retention({ journeyStateDir: stateDir, traceMaxRows: 500_000 });

    expect(result.journeyRewritesSkipped).toBe(1);
    expect(result.journeyQuestionsExpired).toBe(0);
    const kept = JSON.parse(await readFile(raceFile, "utf8"));
    expect(kept.question).toBe("并发新原话");
    expect(kept.marker).toBe("concurrent");
  });
});
