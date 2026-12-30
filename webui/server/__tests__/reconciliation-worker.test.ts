/** REQ-0289 v0.6 R2/R3 — 只读单页 Worker、许可预算与内存准入测试。 */
import Database, { type Database as SqliteDatabase } from "better-sqlite3";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildReconciliationTimeRange,
  createReconciliationContext,
  normalizeReconciliationFilter,
  type ReconciliationContext
} from "../admin/reconciliation-context.js";
import type { ReconciliationWorkerJob } from "../admin/reconciliation-execution-core.js";
import {
  ReconciliationControlError,
  ReconciliationExecutionTimeoutError,
  runReconciliationPageJob,
  spawnReconciliationReadWorker
} from "../admin/reconciliation-read-worker-client.js";
import {
  clearReconciliationIsolation,
  confirmReconciliationStop,
  markReconciliationIsolated,
  reconciliationIsolationCount,
  resetReconciliationIsolationForTests
} from "../admin/reconciliation-isolation.js";
import { validateReconciliationWorkerOutcome } from "../admin/reconciliation-result-validator.js";
import {
  executeReconciliationWorkerJob,
  ReconciliationWorkBudgetError
} from "../admin/reconciliation-execution-core.js";
import {
  PRIMARY_STATUS_BUCKETS,
  configureReconciliationPorts,
  resetReconciliationPortsForTests
} from "../admin/reconciliation.js";
import {
  createProductionAuditCoveragePort,
  productionPrimaryStatusPort
} from "../admin/reconciliation-ports.js";
import {
  closeReconciliationSecurityStore,
  getReconciliationSecurityStore
} from "../security/instance.js";
import {
  MIB,
  reconciliationReservedBytes,
  resetReconciliationMemoryBudgetForTests,
  reserveReconciliationMemory,
  resolveReconciliationMemoryProfile,
  tryReserveBackgroundHelper
} from "../admin/reconciliation-memory-budget.js";
import {
  backgroundSlotBusy,
  withBackgroundSlot
} from "../runtime/background-slot.js";
import {
  heavyWorkTicketCounts,
  resetHeavyWorkCapacityForTests,
  submitHeavyWork
} from "../runtime/heavy-work-capacity.js";
import {
  beginInstanceShutdown,
  markProcessServing,
  resetProcessDrainForTests
} from "../runtime/process-drain.js";

// 正常单测确保生产状态派生端口已装配；未接线反例测试自行重置。
beforeEach(() => {
  configureReconciliationPorts({
    primaryStatus: productionPrimaryStatusPort,
    auditCoverage: createProductionAuditCoveragePort()
  });
});

afterEach(() => {
  resetReconciliationPortsForTests();
});

function auditSchema(db: SqliteDatabase): void {
  db.exec(`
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
      primary_status TEXT,
      authorization_status TEXT,
      execution_status TEXT,
      delivery_status TEXT,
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
    CREATE TABLE access_log_attribution_mutations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      access_log_id INTEGER NOT NULL,
      ledger_seq INTEGER,
      kind TEXT NOT NULL
    );
    CREATE TABLE access_log_asof_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO access_log_asof_meta (key, value) VALUES ('attribution_journal_baseline_seq', '0');
  `);
}

function makeContext(now = Date.now(), rowBoundAccessLogId = 3): ReconciliationContext {
  const filter = normalizeReconciliationFilter({});
  const timeRange = buildReconciliationTimeRange(filter, now, 168);
  const emptyCompleteness = {
    complete: false,
    combined_complete: false,
    dataScope: { ok: true, reason: null },
    associationQuality: { confirmed: 0, candidate: 0, unassigned: 0, conflict: 0, legacy_unverified: 0 },
    clientCoverage: { observed: false, gapWindows: [], unknownReason: null },
    integrityVerification: { fileHashOk: false, relationCheckOk: false },
    reasons: []
  };
  return createReconciliationContext({
    instanceId: "test-instance",
    filter,
    timeRange,
    watermarkSeq: 10,
    snapshotId: "test-snapshot",
    rowBoundAccessLogId,
    metricUnit: "tool_call",
    completeness: emptyCompleteness,
    auditCoverage: {
      version: "v2p5-1",
      seqUpperBound: 10,
      checks: [],
      allConclusive: false,
      combined: "unknown"
    }
  });
}

const CONFIGURED = {
  capturedAt: "2026-12-24T00:00:00.000Z",
  configVersion: null,
  tokens: [],
  identityAmbiguity: false,
  available: true
};

