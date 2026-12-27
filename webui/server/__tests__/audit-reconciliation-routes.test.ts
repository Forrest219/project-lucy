/**
 * Lucy v0.25 — P0-4 对账只读 API（E10 / E11）单元测试。
 *
 * 覆盖：
 *   - 三端点注册与路径正确
 *   - **只读**：对账读取不写审计事实源（只写 meta-audit 到 canonical ledger）
 *   - meta-audit 前置：账本不可用 / meta-audit 写入失败 → 拒绝读取，不静默放行
 *   - actor 不可解析 → 401
 *   - 投影未追平时正式模式 409（不静默换用较新数据）
 *   - 游标分页声明是否完整
 *   - 响应携带统一 `reconciliationContext`（同一 S / 快照 / 规则版本）
 */

import Fastify from "fastify";
import Database from "better-sqlite3";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashSessionJti, openSecurityStore, type SecurityStore } from "../security/store";
import type { SecurityEvent, SecurityEventInput, SecurityResult } from "../security/types";
import {
  configureReconciliationPorts,
  resetReconciliationPortsForTests
} from "../admin/reconciliation";
import { createProductionAuditCoveragePort, productionPrimaryStatusPort } from "../admin/reconciliation-ports";
import { SESSION_IDLE_MS, type SessionClaims } from "../auth/session";

let auditDb: Database.Database;

let projectRoot: string;
/** 账本句柄（SecurityResult 形态，与 `openSecurityStore` 一致）。 */
let store: SecurityResult<SecurityStore>;

/** 可被测试改写的账本句柄（默认是真实账本）。 */
let storeResult: SecurityResult<SecurityStore>;

vi.mock("../security/durable-append.js", () => ({
  appendSecurityEvent: async (input: SecurityEventInput) =>
    storeResult.ok ? storeResult.value.appendEvent(input) : storeResult
}));

const trustedActorFromRequestMock = vi.fn(() => ({
  actorId: "admin-1",
  actorType: "ui_admin" as const,
  accountUid: null,
  role: "owner" as const,
  authMode: "required" as const,
  sessionId: null,
  requestId: null,
  actorIp: null
}));

vi.mock("../admin/audit.js", () => ({
  getAuditDb: async () => auditDb
}));

vi.mock("../security/instance.js", () => ({
  getSecurityStore: async () => storeResult,
  getReconciliationSecurityStore: async () => storeResult
}));

vi.mock("../security/request-actor.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    trustedActorFromRequest: trustedActorFromRequestMock
  };
});

const { registerAuditReconciliationRoutes, canonicalConfiguredHash } = await import(
  "../admin/audit-reconciliation-routes.js"
);

function makeApp() {
  const app = Fastify({ logger: false });
  registerAuditReconciliationRoutes(app);
  return app;
}

/** 读取账本中的全部事件（验证 meta-audit 确实落账）。 */
function ledgerEvents(): SecurityEvent[] {
  if (!store.ok) return [];
  const result = store.value.listEventsAfter(0, 500);
  return result.ok ? result.value : [];
}

/** 下一次对账读取会先写一条 meta-audit，水位变成当前最大序号 + 1。 */
function nextReadWatermark(): number {
  if (!store.ok) throw new Error("security store unavailable");
  const max = store.value.maxEventSeq();
  if (!max.ok) throw new Error(max.message);
  return max.value + 1;
}