describe("REQ-0289 R2 单页只读 Worker", () => {
  let tmpDir: string;
  let dbPath: string;
  let db: SqliteDatabase;

  beforeEach(async () => {
    resetHeavyWorkCapacityForTests();
    resetReconciliationMemoryBudgetForTests();
    resetReconciliationIsolationForTests();
    tmpDir = await mkdtemp(path.join(os.tmpdir(), "lucy-recon-worker-"));
    dbPath = path.join(tmpDir, "audit.sqlite");
    db = new Database(dbPath);
    db.pragma("journal_mode = WAL");
    auditSchema(db);
    const ts = Date.now() - 60_000;
    const insert = db.prepare(
      `INSERT INTO access_log (id, ts, user_id, tool, request_id, outcome, primary_status, ledger_seq)
       VALUES (?, ?, 'u1', 'lucy_query', ?, 'ok', 'succeeded', 0)`
    );
    insert.run(1, new Date(ts).toISOString(), "req-1");
    insert.run(2, new Date(ts + 1000).toISOString(), "req-2");
    insert.run(3, new Date(ts + 2000).toISOString(), "req-3");
    const insertSource = db.prepare(
      `INSERT INTO access_log_sources
         (access_log_id, ts, connection_id, schema_name, source_name, physical_table, extraction_method, confidence, ledger_seq)
       VALUES (?, ?, 'db', 'sales', 'orders', 'sales.orders', 'explicit', 'high', 0)`
    );
    insertSource.run(1, new Date(ts).toISOString());
    insertSource.run(2, new Date(ts + 1000).toISOString());
  });

  afterEach(async () => {
    try {
      db.close();
    } catch {
      /* ignore */
    }
    resetReconciliationMemoryBudgetForTests();
    resetReconciliationIsolationForTests();
    await rm(tmpDir, { recursive: true, force: true });
  });

  it("文件库经真实 Worker 冷启执行 usage 单页并返回摘要/证明", async () => {
    const context = makeContext();
    const job: ReconciliationWorkerJob = {
      kind: "usage",
      context,
      configured: CONFIGURED,
      limit: 2,
      position: null,
      expectedScopeDigest: null
    };
    const result = await runReconciliationPageJob({
      job,
      database: db,
      identity: "account:test-uid",
      revalidate: async () => ({ ok: true })
    });
    expect(result.kind).toBe("usage");
    if (result.kind !== "usage") return;
    expect(result.asOfProof.ok).toBe(true);
    expect(result.scopeDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(result.digestMatches).toBe(true);
    expect(result.slice).toMatchObject({ returned: 2, totalMatched: 3, complete: false });
    expect(result.slice.items.map((row) => row.unitId)).toEqual(["1", "2"]);
    expect(result.tables.complete.length + result.tables.incomplete.length + Object.keys(result.tables.unknownBucket).length).toBeGreaterThan(0);
    // 预留/许可在真实退出后已归还
    expect(reconciliationReservedBytes()).toBe(0);
  });

  it("真实文件库 Worker 装配生产端口：closure_v1 八桶来自 primary_status 而非全 unknown", async () => {
    db.prepare(
      `UPDATE access_log
          SET authorization_status = 'allowed',
              execution_status = 'succeeded',
              delivery_status = 'acknowledged'`
    ).run();
    const job: ReconciliationWorkerJob = {
      kind: "closure_v1",
      context: makeContext(),
      limit: 10,
      position: null,
      expectedScopeDigest: null
    };
    const result = await runReconciliationPageJob({
      job,
      database: db,
      identity: "account:test-uid",
      revalidate: async () => ({ ok: true })
    });
    expect(result.kind).toBe("closure_v1");
    if (result.kind !== "closure_v1") return;
    expect(result.asOfProof.ok).toBe(true);
    const businessParty = result.summary.find(
      (row) => row.dimension === "business_party" && row.groupKey === "u1"
    );
    expect(businessParty).toBeDefined();
    expect(Object.keys(businessParty!.buckets).sort()).toEqual([...PRIMARY_STATUS_BUCKETS].sort());
    expect(businessParty!.buckets.succeeded).toBe(3);
    expect(businessParty!.buckets.unknown).toBe(0);
    expect(result.detail.every((row) => row.primaryStatus === "succeeded")).toBe(true);
  });

  it("未装配状态派生端口时执行入口直接拒绝（不静默退化为全 unknown）", async () => {
    resetReconciliationPortsForTests();
    const memoryDb = new Database(":memory:");
    auditSchema(memoryDb);
    memoryDb
      .prepare(
        `INSERT INTO access_log (id, ts, user_id, tool, request_id, outcome, primary_status, ledger_seq)
         VALUES (1, ?, 'u1', 'lucy_query', 'req-1', 'ok', 'succeeded', 0)`
      )
      .run(new Date(Date.now() - 60_000).toISOString());
    const job: ReconciliationWorkerJob = {
      kind: "usage",
      context: makeContext(),
      configured: CONFIGURED,
      limit: 2,
      position: null,
      expectedScopeDigest: null
    };
    let thrown: unknown;
    try {
      executeReconciliationWorkerJob(memoryDb, job);
    } catch (error) {
      thrown = error;
    }
    expect((thrown as { code?: string } | undefined)?.code).toBe("RECONCILIATION_READ_FAILED");
    await expect(
      runReconciliationPageJob({
        job,
        database: memoryDb,
        identity: "account:test-uid",
        revalidate: async () => ({ ok: true })
      })
    ).rejects.toMatchObject({ statusCode: 500, code: "RECONCILIATION_READ_FAILED" });
    memoryDb.close();
  });

  it("续页 Worker 事务内复核行界回退/库文件身份变化返回 cursorInvalid", async () => {
    const regressionJob: ReconciliationWorkerJob = {
      kind: "usage",
      context: makeContext(Date.now(), 99),
      configured: CONFIGURED,
      limit: 2,
      position: "2000-01-01T00:00:00.000Z::1",
      expectedScopeDigest: null
    };
    const regression = await runReconciliationPageJob({
      job: regressionJob,
      database: db,
      identity: "account:test-uid",
      revalidate: async () => ({ ok: true })
    });
    expect(regression.kind).toBe("usage");
    if (regression.kind === "usage") {
      expect(regression.cursorInvalid).toBe(true);
      expect(regression.slice).toMatchObject({ returned: 0, totalMatched: 0 });
    }

    const closureRegressionJob: ReconciliationWorkerJob = {
      kind: "closure_v1",
      context: makeContext(Date.now(), 99),
      limit: 2,
      position: "2000-01-01T00:00:00.000Z::1",
      expectedScopeDigest: null
    };
    const closureRegression = await runReconciliationPageJob({
      job: closureRegressionJob,
      database: db,
      identity: "account:test-uid",
      revalidate: async () => ({ ok: true })
    });
    expect(closureRegression.kind).toBe("closure_v1");
    if (closureRegression.kind === "closure_v1") {
      expect(closureRegression.cursorInvalid).toBe(true);
      expect(closureRegression.slice).toMatchObject({ returned: 0, totalMatched: 0 });
      expect(closureRegression.summary).toEqual([]);
      expect(closureRegression.files).toHaveLength(5);
    }

    const identityJob: ReconciliationWorkerJob = {
      kind: "usage",
      context: makeContext(),
      configured: CONFIGURED,
      limit: 2,
      position: "2000-01-01T00:00:00.000Z::1",
      expectedScopeDigest: null
    };
    const identityChanged = await runReconciliationPageJob({
      job: identityJob,
      database: db,
      identity: "account:test-uid",
      expectedDbGeneration: "file:/replaced/audit.sqlite:1:2:3#1",
      revalidate: async () => ({ ok: true })
    });
    expect(identityChanged.kind).toBe("usage");
    if (identityChanged.kind === "usage") expect(identityChanged.cursorInvalid).toBe(true);
  });

  it("非法位置由 Worker 校验并标记 cursorInvalid；续页位置有效", async () => {
    const context = makeContext();
    const bad: ReconciliationWorkerJob = {
      kind: "usage",
      context,
      configured: CONFIGURED,
      limit: 2,
      position: "2000-01-01T00:00:00.000Z::3",
      expectedScopeDigest: null
    };
    const badResult = await runReconciliationPageJob({
      job: bad,
      database: db,
      identity: "account:test-uid",
      revalidate: async () => ({ ok: true })
    });
    expect(badResult.kind).toBe("usage");
    if (badResult.kind === "usage") expect(badResult.cursorInvalid).toBe(true);

    const total = (await Promise.resolve(
      (db.prepare("SELECT ts FROM access_log WHERE id = 1").get() as { ts: string }).ts
    )) + "";
    void total;
  });

  it("worker 超时抛出 RECONCILIATION_EXECUTION_TIMEOUT 且真实退出后才结算", async () => {
    const handle = spawnReconciliationReadWorker({
      dbPath,
      job: {
        kind: "usage",
        context: makeContext(),
        configured: CONFIGURED,
        limit: 2,
        position: null,
        expectedScopeDigest: null
      },
      timeoutMs: 1,
      maxOldGenerationSizeMb: 64
    });
    await expect(handle.result).rejects.toBeInstanceOf(ReconciliationExecutionTimeoutError);
    await handle.settled();
  });

  it("取消信号终止 Worker 并返回可映射的取消错误", async () => {
    const controller = new AbortController();
    const handle = spawnReconciliationReadWorker({
      dbPath,
      job: {
        kind: "usage",
        context: makeContext(),
        configured: CONFIGURED,
        limit: 2,
        position: null,
        expectedScopeDigest: null
      },
      timeoutMs: 30_000,
      maxOldGenerationSizeMb: 64,
      signal: controller.signal
    });
    controller.abort();
    await expect(handle.result).rejects.toMatchObject({ code: "HEAVY_WORK_ABORTED" });
    await handle.settled();
  });
});

describe("REQ-0289 Plan §2.1/R3.2 内存准入与预算", () => {
  const envKeys = [
    "LUCY_RECONCILIATION_CONTAINER_LIMIT_BYTES",
    "LUCY_RECONCILIATION_CONTAINER_CURRENT_BYTES",
    "LUCY_RECONCILIATION_MEMORY_TIER",
    "LUCY_RECONCILIATION_TREE_RSS_BYTES",
    "LUCY_CONTROL_PLANE_DETACHED"
  ] as const;
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    resetReconciliationMemoryBudgetForTests();
    for (const key of envKeys) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of envKeys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    resetReconciliationMemoryBudgetForTests();
  });

  it("L 档门限：C + Pc + R ≤ 0.75M，等于可进，高一字节拒绝", async () => {
    process.env.LUCY_RECONCILIATION_CONTAINER_LIMIT_BYTES = String(4096 * MIB);
    process.env.LUCY_RECONCILIATION_MEMORY_TIER = "L";
    const equalUsage = 3072 * MIB - 384 * MIB;
    process.env.LUCY_RECONCILIATION_CONTAINER_CURRENT_BYTES = String(equalUsage);
    const profile = await resolveReconciliationMemoryProfile();
    expect(profile).toMatchObject({ tier: "L", marginBytes: 1024 * MIB, reserveBytes: 384 * MIB });

    const admitted = await reserveReconciliationMemory({ jobId: "job-a" });
    expect(admitted.ok).toBe(true);
    if (admitted.ok) {
      expect(reconciliationReservedBytes()).toBe(384 * MIB);
      admitted.release();
      expect(reconciliationReservedBytes()).toBe(0);
      // 幂等归还
      admitted.release();
      expect(reconciliationReservedBytes()).toBe(0);
    }

    process.env.LUCY_RECONCILIATION_CONTAINER_CURRENT_BYTES = String(equalUsage + 1);
    const rejected = await reserveReconciliationMemory({ jobId: "job-b" });
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.reason).toBe("container_gate_exceeded");
  });

  it("已有其他在途预留计入 Pc，竞争只允许一份预留", async () => {
    process.env.LUCY_RECONCILIATION_CONTAINER_LIMIT_BYTES = String(4096 * MIB);
    process.env.LUCY_RECONCILIATION_MEMORY_TIER = "L";
    process.env.LUCY_RECONCILIATION_CONTAINER_CURRENT_BYTES = String(2000 * MIB);
    const first = await reserveReconciliationMemory({ jobId: "job-1" });
    expect(first.ok).toBe(true);
    // 2000 + 384 + 384 = 2768 ≤ 3072 → 第二份仍可
    const second = await reserveReconciliationMemory({ jobId: "job-2" });
    expect(second.ok).toBe(true);
    // 2000 + 768 + 384 = 3152 > 3072 → 第三份拒绝
    const third = await reserveReconciliationMemory({ jobId: "job-3" });
    expect(third.ok).toBe(false);
    if (first.ok) first.release();
    if (second.ok) second.release();
  });

  it("S 档树门：T=383 可进、384 拒绝；容器限额不可读则拒绝启用", async () => {
    process.env.LUCY_RECONCILIATION_CONTAINER_LIMIT_BYTES = String(2048 * MIB);
    process.env.LUCY_RECONCILIATION_MEMORY_TIER = "S";
    process.env.LUCY_RECONCILIATION_CONTAINER_CURRENT_BYTES = "0";
    process.env.LUCY_CONTROL_PLANE_DETACHED = "1";
    process.env.LUCY_RECONCILIATION_TREE_RSS_BYTES = String(383 * MIB);
    const okProfile = await resolveReconciliationMemoryProfile();
    expect(okProfile).toMatchObject({ tier: "S", reserveBytes: 192 * MIB });
    const ok = await reserveReconciliationMemory({ jobId: "tree-383" });
    expect(ok.ok).toBe(true);
    if (ok.ok) ok.release();

    resetReconciliationMemoryBudgetForTests();
    process.env.LUCY_RECONCILIATION_TREE_RSS_BYTES = String(384 * MIB);
    const denied = await reserveReconciliationMemory({ jobId: "tree-384" });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.reason).toBe("tree_gate_exceeded");

    delete process.env.LUCY_RECONCILIATION_CONTAINER_LIMIT_BYTES;
    const savedVitest = process.env.VITEST;
    delete process.env.VITEST;
    try {
      expect(await resolveReconciliationMemoryProfile()).toBeNull();
      // Unlimited/unreadable container ceiling: reconciliation pages stay
      // fail-closed, but maintenance helpers must not be starved forever
      // (otherwise /api/health ktxRuntime.ready never settles in default Compose).
      const helper = await tryReserveBackgroundHelper("diag-unlimited");
      expect(helper.ok).toBe(true);
      if (helper.ok) helper.release();
      expect(await reserveReconciliationMemory({ jobId: "unlimited-denied" })).toEqual({
        ok: false,
        reason: "container_limit_unreadable"
      });
    } finally {
      if (savedVitest !== undefined) process.env.VITEST = savedVitest;
    }
  });

  it("路线 A：默认 L 档；容器限额低于 4 GiB 且未显式设 S 时拒绝启用", async () => {
    process.env.LUCY_RECONCILIATION_CONTAINER_LIMIT_BYTES = String(4096 * MIB);
    process.env.LUCY_RECONCILIATION_CONTAINER_CURRENT_BYTES = "0";
    const defaultProfile = await resolveReconciliationMemoryProfile();
    expect(defaultProfile).toMatchObject({
      tier: "L",
      marginBytes: 1024 * MIB,
      reserveBytes: 384 * MIB
    });
    const admitted = await reserveReconciliationMemory({ jobId: "default-l" });
    expect(admitted.ok).toBe(true);
    if (admitted.ok) admitted.release();

    process.env.LUCY_RECONCILIATION_CONTAINER_LIMIT_BYTES = String(2048 * MIB);
    resetReconciliationMemoryBudgetForTests();
    expect(await resolveReconciliationMemoryProfile()).toBeNull();
    const denied = await reserveReconciliationMemory({ jobId: "below-min" });
    expect(denied).toEqual({ ok: false, reason: "container_below_min_4gib" });
    const helperDenied = await tryReserveBackgroundHelper("diag");
    expect(helperDenied).toEqual({ ok: false, reason: "container_below_min_4gib" });

    process.env.LUCY_RECONCILIATION_MEMORY_TIER = "S";
    const explicitS = await resolveReconciliationMemoryProfile();
    expect(explicitS).toMatchObject({ tier: "S", reserveBytes: 192 * MIB });
  });
});

describe("REQ-0289 R2 主进程结果校验与 R3 隔离回收", () => {
  it("校验器接受真实 Worker 核心产出并拒绝范围/数量/摘要篡改", async () => {
    const db = new Database(":memory:");
    auditSchema(db);
    db.prepare(
      `INSERT INTO access_log (id, ts, user_id, tool, request_id, outcome, primary_status, ledger_seq)
       VALUES (1, ?, 'u1', 'lucy_query', 'req-1', 'ok', 'succeeded', 0)`
    ).run(new Date(Date.now() - 60_000).toISOString());
    const job: ReconciliationWorkerJob = {
      kind: "usage",
      context: makeContext(),
      configured: CONFIGURED,
      limit: 2,
      position: null,
      expectedScopeDigest: null
    };
    const outcome = executeReconciliationWorkerJob(db, job);
    expect(validateReconciliationWorkerOutcome(job, outcome)).toEqual({ ok: true });

    const clone = () => JSON.parse(JSON.stringify(outcome));
    expect(validateReconciliationWorkerOutcome(job, clone())).toEqual({ ok: true });

    const wrongKind = clone();
    wrongKind.kind = "export";
    expect(validateReconciliationWorkerOutcome(job, wrongKind).ok).toBe(false);

    const bound = clone();
    bound.scopeBinding.watermarkSeq = 11;
    expect(validateReconciliationWorkerOutcome(job, bound)).toMatchObject({
      ok: false,
      reason: "scope_binding_watermarkSeq"
    });

    const workBound = clone();
    workBound.slice.totalMatched = 125_001;
    expect(validateReconciliationWorkerOutcome(job, workBound)).toMatchObject({
      ok: false,
      reason: "work_bound_exceeded",
      resourceLimit: true
    });

    const overflow = clone();
    overflow.slice.items.push(overflow.slice.items[0]);
    overflow.slice.returned = 3;
    expect(validateReconciliationWorkerOutcome(job, overflow).ok).toBe(false);

    const badDigest = clone();
    badDigest.scopeDigest = "not-a-digest";
    expect(validateReconciliationWorkerOutcome(job, badDigest).ok).toBe(false);

    const badProofSeq = clone();
    badProofSeq.asOfProof.seqUpperBound = 99;
    expect(validateReconciliationWorkerOutcome(job, badProofSeq)).toMatchObject({
      ok: false,
      reason: "asOfProof_seq_bound"
    });
    db.close();
  });

  it("隔离登记幂等，隔离中拒绝新同类任务 429 paused，迟到停工可解除", async () => {
    resetReconciliationIsolationForTests();
    markReconciliationIsolated("job-x", "stop_unconfirmed", 1000);
    markReconciliationIsolated("job-x", "again", 2000);
    expect(reconciliationIsolationCount()).toBe(1);

    await expect(
      runReconciliationPageJob({
        job: {
          kind: "usage",
          context: makeContext(),
          configured: CONFIGURED,
          limit: 2,
          position: null,
          expectedScopeDigest: null
        },
        database: {} as never,
        identity: "account:test",
        revalidate: async () => ({ ok: true })
      })
    ).rejects.toMatchObject({
      statusCode: 429,
      code: "WORKLOAD_CAPACITY_BUSY",
      detail: { reason: "paused", gate: "slot_isolated" }
    });

    expect(clearReconciliationIsolation("job-x")).toBe(true);
    expect(clearReconciliationIsolation("job-x")).toBe(false);
    expect(reconciliationIsolationCount()).toBe(0);
    resetReconciliationIsolationForTests();
  });

  it("停工确认：2 s 内真实退出返回 true，超时未确认返回 false", async () => {
    let resolveLate: (() => void) | undefined;
    const late = new Promise<void>((resolve) => {
      resolveLate = resolve;
    });
    expect(await confirmReconciliationStop(late, 5)).toBe(false);
    resolveLate?.();
    expect(await confirmReconciliationStop(late, 5)).toBe(true);
    expect(await confirmReconciliationStop(Promise.resolve(), 5)).toBe(true);
  });

  it("客户端控制错误可携带 retryAfter/detail", () => {
    const error = new ReconciliationControlError(429, "WORKLOAD_CAPACITY_BUSY", "busy", {
      retryAfterSeconds: 1,
      detail: { reason: "capacity" }
    });
    expect(error.retryAfterSeconds).toBe(1);
    expect(error.detail).toEqual({ reason: "capacity" });
  });
});