/** 重建与生产同形的最小审计库结构。 */
function resetAuditSchema(): void {
  auditDb.exec("DROP TABLE IF EXISTS access_log");
  auditDb.exec("DROP TABLE IF EXISTS access_log_sources");
  auditDb.exec("DROP TABLE IF EXISTS access_log_attribution_mutations");
  auditDb.exec("DROP TABLE IF EXISTS access_log_asof_meta");
  auditDb.exec("DROP TABLE IF EXISTS conversation_turns");
  auditDb.exec(`
    CREATE TABLE access_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      user_id TEXT NOT NULL,
      tool TEXT NOT NULL,
      request_id TEXT NOT NULL,
      outcome TEXT NOT NULL,
      decision_reason TEXT,
      error_detail TEXT,
      duration_ms INTEGER,
      response_row_count INTEGER,
      lucy_turn_id TEXT,
      lucy_session_id TEXT,
      token_hash_prefix TEXT,
      attempt_id TEXT,
      parent_attempt_id TEXT,
      association_status TEXT,
      effective_turn_id TEXT,
      original_turn_id TEXT,
      event_type TEXT,
      credential_principal_id TEXT,
      turn_wall_clock_ms INTEGER,
      ledger_seq INTEGER
    );
    CREATE TABLE access_log_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      access_log_id INTEGER NOT NULL,
      ts TEXT NOT NULL,
      connection_id TEXT,
      schema_name TEXT,
      source_name TEXT,
      physical_table TEXT NOT NULL,
      extraction_method TEXT NOT NULL,
      confidence TEXT NOT NULL,
      ledger_seq INTEGER
    );
    -- F-02：精确 as-of S 的证据（归属改写日志 + 基线）。
    CREATE TABLE access_log_attribution_mutations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      access_log_id INTEGER NOT NULL,
      ledger_seq INTEGER,
      kind TEXT NOT NULL
    );
    CREATE TABLE access_log_asof_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO access_log_asof_meta (key, value) VALUES ('attribution_journal_baseline_seq', '0');
    CREATE TABLE conversation_turns (
      turn_id TEXT PRIMARY KEY,
      session_id TEXT,
      question_preview TEXT,
      question_source TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
}

beforeEach(async () => {
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-reconciliation-routes-"));
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  const opened = openSecurityStore(projectRoot, { now: () => Date.now() });
  if (!opened.ok) throw new Error("security store unavailable");
  store = opened;
  // 账本上界 S = 1。
  store.value.appendEvent({
    eventId: "ledger-1",
    operationId: "op-1",
    phase: "prepare",
    actor: "admin",
    actorType: "ui_admin"
  });
  storeResult = { ok: true, value: store.value };
  // A new ledger must start with its own projection, never another fixture’s cursor.
  auditDb = new Database(":memory:");
  resetAuditSchema();
  configureReconciliationPorts({
    primaryStatus: productionPrimaryStatusPort,
    auditCoverage: createProductionAuditCoveragePort()
  });
  trustedActorFromRequestMock.mockImplementation(
    () =>
      ({
        actorId: "admin-1",
        actorType: "ui_admin",
        accountUid: null,
        role: "owner",
        authMode: "required",
        sessionId: null,
        requestId: null,
        actorIp: null
      }) as never
  );
});

afterEach(async () => {
  resetReconciliationPortsForTests();
  auditDb.close();
  if (store.ok) store.value.close();
  await rm(projectRoot, { recursive: true, force: true });
});

describe("canonicalConfiguredHash", () => {
  it("三种配置形态归一到与运行时一致的身份前缀", () => {
    const hex = "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789";
    const expected = "sha256:abcdef012345"; // "sha256:" 7 字符 + 12 位 hex = 19 字符
    expect(canonicalConfiguredHash(`sha256:${hex}`)?.slice(0, 19)).toBe(expected);
    expect(canonicalConfiguredHash(hex)?.slice(0, 19)).toBe(expected);
    expect(canonicalConfiguredHash({ sha256: hex })?.slice(0, 19)).toBe(expected);
  });

  it("无法识别或为空的形态返回 null（不补造身份）", () => {
    expect(canonicalConfiguredHash(null)).toBeNull();
    expect(canonicalConfiguredHash(undefined)).toBeNull();
    expect(canonicalConfiguredHash("")).toBeNull();
    expect(canonicalConfiguredHash("   ")).toBeNull();
    expect(canonicalConfiguredHash({ md5: "x" })).toBeNull();
    expect(canonicalConfiguredHash(123)).toBeNull();
  });
});

describe("registerAuditReconciliationRoutes", () => {
  it("注册三个只读对账端点", async () => {
    const app = makeApp();
    const routes = app
      .printRoutes({ commonPrefix: false })
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.includes("/api/admin/audit/reconciliation"))
      .join("\n");
    expect(routes).toContain("/api/admin/audit/reconciliation/inquiries/:turnId");
    expect(routes).toContain("/api/admin/audit/reconciliation/usage");
    expect(routes).toContain("/api/admin/audit/reconciliation/export");
    await app.close();
  });

  it("meta-audit 写入失败时拒绝读取（不静默放行）", async () => {
    if (!store.ok) throw new Error("security store unavailable");
    const failing = {
      ...store.value,
      appendEvent: () => ({
        ok: false as const,
        code: "SECURITY_STORE_UNAVAILABLE",
        reason: "io_error" as const,
        message: "down"
      })
    } as unknown as SecurityStore;
    storeResult = { ok: true, value: failing };

    const app = makeApp();
    const response = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/usage"
    });
    expect(response.statusCode).toBe(503);
    expect(response.json().ok).toBe(false);
    expect(response.json().error.code).toBe("RECONCILIATION_READ_REFUSED");
    await app.close();
  });

  it("安全账本不可用时拒绝读取", async () => {
    storeResult = {
      ok: false,
      code: "SECURITY_STORE_UNAVAILABLE",
      reason: "io_error",
      message: "down"
    };
    const app = makeApp();
    const response = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/usage"
    });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe("RECONCILIATION_READ_REFUSED");
    await app.close();
  });

  it("actor 不可解析时 401", async () => {
    trustedActorFromRequestMock.mockImplementation(() => {
      throw new Error("actor unresolved");
    });
    const app = makeApp();
    const response = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/usage"
    });
    expect(response.statusCode).toBe(401);
    await app.close();
  });

  it("D-25 进程重启复用同一 request id 时，两次读取都成功且留两条不同 meta-audit", async () => {
    // Fastify 的 request.id 是**每进程计数器**（base-36）：进程重启后会复用上一轮的 id。
    // 固定 genReqId 模拟「重启后计数器回到同一个值」。
    const app = Fastify({ logger: false, genReqId: () => "req-fixed" });
    registerAuditReconciliationRoutes(app);

    const first = await app.inject({ method: "GET", url: "/api/admin/audit/reconciliation/usage" });
    const second = await app.inject({ method: "GET", url: "/api/admin/audit/reconciliation/usage" });

    // 修复前：第二次会因 event_id 撞 UNIQUE 约束 → SECURITY_CONFLICT → 503。
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);

    // 两次读取必须各自留下**不同**的一条 meta-audit（event_id 不得由 request.id 派生）。
    const reads = ledgerEvents().filter((event) => event.eventId.startsWith("reconciliation-read-"));
    expect(reads).toHaveLength(2);
    expect(new Set(reads.map((event) => event.eventId)).size).toBe(2);
    // request.id 仍可追溯（降级为 trace_id）。
    expect(reads.every((event) => event.traceId === "req-fixed")).toBe(true);

    await app.close();
  });

  it("问询详情返回统一 reconciliationContext，并只写 meta-audit", async () => {
    const before = ledgerEvents().length;
    const app = makeApp();
    const response = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/inquiries/turn-1"
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.ok).toBe(true);
    const context = body.data.reconciliationContext;
    expect(context.schemaVersion).toBe("audit-reconciliation-view/v1");
    // S = canonical ledger 已提交上界（meta-audit 先落账，因此含该事件）。
    expect(context.watermarkSeq).toBe(ledgerEvents().length);
    expect(context.derivationVersion).toBe("v2p5-1");
    expect(context.classificationVersion).toBe("v2p5-1");
    expect(body.data.inquiry.context.watermarkSeq).toBe(context.watermarkSeq);

    // 只读：审计事实源未被写入，只多了一条 meta-audit 事件。
    const after = ledgerEvents();
    expect(after.length).toBe(before + 1);
    const metaAudit = after[after.length - 1]!;
    expect(metaAudit.auditEventKind).toBe("audit_management");
    await app.close();
  });

  it("缺少 turnId 时 400", async () => {
    const app = makeApp();
    const response = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/inquiries/%20"
    });
    expect(response.statusCode).toBe(400);
    await app.close();
  });

  it("usage 端点返回 Token 对账与分页完整性声明", async () => {
    const app = makeApp();
    const response = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/usage?limit=10"
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.data.tokenReconciliation).toBeDefined();
    expect(body.data.calls).toMatchObject({ complete: true, totalMatched: 0, returned: 0 });
    expect(body.data.calls.nextCursor).toBeNull();
    await app.close();
  });

  it("D-20 usage 按账本上界 S 选行，不按投影 id 选行", async () => {
    // The row timestamp must sit inside the reconciliation 7-day window, which
    // is derived from the current clock. A hard-coded date silently dropped
    // these rows out of the window once it aged past 7 days.
    const insideWindow = new Date(Date.now() - 60_000).toISOString();
    const insert = auditDb.prepare(
      `INSERT INTO access_log (id, ts, user_id, tool, request_id, outcome, ledger_seq)
       VALUES (?, ?, 'u1', 'lucy_query', ?, 'ok', ?)`
    );
    insert.run(1, insideWindow, "req-post-s", 99);
    insert.run(2, insideWindow, "req-pre-s", 1);

    const app = makeApp();
    const response = await app.inject({ method: "GET", url: "/api/admin/audit/reconciliation/usage" });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.data.calls.totalMatched).toBe(1);
    expect(body.data.calls.items.map((row: { unitId: string }) => row.unitId)).toEqual(["2"]);
    await app.close();
  });

  it("D-26 usage 经生产端口返回六项 S05 检查，缺证据项保持 unknown", async () => {
    auditDb.prepare(
      `INSERT INTO access_log (id, ts, user_id, tool, request_id, outcome, ledger_seq)
       VALUES (1, ?, 'u1', 'lucy_query', 'req-1', 'ok', 2)`
    ).run(new Date(Date.now() - 60_000).toISOString());
    configureReconciliationPorts({
      primaryStatus: productionPrimaryStatusPort,
      auditCoverage: createProductionAuditCoveragePort()
    });
    try {
      const app = makeApp();
      const response = await app.inject({ method: "GET", url: "/api/admin/audit/reconciliation/usage" });
      expect(response.statusCode).toBe(200);
      const coverage = response.json().data.reconciliationContext.auditCoverage;
      expect(coverage.version).toBe("v2p5-1");
      expect(coverage.checks).toHaveLength(6);
      expect(coverage.checks.find((check: { id: string }) => check.id === "projection_catchup"))
        .toMatchObject({ status: "pass", numerator: 1, denominator: 1 });
      expect(coverage.checks.filter((check: { id: string }) => check.id !== "projection_catchup"))
        .toHaveLength(5);
      expect(coverage.checks.filter((check: { id: string }) => check.id !== "projection_catchup")
        .every((check: { status: string }) => check.status === "unknown")).toBe(true);
      await app.close();
    } finally {
      resetReconciliationPortsForTests();
    }
  });

  it("export 端点返回五类 CSV 与 Manifest", async () => {
    const app = makeApp();
    const response = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/export"
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.data.files.map((file: { name: string }) => file.name)).toEqual([
      "inquiry-summary.csv",
      "complete-table-list.csv",
      "calls-attempts.csv",
      "token-reconciliation.csv",
      "difference-sets.csv"
    ]);
    expect(body.data.manifest.context.watermarkSeq).toBe(ledgerEvents().length);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    await app.close();
  });

  it("窗口含无序号行时正式读取 409，24 小时窗口与单问询证明分开", async () => {
    const recent = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
    const insert = auditDb.prepare(
      `INSERT INTO access_log (id, ts, user_id, tool, request_id, outcome, lucy_turn_id, ledger_seq)
       VALUES (?, ?, 'u1', 'lucy_query', ?, 'ok', ?, ?)`
    );
    insert.run(11, threeDaysAgo, "req-unpositioned", null, null);
    insert.run(12, recent, "req-positioned", "turn-window", 1);

    const app = makeApp();

    const defaultUsage = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/usage"
    });
    expect(defaultUsage.statusCode).toBe(409);
    expect(defaultUsage.json().error.code).toBe("RECONCILIATION_AS_OF_S_UNPROVABLE");

    const weekUsage = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/usage?hours=168"
    });
    expect(weekUsage.statusCode).toBe(409);
    expect(weekUsage.json().error.code).toBe("RECONCILIATION_AS_OF_S_UNPROVABLE");

    const diagnostic = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/usage?hours=168&mode=diagnostic"
    });
    expect(diagnostic.statusCode).toBe(200);
    const proof = diagnostic.json().data.asOfProof;
    expect(proof.ok).toBe(false);
    expect(proof.missingSets.baseFacts).toContain("unpositioned_row:11");
    expect(proof.missingSets.aggregates).toContain("derived_from_base_facts");
    expect(proof.missingSets.revisions).toEqual([]);
    expect(proof.missingSets.relations).toEqual([]);
    expect(proof.missingTotal).toBe(proof.missingSets.baseFacts.length + 1);

    const dayUsage = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/usage?hours=24"
    });
    expect(dayUsage.statusCode).toBe(200);
    const dayBody = dayUsage.json();
    expect(dayBody.data.asOfProof.ok).toBe(true);
    expect(dayBody.data.asOfProof.missingTotal).toBe(0);
    expect(dayBody.data.calls.items.map((row: { unitId: string }) => row.unitId)).toEqual(["12"]);
    const daySpan =
      Date.parse(dayBody.data.reconciliationContext.timeRange.to) -
      Date.parse(dayBody.data.reconciliationContext.timeRange.from);
    expect(daySpan).toBeGreaterThan(23 * 60 * 60 * 1000);
    expect(daySpan).toBeLessThan(25 * 60 * 60 * 1000);

    const monthUsage = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/usage?hours=720"
    });
    expect(monthUsage.statusCode).toBe(409);
    expect(monthUsage.json().error.code).toBe("RECONCILIATION_AS_OF_S_UNPROVABLE");

    const invalidHours = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/usage?hours=15"
    });
    expect(invalidHours.statusCode).toBe(400);
    expect(invalidHours.json().error.code).toBe("RECONCILIATION_WINDOW_HOURS_INVALID");

    const since = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    const bounded = await app.inject({
      method: "GET",
      url: `/api/admin/audit/reconciliation/usage?hours=720&since=${encodeURIComponent(since)}`
    });
    expect(bounded.statusCode).toBe(200);
    expect(bounded.json().data.asOfProof.ok).toBe(true);
    expect(bounded.json().data.calls.items.map((row: { unitId: string }) => row.unitId)).toEqual(["12"]);
    expect(bounded.json().data.reconciliationContext.timeRange.from).toBe(since);

    const inquiry = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/inquiries/turn-window"
    });
    expect(inquiry.statusCode).toBe(200);
    expect(inquiry.json().data.asOfProof.ok).toBe(true);
    expect(inquiry.json().data.asOfProof.missingTotal).toBe(0);

    const usageStillBlocked = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/usage?hours=168"
    });
    expect(usageStillBlocked.statusCode).toBe(409);

    const dayExport = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/export?hours=24"
    });
    expect(dayExport.statusCode).toBe(200);
    expect(dayExport.json().data.asOfProof.ok).toBe(true);

    const weekExport = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/export"
    });
    expect(weekExport.statusCode).toBe(409);
    expect(weekExport.json().error.code).toBe("RECONCILIATION_AS_OF_S_UNPROVABLE");

    await app.close();
  });

  it("同水位归属改写有前像时，用量与导出使用前像问询编号", async () => {
    const recent = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    auditDb.exec(`
      ALTER TABLE access_log_attribution_mutations ADD COLUMN before_turn_id TEXT;
      ALTER TABLE access_log_attribution_mutations ADD COLUMN before_association_status TEXT;
    `);
    auditDb
      .prepare(
        `INSERT INTO access_log (
           id, ts, user_id, tool, request_id, outcome,
           lucy_turn_id, effective_turn_id, original_turn_id, ledger_seq
         ) VALUES (21, ?, 'u1', 'lucy_query', 'req-replay', 'ok', 'turn-after', 'turn-after', 'turn-before', 0)`
      )
      .run(recent);
    const pinMutation = auditDb.prepare(
      `INSERT INTO access_log_attribution_mutations (
         id, access_log_id, ledger_seq, kind, before_turn_id, before_association_status
       ) VALUES (7, 21, ?, 'attribution_rewrite', 'turn-before', 'confirmed')`
    );
    const retargetMutation = auditDb.prepare(
      `UPDATE access_log_attribution_mutations SET ledger_seq = ? WHERE id = 7`
    );

    const app = makeApp();
    pinMutation.run(nextReadWatermark());
    const usage = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/usage"
    });
    expect(usage.statusCode).toBe(200);
    const usageBody = usage.json();
    expect(usageBody.data.asOfProof.ok).toBe(true);
    expect(usageBody.data.asOfProof.missingTotal).toBe(0);
    expect(usageBody.data.calls.items).toEqual([
      expect.objectContaining({ unitId: "21", turnId: "turn-before" })
    ]);

    retargetMutation.run(nextReadWatermark());
    const inquiry = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/inquiries/turn-before"
    });
    expect(inquiry.statusCode).toBe(200);
    const inquiryBody = inquiry.json();
    expect(inquiryBody.data.asOfProof.ok).toBe(true);
    expect(inquiryBody.data.inquiry.inquiry.turnId).toBe("turn-before");
    expect(inquiryBody.data.inquiry.calls.items.map((row: { unitId: string }) => row.unitId)).toEqual(["21"]);

    retargetMutation.run(nextReadWatermark());
    const exported = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/export"
    });
    expect(exported.statusCode).toBe(200);
    expect(exported.json().data.asOfProof.ok).toBe(true);
    const summary = exported.json().data.files.find(
      (file: { name: string }) => file.name === "inquiry-summary.csv"
    ) as { csv: string };
    const calls = exported.json().data.files.find(
      (file: { name: string }) => file.name === "calls-attempts.csv"
    ) as { csv: string };
    expect(summary.csv).toContain("turn-before");
    expect(summary.csv).not.toContain("turn-after");
    expect(calls.csv).toContain("turn-before");
    expect(calls.csv).toContain("21");
    expect(calls.csv).not.toContain("turn-after");
    await app.close();
  });

  it("REQ-0289 turnId 筛选在归属改写回放后匹配（usage 与 closure_v1 正反例）", async () => {
    const recent = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    auditDb.exec(`
      ALTER TABLE access_log ADD COLUMN primary_status TEXT;
      ALTER TABLE access_log_attribution_mutations ADD COLUMN before_turn_id TEXT;
      ALTER TABLE access_log_attribution_mutations ADD COLUMN before_association_status TEXT;
    `);
    auditDb
      .prepare(
        `INSERT INTO access_log (
           id, ts, user_id, tool, request_id, outcome, primary_status,
           lucy_turn_id, effective_turn_id, original_turn_id, ledger_seq
         ) VALUES (23, ?, 'u1', 'lucy_query', 'req-turn-replay', 'ok', 'succeeded',
                   'turn-after', 'turn-after', 'turn-before', 0)`
      )
      .run(recent);
    auditDb
      .prepare(
        `INSERT INTO access_log (
           id, ts, user_id, tool, request_id, outcome, primary_status, lucy_turn_id, ledger_seq
         ) VALUES (24, ?, 'u1', 'lucy_query', 'req-turn-historical', 'ok', 'failed', 'turn-keep', 0)`
      )
      .run(recent);
    const insertMutation = auditDb.prepare(
      `INSERT INTO access_log_attribution_mutations (
         id, access_log_id, ledger_seq, kind, before_turn_id, before_association_status
       ) VALUES (?, ?, ?, 'attribution_rewrite', ?, 'confirmed')`
    );
    const retargetReplay = auditDb.prepare(
      `UPDATE access_log_attribution_mutations SET ledger_seq = ? WHERE id = 9`
    );
    const app = makeApp();

    // 改写发生在上界 S：回放后 23 归属 turn-before；24 的历史改写 (< S) 不回放，保持 turn-keep。
    insertMutation.run(9, 23, nextReadWatermark(), "turn-before");
    insertMutation.run(10, 24, nextReadWatermark() - 1, "turn-old");

    retargetReplay.run(nextReadWatermark());
    const usageBefore = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/usage?turnId=turn-before"
    });
    expect(usageBefore.statusCode).toBe(200);
    expect(usageBefore.json().data.calls).toMatchObject({ totalMatched: 1, returned: 1 });
    expect(usageBefore.json().data.calls.items).toEqual([
      expect.objectContaining({ unitId: "23", turnId: "turn-before" })
    ]);

    retargetReplay.run(nextReadWatermark());
    const usageAfter = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/usage?turnId=turn-after"
    });
    expect(usageAfter.statusCode).toBe(200);
    expect(usageAfter.json().data.calls).toMatchObject({ totalMatched: 0, returned: 0 });

    retargetReplay.run(nextReadWatermark());
    const usageKeep = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/usage?turnId=turn-keep"
    });
    expect(usageKeep.statusCode).toBe(200);
    expect(usageKeep.json().data.calls.items).toEqual([
      expect.objectContaining({ unitId: "24", turnId: "turn-keep" })
    ]);

    retargetReplay.run(nextReadWatermark());
    const usageOld = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/usage?turnId=turn-old"
    });
    expect(usageOld.statusCode).toBe(200);
    expect(usageOld.json().data.calls.totalMatched).toBe(0);

    retargetReplay.run(nextReadWatermark());
    const closureBefore = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/export?pack=closure_v1&turnId=turn-before"
    });
    expect(closureBefore.statusCode).toBe(200);
    const closureBeforeData = closureBefore.json().data;
    expect(closureBeforeData.page).toMatchObject({ totalMatched: 1, returned: 1, complete: true });
    const bpDetail = closureBeforeData.closure.dimensions.business_party.detail as Array<{ unitId: string; turnId: string }>;
    expect(bpDetail).toEqual([expect.objectContaining({ unitId: "23", turnId: "turn-before" })]);

    retargetReplay.run(nextReadWatermark());
    const closureAfter = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/export?pack=closure_v1&turnId=turn-after"
    });
    expect(closureAfter.statusCode).toBe(200);
    const closureAfterData = closureAfter.json().data;
    expect(closureAfterData.page).toMatchObject({ totalMatched: 0, returned: 0 });
    expect(closureAfterData.closure.dimensions.business_party.detail).toEqual([]);
    await app.close();
  });

  it("同水位归属改写缺前像列时，用量正式读取失败关闭", async () => {
    const recent = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    auditDb
      .prepare(
        `INSERT INTO access_log (
           id, ts, user_id, tool, request_id, outcome, lucy_turn_id, ledger_seq
         ) VALUES (22, ?, 'u1', 'lucy_query', 'req-unreplayable', 'ok', 'turn-after', 0)`
      )
      .run(recent);
    const pinMutation = auditDb.prepare(
      `INSERT INTO access_log_attribution_mutations (id, access_log_id, ledger_seq, kind)
       VALUES (8, 22, ?, 'attribution_rewrite')`
    );
    const retargetMutation = auditDb.prepare(
      `UPDATE access_log_attribution_mutations SET ledger_seq = ? WHERE id = 8`
    );

    const app = makeApp();
    pinMutation.run(nextReadWatermark());
    const usage = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/usage"
    });
    expect(usage.statusCode).toBe(409);
    expect(usage.json().error.code).toBe("RECONCILIATION_AS_OF_S_UNPROVABLE");

    retargetMutation.run(nextReadWatermark());
    const diagnostic = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/usage?mode=diagnostic"
    });
    expect(diagnostic.statusCode).toBe(200);
    const proof = diagnostic.json().data.asOfProof;
    expect(proof.ok).toBe(false);
    expect(proof.missingSets.revisions.some((id: string) => id.startsWith("attribution_mutation_after_bound:"))).toBe(true);
    expect(diagnostic.json().data.diagnosticIncomplete).toMatchObject({
      status: "diagnostic_incomplete",
      reason: "as_of_s_unprovable"
    });
    await app.close();
  });

  it("REQ-0289 usage 响应区分分页未翻完与证明失败（completenessExplanation）", async () => {
    const now = Date.now();
    auditDb.exec("ALTER TABLE access_log ADD COLUMN primary_status TEXT");
    const insert = auditDb.prepare(
      `INSERT INTO access_log (id, ts, user_id, tool, request_id, outcome, primary_status, ledger_seq)
       VALUES (?, ?, 'u1', 'lucy_query', ?, 'ok', ?, 0)`
    );
    insert.run(41, new Date(now - 120_000).toISOString(), "req-a", "succeeded");
    insert.run(42, new Date(now - 60_000).toISOString(), "req-b", "failed");
    configureReconciliationPorts({
        primaryStatus: productionPrimaryStatusPort,
        auditCoverage: createProductionAuditCoveragePort()
      });
    try {
      const app = makeApp();
      const first = await app.inject({
        method: "GET",
        url: "/api/admin/audit/reconciliation/usage?limit=1"
      });
      expect(first.statusCode).toBe(200);
      const firstBody = first.json().data;
      expect(firstBody.calls).toMatchObject({ complete: false, returned: 1, totalMatched: 2 });
      expect(firstBody.completenessExplanation).toMatchObject({
        schemaVersion: "audit-reconciliation-completeness/v1",
        status: "partial_page",
        covers: { returned: 1, totalMatched: 2 },
        missing: [expect.objectContaining({ code: "pagination_more", count: 1, nextAction: "fetch_next_page" })],
        next: { action: "fetch_next_page", cursor: firstBody.calls.nextCursor }
      });

      const second = await app.inject({
        method: "GET",
        url: `/api/admin/audit/reconciliation/usage?limit=1&cursor=${encodeURIComponent(firstBody.calls.nextCursor)}`
      });
      expect(second.statusCode).toBe(200);
      expect(second.json().data.completenessExplanation).toMatchObject({
        status: "complete",
        missing: [],
        next: { action: "none" }
      });
      await app.close();
    } finally {
      resetReconciliationPortsForTests();
    }
  });

  it("REQ-0289 正式 409 error.detail 带 completenessExplanation，诊断模式显式 diagnostic_incomplete", async () => {
    const recent = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    auditDb
      .prepare(
        `INSERT INTO access_log (id, ts, user_id, tool, request_id, outcome, ledger_seq)
         VALUES (51, ?, 'u1', 'lucy_query', 'req-unpositioned', 'ok', NULL)`
      )
      .run(recent);
    const app = makeApp();
    const blocked = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/usage"
    });
    expect(blocked.statusCode).toBe(409);
    const error = blocked.json().error;
    expect(error.code).toBe("RECONCILIATION_AS_OF_S_UNPROVABLE");
    expect(error.detail.completenessExplanation).toMatchObject({
      status: "fail_closed",
      next: { action: "use_diagnostic" }
    });
    expect(error.detail.completenessExplanation.missing.map((item: { code: string }) => item.code))
      .toEqual(expect.arrayContaining(["as_of_proof_missing_base_facts", "as_of_proof_missing_aggregates"]));

    const diagnostic = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/usage?mode=diagnostic"
    });
    expect(diagnostic.statusCode).toBe(200);
    expect(diagnostic.json().data.diagnosticIncomplete).not.toBeNull();
    expect(diagnostic.json().data.completenessExplanation).toMatchObject({
      status: "diagnostic_incomplete"
    });
    expect(diagnostic.json().data.completenessExplanation.missing.map((item: { code: string }) => item.code))
      .toContain("as_of_proof_missing_base_facts");
    await app.close();
  });

  it("REQ-0289 export?pack=closure_v1 输出四维汇总/明细/分页与 manifest", async () => {
    const now = Date.now();
    auditDb.exec(`
      ALTER TABLE access_log ADD COLUMN client TEXT;
      ALTER TABLE access_log ADD COLUMN actor_id TEXT;
      ALTER TABLE access_log ADD COLUMN actor_kind TEXT;
      ALTER TABLE access_log ADD COLUMN tables TEXT;
      ALTER TABLE access_log ADD COLUMN primary_status TEXT;
    `);
    const insertCall = auditDb.prepare(
      `INSERT INTO access_log (
         id, ts, user_id, tool, request_id, outcome, lucy_turn_id, attempt_id,
         client, actor_id, actor_kind, tables, primary_status, ledger_seq
       ) VALUES (?, ?, ?, ?, ?, 'ok', ?, ?, ?, ?, ?, ?, ?, 0)`
    );
    insertCall.run(
      61,
      new Date(now - 120_000).toISOString(),
      "alice",
      "lucy_query",
      "req-61",
      "turn-61",
      "att-61",
      "Cursor",
      "agent-1",
      "automation",
      JSON.stringify(["orders", "customers"]),
      "succeeded"
    );
    insertCall.run(
      62,
      new Date(now - 90_000).toISOString(),
      "",
      "lucy_read_source",
      "req-62",
      "turn-62",
      "att-62",
      null,
      null,
      null,
      null,
      "failed"
    );
    insertCall.run(
      63,
      new Date(now - 60_000).toISOString(),
      "=evil",
      "lucy_query",
      "req-63",
      "turn-63",
      "att-63",
      "Claude",
      null,
      null,
      JSON.stringify(["orders"]),
      "succeeded"
    );
    const insertSource = auditDb.prepare(
      `INSERT INTO access_log_sources (
         access_log_id, ts, connection_id, schema_name, source_name, physical_table, extraction_method, confidence, ledger_seq
       ) VALUES (?, ?, ?, ?, ?, ?, 'explicit', 'high', 0)`
    );
    insertSource.run(61, new Date(now - 120_000).toISOString(), "db", "sales", "orders", "sales.orders");
    insertSource.run(63, new Date(now - 60_000).toISOString(), "db", "sales", "customers", "sales.customers");

    configureReconciliationPorts({
        primaryStatus: productionPrimaryStatusPort,
        auditCoverage: createProductionAuditCoveragePort()
      });
    try {
      const app = makeApp();
      const invalid = await app.inject({
        method: "GET",
        url: "/api/admin/audit/reconciliation/export?pack=other"
      });
      expect(invalid.statusCode).toBe(400);
      expect(invalid.json().error.code).toBe("RECONCILIATION_PACK_UNSUPPORTED");

      const first = await app.inject({
        method: "GET",
        url: "/api/admin/audit/reconciliation/export?pack=closure_v1&limit=2"
      });
      expect(first.statusCode).toBe(200);
      expect(first.headers["cache-control"]).toBe("private, no-store");
      const data = first.json().data;
      expect(data.files.map((file: { name: string }) => file.name)).toEqual([
        "closure-summary.csv",
        "closure-business-party.csv",
        "closure-assistant.csv",
        "closure-table.csv",
        "closure-asset.csv"
      ]);
      expect(data.manifest).toMatchObject({
        schemaVersion: "audit-reconciliation-csv-manifest/v1",
        pack: "closure_v1",
        page: { limit: 2, returned: 2, totalMatched: 3, complete: false },
        completenessExplanation: { status: "partial_page" }
      });
      expect(Object.keys(data.manifest.dimensionMappings)).toEqual([
        "business_party",
        "assistant",
        "table",
        "asset"
      ]);
      expect(data.manifest.files.every((file: { sha256: string }) => /^[0-9a-f]{64}$/.test(file.sha256))).toBe(true);
      expect(data.completenessExplanation).toMatchObject({
        status: "partial_page",
        missing: [expect.objectContaining({ code: "pagination_more", count: 1 })],
        next: { action: "fetch_next_page" }
      });
      expect(data.page.nextCursor).toBeTruthy();

      const dims = data.closure.dimensions;
      const bpSummary = dims.business_party.summary as Array<Record<string, unknown>>;
      expect(bpSummary).toEqual([
        expect.objectContaining({ groupKey: "=evil", callCount: 1, buckets: expect.objectContaining({ succeeded: 1 }) }),
        expect.objectContaining({ groupKey: "alice", callCount: 1, buckets: expect.objectContaining({ succeeded: 1 }) }),
        expect.objectContaining({ groupKey: "unknown", nullReason: "not_collected", callCount: 1, unknownCount: 1, buckets: expect.objectContaining({ failed: 1 }) })
      ]);
      for (const summary of bpSummary) {
        const buckets = summary.buckets as Record<string, number>;
        expect(Object.values(buckets).reduce((sum, count) => sum + count, 0)).toBe(summary.callCount);
      }
      const assistantSummary = dims.assistant.summary as Array<Record<string, unknown>>;
      expect(assistantSummary.map((row) => row.groupKey)).toEqual(["Claude", "agent-1", "unknown"]);
      const tableSummary = dims.table.summary as Array<Record<string, unknown>>;
      expect(tableSummary).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            groupKey: JSON.stringify(["db", "sales", "orders"]),
            connectionId: "db",
            schema: "sales",
            table: "orders",
            identityComplete: true,
            callCount: 1
          }),
          expect.objectContaining({
            groupKey: JSON.stringify(["db", "sales", "customers"]),
            connectionId: "db",
            schema: "sales",
            table: "customers",
            callCount: 1
          }),
          expect.objectContaining({ groupKey: "unknown", nullReason: "not_collected", callCount: 1 })
        ])
      );
      const assetSummary = dims.asset.summary as Array<Record<string, unknown>>;
      expect(assetSummary).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ groupKey: "orders", callCount: 2 }),
          expect.objectContaining({ groupKey: "customers", callCount: 1 }),
          expect.objectContaining({ groupKey: "unknown", nullReason: "not_collected", callCount: 1 })
        ])
      );
      // Detail is the current page (2 of 3 calls).
      expect(new Set(dims.business_party.detail.map((row: { unitId: string }) => row.unitId))).toEqual(new Set(["61", "62"]));

      const summaryCsv = data.files.find((file: { name: string }) => file.name === "closure-summary.csv").csv as string;
      expect(summaryCsv).toContain("'=evil");
      expect(summaryCsv).not.toContain(",=evil");
      expect(summaryCsv).toContain("not_collected");

      const second = await app.inject({
        method: "GET",
        url: `/api/admin/audit/reconciliation/export?pack=closure_v1&limit=2&cursor=${encodeURIComponent(data.page.nextCursor)}`
      });
      expect(second.statusCode).toBe(200);
      const secondData = second.json().data;
      expect(secondData.completenessExplanation).toMatchObject({ status: "complete", missing: [], next: { action: "none" } });
      expect(secondData.manifest.completeness.complete).toBe(true);
      expect(new Set(secondData.closure.dimensions.business_party.detail.map((row: { unitId: string }) => row.unitId))).toEqual(new Set(["63"]));
      await app.close();
    } finally {
      resetReconciliationPortsForTests();
    }
  });

  it("REQ-0289 closure_v1 正式模式 as-of S 不可证明时 409，诊断模式显式诊断包", async () => {
    const recent = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    auditDb
      .prepare(
        `INSERT INTO access_log (id, ts, user_id, tool, request_id, outcome, ledger_seq)
         VALUES (71, ?, 'u1', 'lucy_query', 'req-unpositioned', 'ok', NULL)`
      )
      .run(recent);
    const app = makeApp();
    const blocked = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/export?pack=closure_v1"
    });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error.detail.completenessExplanation.status).toBe("fail_closed");

    const diagnostic = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/export?pack=closure_v1&mode=diagnostic"
    });
    expect(diagnostic.statusCode).toBe(200);
    const data = diagnostic.json().data;
    expect(data.diagnosticIncomplete).not.toBeNull();
    expect(data.completenessExplanation.status).toBe("diagnostic_incomplete");
    expect(data.manifest.completenessExplanation.status).toBe("diagnostic_incomplete");
    expect(data.closure.completenessExplanation.status).toBe("diagnostic_incomplete");
    await app.close();
  });


describe("REQ-0289 v0.6 R1/R2 跨页冻结与游标", () => {
  function insertCall(
    id: number,
    ts: string,
    ledgerSeq: number,
    options: { userId?: string; turnId?: string; primaryStatus?: string; tool?: string } = {}
  ): void {
    auditDb
      .prepare(
        `INSERT INTO access_log (id, ts, user_id, tool, request_id, outcome, ledger_seq, lucy_turn_id, primary_status)
         VALUES (?, ?, ?, ?, ?, 'ok', ?, ?, ?)`
      )
      .run(
        id,
        ts,
        options.userId ?? "u1",
        options.tool ?? "lucy_query",
        `req-${id}`,
        ledgerSeq,
        options.turnId ?? `turn-${id}`,
        options.primaryStatus ?? "succeeded"
      );
  }

  it("跨页冻结 S/B/时间窗：页间新增调用不混入旧链，新首页可见它", async () => {
    auditDb.exec("ALTER TABLE access_log ADD COLUMN primary_status TEXT");
    const base = Date.now() - 300_000;
    insertCall(101, new Date(base).toISOString(), 0);
    insertCall(102, new Date(base + 60_000).toISOString(), 0);
    insertCall(103, new Date(base + 120_000).toISOString(), 0);

    const app = makeApp();
    const first = await app.inject({ method: "GET", url: "/api/admin/audit/reconciliation/usage?limit=2" });
    expect(first.statusCode).toBe(200);
    const page1 = first.json().data;
    const ctx1 = page1.reconciliationContext;
    expect(page1.calls).toMatchObject({ returned: 2, totalMatched: 3, complete: false });
    expect(page1.calls.nextCursor).toBeTruthy();
    expect(page1.calls.closureCursor).toBeTruthy();
    expect(ctx1.rowBoundAccessLogId).toBe(103);

    // 新调用：id 高、序号低（≤ S），按 R1.1 不得进入旧链。
    insertCall(104, new Date(base + 180_000).toISOString(), 0);
    // 新调用：序号 S+1（> S），也不得进入旧链。
    insertCall(105, new Date(base + 240_000).toISOString(), ctx1.watermarkSeq + 1);

    const second = await app.inject({
      method: "GET",
      url: `/api/admin/audit/reconciliation/usage?limit=500&cursor=${encodeURIComponent(page1.calls.nextCursor)}`
    });
    expect(second.statusCode).toBe(200);
    const page2 = second.json().data;
    expect(page2.calls).toMatchObject({ returned: 1, totalMatched: 3, complete: true, nextCursor: null });
    expect(page2.calls.items.map((row: { unitId: string }) => row.unitId)).toEqual(["103"]);
    expect(page2.reconciliationContext).toMatchObject({
      watermarkSeq: ctx1.watermarkSeq,
      snapshotId: ctx1.snapshotId,
      rowBoundAccessLogId: 103,
      timeRange: ctx1.timeRange
    });
    expect(page2.calls.closureCursor).toBeUndefined();
    expect(page2.completenessExplanation.status).toBe("complete");

    // 合法重放同一页不推进状态、结果稳定。
    const replay = await app.inject({
      method: "GET",
      url: `/api/admin/audit/reconciliation/usage?limit=500&cursor=${encodeURIComponent(page1.calls.nextCursor)}`
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json().data.calls.items.map((row: { unitId: string }) => row.unitId)).toEqual(["103"]);

    // 新首页重新捕获水位与 B，可见新调用。
    const fresh = await app.inject({ method: "GET", url: "/api/admin/audit/reconciliation/usage?limit=500" });
    expect(fresh.statusCode).toBe(200);
    const freshData = fresh.json().data;
    expect(freshData.calls.totalMatched).toBe(5);
    expect(freshData.reconciliationContext.rowBoundAccessLogId).toBe(105);
    expect(freshData.reconciliationContext.watermarkSeq).toBeGreaterThan(ctx1.watermarkSeq);
    await app.close();
  });

  it("游标篡改、旧格式、错入口、错筛选、错身份均 400 RECONCILIATION_CURSOR_INVALID", async () => {
    auditDb.exec("ALTER TABLE access_log ADD COLUMN primary_status TEXT");
    const base = Date.now() - 300_000;
    insertCall(201, new Date(base).toISOString(), 0);
    insertCall(202, new Date(base + 60_000).toISOString(), 0);
    insertCall(203, new Date(base + 120_000).toISOString(), 0);

    const app = makeApp();
    const first = await app.inject({ method: "GET", url: "/api/admin/audit/reconciliation/usage?limit=1" });
    const page1 = first.json().data;
    const nextCursor = page1.calls.nextCursor as string;
    const closureCursor = page1.calls.closureCursor as string;

    const tampered = nextCursor.slice(0, -2) + (nextCursor.endsWith("AA") ? "BB" : "AA");
    const legacy = Buffer.from("::202", "utf8").toString("base64url");
    const cases = [
      `/api/admin/audit/reconciliation/usage?limit=1&cursor=${encodeURIComponent(tampered)}`,
      `/api/admin/audit/reconciliation/usage?limit=1&cursor=${encodeURIComponent(legacy)}`,
      `/api/admin/audit/reconciliation/usage?limit=1&cursor=`,
      `/api/admin/audit/reconciliation/usage?limit=1&user=someone-else&cursor=${encodeURIComponent(nextCursor)}`,
      `/api/admin/audit/reconciliation/usage?limit=1&hours=24&cursor=${encodeURIComponent(nextCursor)}`,
      `/api/admin/audit/reconciliation/usage?limit=1&mode=diagnostic&cursor=${encodeURIComponent(nextCursor)}`,
      // closure_start 凭据只能用于 closure_v1 首屏，不能当 usage 续页游标
      `/api/admin/audit/reconciliation/usage?limit=1&cursor=${encodeURIComponent(closureCursor)}`,
      // usage 续页游标只能续 usage，不能拿去开 closure_v1
      `/api/admin/audit/reconciliation/export?pack=closure_v1&limit=1&cursor=${encodeURIComponent(nextCursor)}`
    ];
    for (const url of cases) {
      const response = await app.inject({ method: "GET", url });
      expect(response.statusCode, url).toBe(400);
      expect(response.json().error.code, url).toBe("RECONCILIATION_CURSOR_INVALID");
      expect(JSON.stringify(response.json())).not.toContain("u1");
    }

    // 换身份复用同一游标 → 400
    trustedActorFromRequestMock.mockImplementation(
      () =>
        ({
          actorId: "admin-2",
          actorType: "ui_admin",
          accountUid: "uid-admin-2",
          role: "owner",
          authMode: "required",
          sessionId: "session-2",
          requestId: null,
          actorIp: null
        }) as never
    );
    const crossActor = await app.inject({
      method: "GET",
      url: `/api/admin/audit/reconciliation/usage?limit=1&cursor=${encodeURIComponent(nextCursor)}`
    });
    expect(crossActor.statusCode).toBe(400);
    expect(crossActor.json().error.code).toBe("RECONCILIATION_CURSOR_INVALID");

    // 换回原身份，改变 limit 仍合法（允许 50 → 500）。
    trustedActorFromRequestMock.mockImplementation(
      () =>
        ({
          actorId: "admin-1",
          actorType: "ui_admin",
          accountUid: null,
          role: "owner",
          authMode: "required",
          sessionId: null,
          requestId: null,
          actorIp: null
        }) as never
    );
    const changedLimit = await app.inject({
      method: "GET",
      url: `/api/admin/audit/reconciliation/usage?limit=5&cursor=${encodeURIComponent(nextCursor)}`
    });
    expect(changedLimit.statusCode).toBe(200);
    expect(changedLimit.json().data.calls.returned).toBe(2);
    await app.close();
  });

  it("续页前原集合成员被删除：正式 409，诊断 200 披露缺口且不续发", async () => {
    auditDb.exec("ALTER TABLE access_log ADD COLUMN primary_status TEXT");
    const base = Date.now() - 300_000;
    insertCall(301, new Date(base).toISOString(), 0);
    insertCall(302, new Date(base + 60_000).toISOString(), 0);
    insertCall(303, new Date(base + 120_000).toISOString(), 0);

    const app = makeApp();
    const first = await app.inject({ method: "GET", url: "/api/admin/audit/reconciliation/usage?limit=1" });
    const nextCursor = first.json().data.calls.nextCursor as string;
    // 游标绑定模式；诊断链须由诊断模式首屏启动。
    const diagnosticFirst = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/usage?limit=1&mode=diagnostic"
    });
    const diagnosticCursor = diagnosticFirst.json().data.calls.nextCursor as string;

    auditDb.prepare("DELETE FROM access_log WHERE id = ?").run(303);

    const formal = await app.inject({
      method: "GET",
      url: `/api/admin/audit/reconciliation/usage?limit=1&cursor=${encodeURIComponent(nextCursor)}`
    });
    expect(formal.statusCode).toBe(409);
    const error = formal.json().error;
    expect(error.code).toBe("RECONCILIATION_AS_OF_S_UNPROVABLE");
    expect(error.detail.completenessExplanation.status).toBe("fail_closed");
    const missingCodes = error.detail.completenessExplanation.missing.map((item: { code: string }) => item.code);
    expect(missingCodes).toEqual(expect.arrayContaining(["as_of_proof_missing_base_facts"]));

    // 跨模式复用即使未损坏也必须 400（模式绑定）。
    const crossMode = await app.inject({
      method: "GET",
      url: `/api/admin/audit/reconciliation/usage?limit=1&mode=diagnostic&cursor=${encodeURIComponent(nextCursor)}`
    });
    expect(crossMode.statusCode).toBe(400);
    expect(crossMode.json().error.code).toBe("RECONCILIATION_CURSOR_INVALID");

    const diagnostic = await app.inject({
      method: "GET",
      url: `/api/admin/audit/reconciliation/usage?limit=1&mode=diagnostic&cursor=${encodeURIComponent(diagnosticCursor)}`
    });
    expect(diagnostic.statusCode).toBe(200);
    const diagnosticData = diagnostic.json().data;
    expect(diagnosticData.completenessExplanation.status).toBe("diagnostic_incomplete");
    expect(diagnosticData.calls.nextCursor).toBeNull();
    await app.close();
  });

  it("usage closureCursor 启动同 S closure_v1；closure 游标只续本端", async () => {
    auditDb.exec("ALTER TABLE access_log ADD COLUMN primary_status TEXT");
    const base = Date.now() - 300_000;
    insertCall(401, new Date(base).toISOString(), 0, { turnId: "t-401" });
    insertCall(402, new Date(base + 60_000).toISOString(), 0, { turnId: "t-402" });
    insertCall(403, new Date(base + 120_000).toISOString(), 0, { turnId: "t-403" });

    const app = makeApp();
    const usage = await app.inject({ method: "GET", url: "/api/admin/audit/reconciliation/usage?limit=2" });
    expect(usage.statusCode).toBe(200);
    const usageData = usage.json().data;
    const closureCursor = usageData.calls.closureCursor as string;
    expect(closureCursor).toBeTruthy();
    // 这次 usage 已写一条 meta-audit；若 closure 另起新链会捕获更高 S。
    const ledgerAfterUsage = ledgerEvents().length;

    const closureFirst = await app.inject({
      method: "GET",
      url: `/api/admin/audit/reconciliation/export?pack=closure_v1&limit=2&cursor=${encodeURIComponent(closureCursor)}`
    });
    expect(closureFirst.statusCode).toBe(200);
    const closurePage1 = closureFirst.json().data;
    expect(closurePage1.reconciliationContext).toMatchObject({
      watermarkSeq: usageData.reconciliationContext.watermarkSeq,
      snapshotId: usageData.reconciliationContext.snapshotId,
      timeRange: usageData.reconciliationContext.timeRange,
      rowBoundAccessLogId: usageData.reconciliationContext.rowBoundAccessLogId
    });
    // 续链期间有新 meta-audit，但 closure 仍固定原 S。
    expect(ledgerEvents().length).toBeGreaterThan(ledgerAfterUsage);
    expect(closurePage1.page).toMatchObject({ returned: 2, totalMatched: 3, complete: false });
    expect(closurePage1.page.nextCursor).toBeTruthy();

    // closure 游标拿回 usage → 400
    const misuse = await app.inject({
      method: "GET",
      url: `/api/admin/audit/reconciliation/usage?limit=2&cursor=${encodeURIComponent(closurePage1.page.nextCursor)}`
    });
    expect(misuse.statusCode).toBe(400);
    expect(misuse.json().error.code).toBe("RECONCILIATION_CURSOR_INVALID");

    const closureSecond = await app.inject({
      method: "GET",
      url: `/api/admin/audit/reconciliation/export?pack=closure_v1&limit=2&cursor=${encodeURIComponent(closurePage1.page.nextCursor)}`
    });
    expect(closureSecond.statusCode).toBe(200);
    const closurePage2 = closureSecond.json().data;
    expect(closurePage2.page).toMatchObject({ returned: 1, totalMatched: 3, complete: true, nextCursor: null });
    const firstIds = closurePage1.closure.dimensions.business_party.detail.map((row: { unitId: string }) => row.unitId);
    const secondIds = closurePage2.closure.dimensions.business_party.detail.map((row: { unitId: string }) => row.unitId);
    expect(new Set([...firstIds, ...secondIds])).toEqual(new Set(["401", "402", "403"]));
    expect(closurePage2.completenessExplanation.status).toBe("complete");
    expect(closurePage2.manifest.completeness.complete).toBe(true);
    expect(closurePage2.reconciliationContext).toMatchObject({
      watermarkSeq: usageData.reconciliationContext.watermarkSeq,
      snapshotId: usageData.reconciliationContext.snapshotId
    });
    await app.close();
  });

  it("整列缺少 ledger_seq：正式 409 detail 带完整性解释；诊断 200 列出 ledger_seq_unavailable", async () => {
    auditDb.exec("ALTER TABLE access_log DROP COLUMN ledger_seq");
    const app = makeApp();

    const blocked = await app.inject({ method: "GET", url: "/api/admin/audit/reconciliation/usage" });
    expect(blocked.statusCode).toBe(409);
    const error = blocked.json().error;
    expect(error.code).toBe("RECONCILIATION_LEDGER_SEQ_UNAVAILABLE");
    expect(error.detail.completenessExplanation).toMatchObject({
      status: "fail_closed",
      covers: { course: "complete" },
      missing: [expect.objectContaining({ code: "ledger_seq_unavailable", nextAction: "contact_governance" })]
    });

    const diagnostic = await app.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/usage?mode=diagnostic"
    });
    expect(diagnostic.statusCode).toBe(200);
    const diagnosticData = diagnostic.json().data;
    expect(diagnosticData.completenessExplanation).toMatchObject({
      status: "diagnostic_incomplete",
      covers: { course: "diagnostic" }
    });
    expect(
      diagnosticData.completenessExplanation.missing.map((item: { code: string }) => item.code)
    ).toContain("ledger_seq_unavailable");
    await app.close();
  });

  it("续页遇到序号重置（sqlite_sequence 回退）→ 400 拒旧链", async () => {
    auditDb.exec("ALTER TABLE access_log ADD COLUMN primary_status TEXT");
    const base = Date.now() - 300_000;
    insertCall(351, new Date(base).toISOString(), 0);
    insertCall(352, new Date(base + 60_000).toISOString(), 0);
    const app = makeApp();
    const first = await app.inject({ method: "GET", url: "/api/admin/audit/reconciliation/usage?limit=1" });
    const nextCursor = first.json().data.calls.nextCursor as string;
    auditDb.prepare("UPDATE sqlite_sequence SET seq = 0 WHERE name = 'access_log'").run();
    const second = await app.inject({
      method: "GET",
      url: `/api/admin/audit/reconciliation/usage?limit=1&cursor=${encodeURIComponent(nextCursor)}`
    });
    expect(second.statusCode).toBe(400);
    expect(second.json().error.code).toBe("RECONCILIATION_CURSOR_INVALID");
    await app.close();
  });

  it("access_log 无 AUTOINCREMENT 无法证明单调性 → 500 RECONCILIATION_READ_FAILED，不发新链", async () => {
    auditDb.exec("DROP TABLE access_log");
    auditDb.exec(`
      CREATE TABLE access_log (
        id INTEGER PRIMARY KEY,
        ts TEXT NOT NULL,
        user_id TEXT NOT NULL,
        tool TEXT NOT NULL,
        request_id TEXT NOT NULL,
        outcome TEXT NOT NULL,
        ledger_seq INTEGER
      );
    `);
    const app = makeApp();
    const response = await app.inject({ method: "GET", url: "/api/admin/audit/reconciliation/usage" });
    expect(response.statusCode).toBe(500);
    expect(response.json().error.code).toBe("RECONCILIATION_READ_FAILED");
    await app.close();
  });
});


describe("REQ-0289 v0.6 R4 实时身份与会话校验", () => {
  const ADMIN_YAML = `version: "1"
admins:
  - id: admin-1
    account_uid: uid-1
    display_name: Admin One
    password_hash: "sha256:ownerhash"
    role: owner
    enabled: true
    created_at: "2026-01-01T00:00:00Z"
  - id: admin-op
    account_uid: uid-2
    display_name: Ops Two
    password_hash: "sha256:ophash"
    role: operator
    enabled: true
    created_at: "2026-01-01T00:00:00Z"
`;

  function unwrap<T>(result: unknown): T {
    const value = result as { ok: boolean; value?: T; message?: string };
    if (!value.ok) throw new Error(`unexpected failure: ${value.message ?? "?"}`);
    return value.value as T;
  }

  function makeAdmin(role: "owner" | "operator", id = role === "owner" ? "admin-1" : "admin-op", uid = role === "owner" ? "uid-1" : "uid-2") {
    return {
      id,
      account_uid: uid,
      display_name: id,
      password_hash: "sha256:x",
      role,
      enabled: true,
      created_at: "2026-01-01T00:00:00Z"
    } as never;
  }

  function makeClaims(jti: string, uid: string, ep: number): SessionClaims {
    return {
      v: 2,
      jti,
      uid,
      ep,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 60
    };
  }

  function makeAppWithContext(getContext: () => Record<string, unknown>) {
    const app = Fastify({ logger: false });
    app.addHook("onRequest", async (request) => {
      request.lucyAdmin = getContext() as never;
    });
    registerAuditReconciliationRoutes(app);
    return app;
  }

  let previousAdminsPath: string | undefined;
  let yamlPath: string;

  beforeEach(async () => {
    previousAdminsPath = process.env.LUCY_ADMINS_CONFIG_PATH;
    yamlPath = path.join(projectRoot, "admins.yaml");
    process.env.LUCY_ADMINS_CONFIG_PATH = yamlPath;
    await writeFile(yamlPath, ADMIN_YAML, "utf8");
    // 默认关闭 R4 不相关端口的主状态派生
    if (!store.ok) throw new Error("security store unavailable");
    unwrap(store.value.upsertAccount({ accountUid: "uid-1", displayId: "admin-1" }));
    unwrap(store.value.upsertAccount({ accountUid: "uid-2", displayId: "admin-op" }));
  });

  afterEach(() => {
    if (previousAdminsPath === undefined) delete process.env.LUCY_ADMINS_CONFIG_PATH;
    else process.env.LUCY_ADMINS_CONFIG_PATH = previousAdminsPath;
  });

  function createSession(jti: string, uid: string, absoluteExpiry = Date.now() + 60 * 60 * 1000): number {
    if (!store.ok) throw new Error("security store unavailable");
    const created = unwrap<{ issuedEpoch: number }>(
      store.value.createSession({ jtiHash: hashSessionJti(jti), accountUid: uid, absoluteExpiry })
    );
    return created.issuedEpoch;
  }

  it("owner 与 operator 合法会话均通过；实时校验不刷新 last_seen_at", async () => {
    if (!store.ok) throw new Error("security store unavailable");
    const ownerEp = createSession("jti-owner", "uid-1");
    const opEp = createSession("jti-op", "uid-2");
    const before = (store.value.database.prepare("SELECT last_seen_at AS t FROM admin_sessions WHERE jti_hash = ?").get(hashSessionJti("jti-owner")) as { t: number }).t;

    const ownerApp = makeAppWithContext(() => ({
      session: makeClaims("jti-owner", "uid-1", ownerEp),
      admin: makeAdmin("owner"),
      stateUnavailable: false,
      authMode: "required"
    }));
    const ownerResp = await ownerApp.inject({ method: "GET", url: "/api/admin/audit/reconciliation/usage" });
    expect(ownerResp.statusCode).toBe(200);
    await ownerApp.close();

    const opApp = makeAppWithContext(() => ({
      session: makeClaims("jti-op", "uid-2", opEp),
      admin: makeAdmin("operator"),
      stateUnavailable: false,
      authMode: "required"
    }));
    const opResp = await opApp.inject({ method: "GET", url: "/api/admin/audit/reconciliation/export?pack=closure_v1" });
    expect(opResp.statusCode).toBe(200);
    await opApp.close();

    const after = (store.value.database.prepare("SELECT last_seen_at AS t FROM admin_sessions WHERE jti_hash = ?").get(hashSessionJti("jti-owner")) as { t: number }).t;
    expect(after).toBe(before);
  });

  it("失效会话/账户：登出、停用、改代次、绝对到期、空闲到期均 401", async () => {
    if (!store.ok) throw new Error("security store unavailable");
    const liveStore = store.value;
    const scenarios: Array<{ name: string; mutate: (jtiHash: string) => void }> = [
      { name: "revoked", mutate: (h) => { unwrap(liveStore.revokeSession(h)); } },
      {
        name: "absolute_expired",
        mutate: (h) => {
          liveStore.database
            .prepare("UPDATE admin_sessions SET absolute_expiry = ? WHERE jti_hash = ?")
            .run(Date.now() - 1, h);
        }
      },
      {
        name: "idle_expired",
        mutate: (h) => {
          liveStore.database
            .prepare("UPDATE admin_sessions SET last_seen_at = ? WHERE jti_hash = ?")
            .run(Date.now() - SESSION_IDLE_MS - 1000, h);
        }
      }
    ];
    for (const scenario of scenarios) {
      liveStore.database.prepare("DELETE FROM admin_sessions").run();
      liveStore.database
        .prepare("UPDATE admin_account_state SET status = 'enabled', session_epoch = 1 WHERE account_uid = 'uid-1'")
        .run();
      const jti = `jti-${scenario.name}`;
      const ep = createSession(jti, "uid-1");
      scenario.mutate(hashSessionJti(jti));
      const app = makeAppWithContext(() => ({
        session: makeClaims(jti, "uid-1", ep),
        admin: makeAdmin("owner"),
        stateUnavailable: false,
        authMode: "required"
      }));
      const resp = await app.inject({ method: "GET", url: "/api/admin/audit/reconciliation/usage" });
      expect(resp.statusCode, scenario.name).toBe(401);
      expect(resp.json().error.code, scenario.name).toBe("AUTH_REQUIRED");
      await app.close();
    }

    // 停用
    liveStore.database.prepare("DELETE FROM admin_sessions").run();
    const disabledEp = createSession("jti-disabled", "uid-1");
    unwrap(liveStore.setAccountStatus("uid-1", "disabled"));
    const disabledApp = makeAppWithContext(() => ({
      session: makeClaims("jti-disabled", "uid-1", disabledEp),
      admin: makeAdmin("owner"),
      stateUnavailable: false,
      authMode: "required"
    }));
    const disabledResp = await disabledApp.inject({ method: "GET", url: "/api/admin/audit/reconciliation/usage" });
    expect(disabledResp.statusCode).toBe(401);
    await disabledApp.close();

    // 改代次（改角色/改密后的旧会话）
    unwrap(liveStore.setAccountStatus("uid-1", "enabled"));
    const epochEp = createSession("jti-epoch", "uid-1");
    unwrap(liveStore.bumpSessionEpoch("uid-1"));
    const epochApp = makeAppWithContext(() => ({
      session: makeClaims("jti-epoch", "uid-1", epochEp),
      admin: makeAdmin("owner"),
      stateUnavailable: false,
      authMode: "required"
    }));
    const epochResp = await epochApp.inject({ method: "GET", url: "/api/admin/audit/reconciliation/usage" });
    expect(epochResp.statusCode).toBe(401);
    await epochApp.close();
  });

  it("认证状态/配置不可用 503 专码；无会话 required 401；open 失效凭据不得降级", async () => {
    // 认证存储不可用
    storeResult = { ok: false, code: "SECURITY_STORE_UNAVAILABLE", reason: "io_error", message: "down" };
    const unavailableApp = makeAppWithContext(() => ({
      session: makeClaims("jti-x", "uid-1", 1),
      admin: makeAdmin("owner"),
      stateUnavailable: false,
      authMode: "required"
    }));
    const unavailableResp = await unavailableApp.inject({ method: "GET", url: "/api/admin/audit/reconciliation/usage" });
    expect(unavailableResp.statusCode).toBe(503);
    expect(unavailableResp.json().error.code).toBe("AUTH_STATE_UNAVAILABLE");
    await unavailableApp.close();
    storeResult = { ok: true, value: store.ok ? store.value : (null as never) };

    // 配置不可读
    await writeFile(yamlPath, "admins: [not-valid-mapping", "utf8");
    const badConfigApp = makeAppWithContext(() => ({
      session: makeClaims("jti-x", "uid-1", 1),
      admin: makeAdmin("owner"),
      stateUnavailable: false,
      authMode: "required"
    }));
    const badConfigResp = await badConfigApp.inject({ method: "GET", url: "/api/admin/audit/reconciliation/usage" });
    expect(badConfigResp.statusCode).toBe(503);
    expect(badConfigResp.json().error.code).toBe("AUTH_CONFIG_UNAVAILABLE");
    await badConfigApp.close();
    await writeFile(yamlPath, ADMIN_YAML, "utf8");

    // required 无会话
    const noSessionApp = makeAppWithContext(() => ({
      session: null,
      admin: null,
      stateUnavailable: false,
      authMode: "required"
    }));
    const noSessionResp = await noSessionApp.inject({ method: "GET", url: "/api/admin/audit/reconciliation/usage" });
    expect(noSessionResp.statusCode).toBe(401);
    await noSessionApp.close();

    // open + 失效凭据 Cookie → 401，不降级
    const staleCookieApp = makeAppWithContext(() => ({
      session: null,
      admin: null,
      stateUnavailable: false,
      authMode: "open"
    }));
    const staleResp = await staleCookieApp.inject({
      method: "GET",
      url: "/api/admin/audit/reconciliation/usage",
      headers: { cookie: "lucy_admin_session=stale-token" }
    });
    expect(staleResp.statusCode).toBe(401);
    await staleCookieApp.close();

    // open 匿名（无凭据）→ 本地身份放行
    const openApp = makeAppWithContext(() => ({
      session: null,
      admin: null,
      stateUnavailable: false,
      authMode: "open"
    }));
    trustedActorFromRequestMock.mockImplementation(
      () =>
        ({
          actorId: "local-admin",
          actorType: "ui_admin",
          accountUid: null,
          role: "owner",
          authMode: "open",
          sessionId: null,
          requestId: null,
          actorIp: null
        }) as never
    );
    const openResp = await openApp.inject({ method: "GET", url: "/api/admin/audit/reconciliation/usage" });
    expect(openResp.statusCode).toBe(200);
    await openApp.close();
  });
});
});