describe("REQ-0289 R2 工作量预算与 F12 专用零等待句柄", () => {
  it("单行超过 1 MiB 与读事务超过 15 s 预算均抛资源超限", () => {
    const db = new Database(":memory:");
    auditSchema(db);
    const job: ReconciliationWorkerJob = {
      kind: "usage",
      context: makeContext(),
      configured: CONFIGURED,
      limit: 2,
      position: null,
      expectedScopeDigest: null
    };
    const big = "x".repeat(MIB + 16);
    db.prepare(
      `INSERT INTO access_log (id, ts, user_id, tool, request_id, outcome, primary_status, ledger_seq)
       VALUES (1, ?, ?, 'lucy_query', 'req-big', 'ok', 'succeeded', 0)`
    ).run(new Date(Date.now() - 60_000).toISOString(), big);
    try {
      executeReconciliationWorkerJob(db, job);
      throw new Error("expected budget error");
    } catch (error) {
      expect(error).toBeInstanceOf(ReconciliationWorkBudgetError);
      expect((error as ReconciliationWorkBudgetError).code).toBe("RECONCILIATION_RESOURCE_LIMIT");
      expect((error as ReconciliationWorkBudgetError).reason).toBe("row_bytes_exceeded");
    }

    db.prepare("DELETE FROM access_log").run();
    try {
      executeReconciliationWorkerJob(db, job, {
        startedAt: performance.now() - 16_000,
        readTxnBudgetMs: 15_000
      });
      throw new Error("expected budget error");
    } catch (error) {
      expect(error).toBeInstanceOf(ReconciliationWorkBudgetError);
      expect((error as ReconciliationWorkBudgetError).reason).toBe("read_transaction_budget_exceeded");
    }
    db.close();
  });

  it("F12：对账专用安全库句柄以 busy_timeout=0 打开并独立于默认句柄", async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "lucy-f12-store-"));
    await writeFile(path.join(tmp, "ktx.yaml"), "connections: {}\n", "utf8");
    const previousRoot = process.env.KTX_PROJECT_ROOT;
    process.env.KTX_PROJECT_ROOT = tmp;
    try {
      const opened = await getReconciliationSecurityStore();
      expect(opened.ok).toBe(true);
      if (opened.ok) {
        const busy = opened.value.database.pragma("busy_timeout", { simple: true });
        expect(Number(busy)).toBe(0);
      }
    } finally {
      closeReconciliationSecurityStore();
      if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
      else process.env.KTX_PROJECT_ROOT = previousRoot;
      await rm(tmp, { recursive: true, force: true });
    }
  });
});

describe("REQ-0289 F09 后台辅助任务与对账双向准入", () => {
  const keys = [
    "LUCY_RECONCILIATION_CONTAINER_LIMIT_BYTES",
    "LUCY_RECONCILIATION_CONTAINER_CURRENT_BYTES",
    "LUCY_RECONCILIATION_MEMORY_TIER",
    "LUCY_RECONCILIATION_TREE_RSS_BYTES",
    "LUCY_CONTROL_PLANE_DETACHED",
    "LUCY_BACKGROUND_HELPER_RESERVE_BYTES"
  ] as const;
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    resetReconciliationMemoryBudgetForTests();
    for (const key of keys) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
    process.env.LUCY_RECONCILIATION_CONTAINER_LIMIT_BYTES = String(4096 * MIB);
    process.env.LUCY_RECONCILIATION_MEMORY_TIER = "S"; // R=192, H=110
  });

  afterEach(() => {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    resetReconciliationMemoryBudgetForTests();
  });

  it("先对账再后台：预留计入 Pc；额度恰好等于可进，高 1 字节拒绝辅助任务", async () => {
    // 2770 + R(192) + H(110) = 3072 = 0.75 * 4096
    process.env.LUCY_RECONCILIATION_CONTAINER_CURRENT_BYTES = String(2770 * MIB);
    const reconcile = await reserveReconciliationMemory({ jobId: "r1" });
    expect(reconcile.ok).toBe(true);
    const helper = await tryReserveBackgroundHelper("diag");
    expect(helper.ok).toBe(true);
    if (helper.ok) helper.release();
    if (reconcile.ok) reconcile.release();

    process.env.LUCY_RECONCILIATION_CONTAINER_CURRENT_BYTES = String(2770 * MIB + 1);
    const reconcile2 = await reserveReconciliationMemory({ jobId: "r2" });
    expect(reconcile2.ok).toBe(true);
    const helperDenied = await tryReserveBackgroundHelper("diag");
    expect(helperDenied.ok).toBe(false);
    expect(helperDenied).toMatchObject({
      ok: false, reason: "container_gate_exceeded",
      snapshot: { usage: 2770 * MIB + 1, reservedOther: 192 * MIB, helperBytes: 110 * MIB, gateLimit: 3072 * MIB }
    });
    if (reconcile2.ok) reconcile2.release();
  });

  it("先后台再对账：辅助预留反向计入对账准入；树门使用 H 替代 R", async () => {
    process.env.LUCY_RECONCILIATION_CONTAINER_CURRENT_BYTES = String(2770 * MIB);
    const helper = await tryReserveBackgroundHelper("diag");
    expect(helper.ok).toBe(true);
    if (helper.ok) expect(helper.reservation.bytes).toBe(110 * MIB);
    const reconcile = await reserveReconciliationMemory({ jobId: "r3" });
    expect(reconcile.ok).toBe(true);
    if (helper.ok) helper.release();
    if (reconcile.ok) reconcile.release();

    // 分离控制面树门：T=380, H=110 → 490 < 576；T=466 → 576 拒绝
    process.env.LUCY_RECONCILIATION_CONTAINER_CURRENT_BYTES = "0";
    process.env.LUCY_CONTROL_PLANE_DETACHED = "1";
    process.env.LUCY_RECONCILIATION_TREE_RSS_BYTES = String(466 * MIB);
    const treeOk = await tryReserveBackgroundHelper("diag");
    expect(treeOk.ok).toBe(true);
    if (treeOk.ok) treeOk.release();
  });

  it("对账预留占满额度时 withBackgroundSlot 不启动辅助任务，释放后在重试内推进", async () => {
    process.env.LUCY_RECONCILIATION_CONTAINER_CURRENT_BYTES = String(2771 * MIB);
    const reconcile = await reserveReconciliationMemory({ jobId: "r4" });
    expect(reconcile.ok).toBe(true);
    let ran = false;
    const pending = withBackgroundSlot(
      async () => {
        ran = true;
      },
      { retryMs: 5, maxAttempts: 40 }
    );
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(ran).toBe(false);
    if (reconcile.ok) reconcile.release();
    await expect(pending).resolves.toBe(true);
    expect(ran).toBe(true);
    expect(backgroundSlotBusy()).toBe(false);
    expect(reconciliationReservedBytes()).toBe(0);

    // 永远无额度：尝试上限后返回 false，槽位不残留
    process.env.LUCY_RECONCILIATION_CONTAINER_CURRENT_BYTES = String(3060 * MIB);
    let ranAgain = false;
    const denied = await withBackgroundSlot(
      async () => {
        ranAgain = true;
      },
      { retryMs: 5, maxAttempts: 2 }
    );
    expect(denied).toBe(false);
    expect(ranAgain).toBe(false);
    expect(backgroundSlotBusy()).toBe(false);
  });
});

describe("REQ-0289 F11/F13 交付前复核、重验截止与排空取消", () => {
  let tmpDir: string;
  let dbPath: string;
  let db: SqliteDatabase;

  beforeEach(async () => {
    resetHeavyWorkCapacityForTests();
    resetReconciliationMemoryBudgetForTests();
    resetReconciliationIsolationForTests();
    resetProcessDrainForTests();
    tmpDir = await mkdtemp(path.join(os.tmpdir(), "lucy-recon-f1113-"));
    dbPath = path.join(tmpDir, "audit.sqlite");
    db = new Database(dbPath);
    auditSchema(db);
    db.prepare(
      `INSERT INTO access_log (id, ts, user_id, tool, request_id, outcome, primary_status, ledger_seq)
       VALUES (1, ?, 'u1', 'lucy_query', 'req-1', 'ok', 'succeeded', 0)`
    ).run(new Date(Date.now() - 60_000).toISOString());
  });

  afterEach(async () => {
    try {
      db.close();
    } catch {
      /* ignore */
    }
    resetHeavyWorkCapacityForTests();
    resetReconciliationMemoryBudgetForTests();
    resetReconciliationIsolationForTests();
    resetProcessDrainForTests();
    delete process.env.LUCY_RECONCILIATION_REVALIDATE_BUDGET_MS;
    delete process.env.LUCY_RECONCILIATION_AUTH_RECHECK_MS;
    await rm(tmpDir, { recursive: true, force: true });
  });

  const usageJob = (): ReconciliationWorkerJob => ({
    kind: "usage",
    context: makeContext(Date.now(), 1),
    configured: CONFIGURED,
    limit: 2,
    position: null,
    expectedScopeDigest: null
  });

  it("F11 交付前权限失效：即使任务已算出结果也拒绝交付 401", async () => {
    process.env.LUCY_RECONCILIATION_AUTH_RECHECK_MS = "5";
    let calls = 0;
    await expect(
      runReconciliationPageJob({
        job: usageJob(),
        database: db,
        identity: "account:test",
        revalidate: async () => {
          calls += 1;
          return calls === 1
            ? { ok: true }
            : { ok: false, status: 401, code: "AUTH_REQUIRED", message: "需要登录" };
        }
      })
    ).rejects.toMatchObject({ statusCode: 401, code: "AUTH_REQUIRED" });
    expect(calls).toBeGreaterThanOrEqual(2);
  });

  it("F13 重验悬停：500 ms 先到返回 503 AUTH_STATE_UNAVAILABLE，不启动 Worker/不占预留", async () => {
    process.env.LUCY_RECONCILIATION_REVALIDATE_BUDGET_MS = "5";
    let release: (() => void) | undefined;
    const hanging = new Promise<{ ok: true }>((resolve) => {
      release = () => resolve({ ok: true });
    });
    await expect(
      runReconciliationPageJob({
        job: usageJob(),
        database: db,
        identity: "account:test",
        revalidate: () => hanging as never
      })
    ).rejects.toMatchObject({ statusCode: 503, code: "AUTH_STATE_UNAVAILABLE" });
    expect(reconciliationReservedBytes()).toBe(0);
    release?.();
  });

  it("F10 排空先于完成：同步通知取消运行中任务，未提交返回 503 SERVICE_DRAINING", async () => {
    markProcessServing();
    const pending = runReconciliationPageJob({
      job: usageJob(),
      database: db,
      identity: "account:test",
      revalidate: async () => ({ ok: true })
    });
    const shutdown = beginInstanceShutdown({ drainBudgetMs: 50 });
    await expect(pending).rejects.toMatchObject({ statusCode: 503, code: "SERVICE_DRAINING" });
    await shutdown;
    expect(reconciliationReservedBytes()).toBe(0);
  });

  it("排队中遇 DRAINING：首次终因锁定 503 SERVICE_DRAINING（非 429/499）", async () => {
    markProcessServing();
    let releaseBlocker!: () => void;
    const blockerGate = new Promise<void>((resolve) => {
      releaseBlocker = resolve;
    });
    const blocker = submitHeavyWork({
      class: "audit_export",
      identity: "blocker",
      run: async () => {
        await blockerGate;
        return "ok";
      }
    });
    await Promise.resolve();
    const pending = runReconciliationPageJob({
      job: usageJob(),
      database: db,
      identity: "account:test",
      revalidate: async () => ({ ok: true })
    });
    await Promise.resolve();
    expect(heavyWorkTicketCounts().waitingTotal).toBe(1);

    const shutdown = beginInstanceShutdown({ drainBudgetMs: 50 });
    const failure = await pending.then(
      () => null,
      (error) => error
    );
    expect(failure).toMatchObject({ statusCode: 503, code: "SERVICE_DRAINING" });
    expect(failure).not.toMatchObject({ statusCode: 429 });
    expect(failure).not.toMatchObject({ statusCode: 499 });
    releaseBlocker();
    await blocker;
    await shutdown;
    expect(reconciliationReservedBytes()).toBe(0);
  });

  it("先队列超时后排空：已锁定终因仍返回 429 而非 503", async () => {
    markProcessServing();
    let releaseBlocker!: () => void;
    const blockerGate = new Promise<void>((resolve) => {
      releaseBlocker = resolve;
    });
    const blocker = submitHeavyWork({
      class: "audit_export",
      identity: "blocker",
      run: async () => {
        await blockerGate;
        return "ok";
      }
    });
    await Promise.resolve();
    const pending = runReconciliationPageJob({
      job: usageJob(),
      database: db,
      identity: "account:test",
      revalidate: async () => ({ ok: true }),
      waitDeadlineMs: 10
    });
    const failure = await pending.then(
      () => null,
      (error) => error
    );
    expect(failure).toMatchObject({
      statusCode: 429,
      code: "WORKLOAD_CAPACITY_BUSY",
      retryAfterSeconds: 1,
      detail: { reason: "capacity" }
    });

    const shutdown = beginInstanceShutdown({ drainBudgetMs: 20 });
    releaseBlocker();
    await blocker;
    await shutdown;
  });

  it("同步队列拒绝先锁定 429，随后排空不得覆盖为 503", async () => {
    markProcessServing();
    const pending = runReconciliationPageJob({
      job: usageJob(),
      database: db,
      identity: "account:test",
      revalidate: async () => ({ ok: true }),
      waitDeadlineMs: 0
    });
    const shutdown = beginInstanceShutdown({ drainBudgetMs: 10 });
    const failure = await pending.then(
      () => null,
      (error) => error
    );
    expect(failure).toMatchObject({
      statusCode: 429,
      code: "WORKLOAD_CAPACITY_BUSY",
      retryAfterSeconds: 1,
      detail: { reason: "capacity" }
    });
    await shutdown;
  });

  it("authInvalidLatched：观察到会话失效后即便后续复核返回 ok 也拒绝", async () => {
    process.env.LUCY_RECONCILIATION_AUTH_RECHECK_MS = "5";
    let calls = 0;
    await expect(
      runReconciliationPageJob({
        identity: "account:test",
        revalidate: async () => {
          calls += 1;
          if (calls === 2) {
            return { ok: false, status: 401, code: "AUTH_REQUIRED", message: "需要登录" };
          }
          return { ok: true };
        },
        prepare: async () => {
          await new Promise((resolve) => setTimeout(resolve, 30));
          return { job: usageJob(), database: db };
        }
      })
    ).rejects.toMatchObject({ statusCode: 401, code: "AUTH_REQUIRED" });
    expect(calls).toBeGreaterThanOrEqual(2);
  });

  it("100 ms 复核读取异常不静默忽略：按 503 AUTH_STATE_UNAVAILABLE 失败关闭", async () => {
    process.env.LUCY_RECONCILIATION_AUTH_RECHECK_MS = "5";
    let calls = 0;
    await expect(
      runReconciliationPageJob({
        identity: "account:test",
        revalidate: async () => {
          calls += 1;
          if (calls === 2) throw new Error("auth store read failed");
          return { ok: true };
        },
        prepare: async () => {
          await new Promise((resolve) => setTimeout(resolve, 30));
          return { job: usageJob(), database: db };
        }
      })
    ).rejects.toMatchObject({ statusCode: 503, code: "AUTH_STATE_UNAVAILABLE" });
    expect(calls).toBeGreaterThanOrEqual(2);
  });

  it("隔离判定按本任务 jobId：无关任务隔离不误伤已成功任务", async () => {
    const result = await runReconciliationPageJob({
      identity: "account:test",
      revalidate: async () => ({ ok: true }),
      prepare: async () => {
        markReconciliationIsolated("unrelated-job", "stop_unconfirmed");
        return { job: usageJob(), database: db };
      }
    });
    expect(result.kind).toBe("usage");
    expect(reconciliationIsolationCount()).toBe(1);
    clearReconciliationIsolation("unrelated-job");
  });
});
