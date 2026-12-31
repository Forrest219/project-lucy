/**
 * REQ-0375 v0.7 B3 — 作者请求预算（排队 2s / 执行 5s / 总 8s，直接预览 3s）。
 *
 * 覆盖：
 * - 默认限额与既有环境变量调低能力；
 * - 单调时钟下的精确边界（等于限额可通过，超一毫秒超时）；
 * - 多目标累计排队/执行/总预算，逐目标扣减不重置；
 * - 重叠作业分别计费与派发闸门；
 * - 执行池共用预算的真实计时扣减、超时与恢复；
 * - 准备入口在测试替身（不回报阶段明细的 runAuthor）下仍触发累计时限、无晚派发、无候选、可恢复。
 */

import { resolveSemanticInstanceId } from "../../semantic-instance.js";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { OpsGrant } from "../ops-grants.js";
import type { OpsToolInvocation } from "../ops-tools.js";

const mocks = vi.hoisted(() => ({
  runAuthor: vi.fn(),
  actualRunAuthor: null as
    | null
    | ((input: unknown, signal?: AbortSignal, budget?: unknown) => Promise<unknown>),
  writeAuthorAudit: vi.fn(),
  hasAuthorAudit: vi.fn(),
  getOpsDatabase: vi.fn()
}));

function stableStringifyForMock(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringifyForMock).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringifyForMock(record[key])}`).join(",")}}`;
}

vi.mock("../authoring-engine.js", () => ({
  executeAuthoring: vi.fn(),
  authorRevision: () => "20261229.8",
  rulesDigest: () => "rules-digest-1"
}));

vi.mock("../authoring-pool.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../authoring-pool.js")>();
  mocks.actualRunAuthor = actual.runAuthor as unknown as typeof mocks.actualRunAuthor;
  return {
    ...actual,
    runAuthor: (...args: unknown[]) => mocks.runAuthor(...args)
  };
});

vi.mock("../authoring-audit.js", () => ({
  writeAuthorAudit: (...args: unknown[]) => mocks.writeAuthorAudit(...args),
  hasAuthorAudit: (...args: unknown[]) => mocks.hasAuthorAudit(...args)
}));

vi.mock("../ops-idempotency.js", () => ({
  getOpsDatabase: (...args: unknown[]) => mocks.getOpsDatabase(...args),
  stableStringify: (value: unknown) => stableStringifyForMock(value)
}));

import {
  AUTHORING_PREPARE_EXEC_TIMEOUT_MS,
  AUTHORING_PREPARE_QUEUE_TIMEOUT_MS,
  AUTHORING_PREPARE_TOTAL_BUDGET_MS,
  AUTHORING_PREVIEW_TIMEOUT_MS,
  AuthoringBudget,
  resolveAuthoringTimeouts
} from "../authoring-budget.js";
import {
  resetAuthoringPoolForTests,
  setAuthoringEngineModuleForTests
} from "../authoring-pool.js";
import { invokeConfigPrepare } from "../authoring-prepare.js";

function makeClock(start = 1_000) {
  let current = start;
  return {
    now: () => current,
    advance: (ms: number) => {
      current += ms;
    }
  };
}

const DEFAULT_LIMITS = { queueMs: 2_000, execMs: 5_000, totalMs: 8_000 };

describe("authoring-budget 限额与环境", () => {
  it("冻结 Spec 默认值：排队 2,000、执行 5,000、总 8,000、直接预览 3,000 ms", () => {
    expect(AUTHORING_PREPARE_QUEUE_TIMEOUT_MS).toBe(2_000);
    expect(AUTHORING_PREPARE_EXEC_TIMEOUT_MS).toBe(5_000);
    expect(AUTHORING_PREPARE_TOTAL_BUDGET_MS).toBe(8_000);
    expect(AUTHORING_PREVIEW_TIMEOUT_MS).toBe(3_000);
    expect(resolveAuthoringTimeouts(false)).toEqual({
      queueMs: 2_000,
      execMs: 5_000,
      totalMs: 8_000
    });
    expect(resolveAuthoringTimeouts(true)).toEqual({
      queueMs: 2_000,
      execMs: 3_000,
      totalMs: 3_000
    });
  });

  it("保留环境变量调低能力（正整数生效，非法或空值回落默认）", () => {
    vi.stubEnv("LUCY_AUTHORING_QUEUE_TIMEOUT_MS", "1200");
    vi.stubEnv("LUCY_AUTHORING_EXEC_TIMEOUT_MS", "3000");
    vi.stubEnv("LUCY_AUTHORING_TOTAL_TIMEOUT_MS", "7000");
    expect(resolveAuthoringTimeouts(false)).toEqual({
      queueMs: 1200,
      execMs: 3000,
      totalMs: 7000
    });
    // 直接预览：预览专属变量优先于通用执行变量，总预算默认仍为 3,000。
    vi.stubEnv("LUCY_AUTHORING_PREVIEW_TIMEOUT_MS", "1500");
    expect(resolveAuthoringTimeouts(true)).toEqual({
      queueMs: 1200,
      execMs: 1500,
      totalMs: 3000
    });

    vi.stubEnv("LUCY_AUTHORING_QUEUE_TIMEOUT_MS", "0");
    vi.stubEnv("LUCY_AUTHORING_EXEC_TIMEOUT_MS", "not-a-number");
    vi.stubEnv("LUCY_AUTHORING_TOTAL_TIMEOUT_MS", "");
    expect(resolveAuthoringTimeouts(false)).toEqual({
      queueMs: 2_000,
      execMs: 5_000,
      totalMs: 8_000
    });
  });
});

describe("authoring-budget 单调计时与边界", () => {
  it("从建立时刻起按注入的单调时钟计时，不依赖墙钟", () => {
    const clock = makeClock(10_000);
    const budget = new AuthoringBudget(DEFAULT_LIMITS, { now: clock.now });
    expect(budget.elapsedMs()).toBe(0);
    expect(budget.snapshot()).toMatchObject({
      queueMs: 0,
      execMs: 0,
      elapsedMs: 0,
      remainingQueueMs: 2_000,
      remainingExecMs: 5_000,
      remainingTotalMs: 8_000
    });
    clock.advance(250);
    expect(budget.elapsedMs()).toBe(250);
    expect(budget.remainingTotalMs()).toBe(7_750);
  });

  it("排队 2000 可通过、2001 超限；耗尽后闸门关闭", () => {
    const exactClock = makeClock();
    const exact = new AuthoringBudget(DEFAULT_LIMITS, { now: exactClock.now });
    expect(exact.canDispatch()).toBe(true);
    const phase = exact.beginQueue();
    exactClock.advance(2_000);
    exact.endPhase(phase);
    expect(exact.queueChargedMs()).toBe(2_000);
    expect(exact.exceeded()).toBeNull();
    expect(exact.remainingQueueMs()).toBe(0);
    expect(exact.canDispatch()).toBe(false);

    const overClock = makeClock();
    const over = new AuthoringBudget(DEFAULT_LIMITS, { now: overClock.now });
    const overPhase = over.beginQueue();
    overClock.advance(2_001);
    over.endPhase(overPhase);
    expect(over.queueChargedMs()).toBe(2_001);
    expect(over.exceeded()).toBe("queue");
    expect(over.canDispatch()).toBe(false);
  });

  it("执行 5000 可通过、5001 超限", () => {
    const exactClock = makeClock();
    const exact = new AuthoringBudget(DEFAULT_LIMITS, { now: exactClock.now });
    const exactPhase = exact.beginExec();
    exactClock.advance(5_000);
    exact.endPhase(exactPhase);
    expect(exact.execChargedMs()).toBe(5_000);
    expect(exact.exceeded()).toBeNull();
    expect(exact.canDispatch()).toBe(false);

    const overClock = makeClock();
    const over = new AuthoringBudget(DEFAULT_LIMITS, { now: overClock.now });
    const overPhase = over.beginExec();
    overClock.advance(5_001);
    over.endPhase(overPhase);
    expect(over.exceeded()).toBe("exec");
    expect(over.canDispatch()).toBe(false);
  });

  it("总预算 8000 可通过、8001 超限（含无阶段计时开销）", () => {
    const exactClock = makeClock();
    const exact = new AuthoringBudget(DEFAULT_LIMITS, { now: exactClock.now });
    // 模拟校验与取原件等非阶段开销。
    exactClock.advance(8_000);
    expect(exact.elapsedMs()).toBe(8_000);
    expect(exact.exceeded()).toBeNull();

    const overClock = makeClock();
    const over = new AuthoringBudget(DEFAULT_LIMITS, { now: overClock.now });
    overClock.advance(8_001);
    expect(over.exceeded()).toBe("total");
    expect(over.canDispatch()).toBe(false);
    expect(over.remainingTotalMs()).toBe(0);
  });

  it("多目标累计排队与执行逐目标扣减，不重置", () => {
    const clock = makeClock(0);
    const budget = new AuthoringBudget(DEFAULT_LIMITS, { now: clock.now });

    // 目标 1：排队 1200 + 执行 3000。
    const q1 = budget.beginQueue();
    clock.advance(1_200);
    const e1 = budget.beginExec(q1);
    clock.advance(3_000);
    budget.endPhase(e1);
    expect(budget.snapshot()).toMatchObject({
      queueMs: 1_200,
      execMs: 3_000,
      elapsedMs: 4_200,
      remainingQueueMs: 800,
      remainingExecMs: 2_000,
      remainingTotalMs: 3_800
    });
    expect(budget.exceeded()).toBeNull();
    expect(budget.canDispatch()).toBe(true);
    // 每次派发取剩余执行与剩余总预算的较小者。
    expect(budget.dispatchBudgetMs()).toBe(2_000);
    expect(budget.queueBudgetMs()).toBe(800);

    // 目标 2：排队恰好用尽剩余 800，执行 1900（累计执行 4900 ≤ 5000）。
    const q2 = budget.beginQueue();
    clock.advance(800);
    const e2 = budget.beginExec(q2);
    clock.advance(1_900);
    budget.endPhase(e2);
    expect(budget.snapshot()).toMatchObject({
      queueMs: 2_000,
      execMs: 4_900,
      elapsedMs: 6_900,
      remainingQueueMs: 0,
      remainingExecMs: 100,
      remainingTotalMs: 1_100
    });
    expect(budget.exceeded()).toBeNull();
    expect(budget.canDispatch()).toBe(false);

    // 目标 3：再执行 101 ms 即累计执行 5001 超限。
    const e3 = budget.beginExec();
    clock.advance(101);
    budget.endPhase(e3);
    expect(budget.execChargedMs()).toBe(5_001);
    expect(budget.exceeded()).toBe("exec");
  });

  it("多目标累计排队超限与累计总预算超限分别判定", () => {
    const queueClock = makeClock(0);
    const queueBudget = new AuthoringBudget(DEFAULT_LIMITS, { now: queueClock.now });
    const q1 = queueBudget.beginQueue();
    queueClock.advance(1_200);
    const e1 = queueBudget.beginExec(q1);
    queueClock.advance(100);
    queueBudget.endPhase(e1);
    const q2 = queueBudget.beginQueue();
    queueClock.advance(801);
    queueBudget.endPhase(q2);
    expect(queueBudget.queueChargedMs()).toBe(2_001);
    expect(queueBudget.exceeded()).toBe("queue");

    const totalClock = makeClock(0);
    const totalBudget = new AuthoringBudget(DEFAULT_LIMITS, { now: totalClock.now });
    const tq1 = totalBudget.beginQueue();
    totalClock.advance(1_200);
    const te1 = totalBudget.beginExec(tq1);
    totalClock.advance(3_000);
    totalBudget.endPhase(te1);
    // 目标间校验/取原件开销累计计入总预算。
    totalClock.advance(3_800);
    expect(totalBudget.elapsedMs()).toBe(8_000);
    expect(totalBudget.exceeded()).toBeNull();
    totalClock.advance(1);
    expect(totalBudget.exceeded()).toBe("total");
  });

  it("重叠作业分别计费：并发排队与并发执行各自累计", () => {
    const clock = makeClock(0);
    const budget = new AuthoringBudget(DEFAULT_LIMITS, { now: clock.now });
    const qa = budget.beginQueue();
    const qb = budget.beginQueue();
    clock.advance(500);
    expect(budget.queueChargedMs()).toBe(1_000);
    budget.endPhase(qa);
    budget.endPhase(qb);
    expect(budget.queueChargedMs()).toBe(1_000);

    const ea = budget.beginExec();
    const eb = budget.beginExec();
    clock.advance(700);
    expect(budget.execChargedMs()).toBe(1_400);
    budget.endPhase(ea);
    budget.endPhase(eb);
    expect(budget.execChargedMs()).toBe(1_400);
  });

  it("dispose 结算遗留阶段；超时后新预算（恢复）可正常派发", () => {
    const clock = makeClock(0);
    const expired = new AuthoringBudget(DEFAULT_LIMITS, { now: clock.now });
    expired.beginExec();
    clock.advance(5_001);
    expect(expired.exceeded()).toBe("exec");
    expired.dispose();
    expect(expired.execChargedMs()).toBe(5_001);
    // dispose 只结算已计时阶段，不改变超限结论。
    expect(expired.exceeded()).toBe("exec");

    const freshClock = makeClock(0);
    const fresh = new AuthoringBudget(DEFAULT_LIMITS, { now: freshClock.now });
    expect(fresh.canDispatch()).toBe(true);
    expect(fresh.exceeded()).toBeNull();
    const phase = fresh.beginExec();
    freshClock.advance(100);
    fresh.endPhase(phase);
    expect(fresh.snapshot()).toMatchObject({ execMs: 100, elapsedMs: 100 });
  });
});

// ─── 执行池共用预算（真实 worker 与夹具引擎）──────────────────────────────────

describe("authoring-pool 共享预算", () => {
  beforeEach(async () => {
    await resetAuthoringPoolForTests();
    setAuthoringEngineModuleForTests(
      new URL("./fixtures/authoring-engine-fixture.ts", import.meta.url).href
    );
  });

  afterEach(async () => {
    await resetAuthoringPoolForTests();
    vi.unstubAllEnvs();
  });

  it("两个目标累计执行超限：第二目标超时，新预算恢复后可再次完成", async () => {
    vi.stubEnv("LUCY_AUTHORING_EXEC_TIMEOUT_MS", "3000");
    const limits = resolveAuthoringTimeouts(false);
    expect(limits).toEqual({ queueMs: 2_000, execMs: 3_000, totalMs: 8_000 });
    const run = mocks.actualRunAuthor!;
    const budget = new AuthoringBudget(limits);

    const input = (order: number, ms: number) =>
      ({
        intent: "create",
        target: { kind: "semantic" },
        materials: { mode: "delay", ms, order },
        preview: false
      }) as Parameters<typeof run>[0];

    const first = (await run(input(1, 700), undefined, budget)) as Record<string, unknown>;
    expect(first.status).toBe("ready");
    const execAfterFirst = budget.execChargedMs();
    expect(execAfterFirst).toBeGreaterThan(0);
    expect(execAfterFirst).toBeLessThan(3_000);

    await expect(run(input(2, 3_000), undefined, budget)).rejects.toMatchObject({
      code: "ops_authoring_timeout",
      retryable: true
    });
    expect(budget.exceeded()).toBe("exec");
    expect(budget.canDispatch()).toBe(false);

    // 恢复：新请求使用独立预算，同一池仍可完成。
    const recoveredBudget = new AuthoringBudget(resolveAuthoringTimeouts(false));
    const recovered = (await run(input(3, 0), undefined, recoveredBudget)) as Record<string, unknown>;
    expect(recovered.status).toBe("ready");
    expect(recoveredBudget.exceeded()).toBeNull();
  }, 15_000);
});

// ─── 准备入口：测试替身仍触发累计时限 ─────────────────────────────────────────

describe("authoring-prepare 累计时限（测试替身不改 runAuthor 前两参）", () => {
  const KTX_FIXTURE = `connections:
  shop:
    driver: duckdb
    schemas: [sales]
    enabled_tables: [sales.orders, sales.refunds]
`;
  let fixtureRoot = "";

  function semanticWriteGrant(): OpsGrant {
    return {
      tools: ["lucy_ops_source_import"],
      asset_kinds: ["semantic"],
      connections: ["shop"]
    };
  }

  function passedStep() {
    return {
      step_id: "semantic_author",
      rules_digest: "rules-digest-1",
      result: "passed",
      checks_applied: 2,
      findings_count: 0,
      duration_ms: 1
    };
  }

  function readyEngineResult() {
    return {
      status: "ready",
      candidate: { metrics: [{ name: "sales_amount" }] },
      changes: [],
      findings: [],
      next_step: { action: "preview", tool: "gov_source_semantic_apply" },
      authoring: {
        steps: [passedStep()],
        candidate_digest: "engine-digest-1",
        findings_total: 0
      }
    };
  }

  const TARGETS = [
    { kind: "semantic", connection_id: "shop", schema: "sales", table: "orders" },
    { kind: "semantic", connection_id: "shop", schema: "sales", table: "refunds" }
  ];
  const MATERIALS = {
    columns: [{ name: "paid_cents", type: "integer", description: "实收金额（分）" }],
    grain: "一行一单",
    source: "用户提供"
  };

  function makeInvocation(
    args: Record<string, unknown>,
    grants: readonly OpsGrant[]
  ): OpsToolInvocation {
    return {
      toolName: "gov_config_prepare",
      args,
      userId: "user-a",
      projectRoot: fixtureRoot,
      authority: {
        authoringGeneration: () => "v1+gen-test",
        authenticateToken: async () => null,
        governanceSnapshot: async () => ({ users: [], roles: {} }),
        resolveActor: async () => ({
          ok: true as const,
          context: { actor: "user-a", delegatedFrom: null, grants: [...grants] }
        })
      }
    } as OpsToolInvocation;
  }

  beforeAll(async () => {
    fixtureRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-authoring-budget-"));
    await resolveSemanticInstanceId(fixtureRoot);
    await writeFile(path.join(fixtureRoot, "ktx.yaml"), KTX_FIXTURE, "utf8");
    const schemaDir = path.join(fixtureRoot, "config", "semantic-layer", "shop", "_schema");
    await mkdir(schemaDir, { recursive: true });
    await writeFile(path.join(schemaDir, "sales.yaml"), "tables: {}\n", "utf8");
  });

  afterAll(async () => {
    await rm(fixtureRoot, { recursive: true, force: true });
  });

  beforeEach(() => {
    mocks.runAuthor.mockReset();
    mocks.runAuthor.mockResolvedValue(readyEngineResult());
    mocks.writeAuthorAudit.mockReset();
    mocks.hasAuthorAudit.mockReset();
    mocks.getOpsDatabase.mockReset();
    mocks.getOpsDatabase.mockResolvedValue({ transaction: (fn: () => void) => fn });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("两个目标单项未超而累计执行超限：第二目标超时且无候选，新请求恢复", async () => {
    vi.stubEnv("LUCY_AUTHORING_EXEC_TIMEOUT_MS", "800");
    mocks.runAuthor.mockImplementation(async () => {
      await wait(500);
      return readyEngineResult();
    });

    const reply = await invokeConfigPrepare(
      makeInvocation({ intent: "create", targets: TARGETS, materials: MATERIALS }, [semanticWriteGrant()]),
      [semanticWriteGrant()]
    );
    expect(reply.ok).toBe(true);
    if (!reply.ok) return;
    const data = reply.data as { status: string; targets: Array<Record<string, unknown>> };
    expect(data.status).toBe("unavailable");
    expect(data.targets[0]!.status).toBe("unavailable");
    expect(data.targets[0]!.candidate).toBeUndefined();
    expect(data.targets[1]!.status).toBe("unavailable");
    expect(data.targets[1]!.candidate).toBeUndefined();
    expect(data.targets[1]!.next_step).toEqual({ action: "retry" });
    expect(data.targets[1]!.error).toEqual({ code: "ops_authoring_timeout", retryable: true });

    // runAuthor 前两参保持原样，第三参为同一请求预算实例。
    expect(mocks.runAuthor).toHaveBeenCalledTimes(2);
    const firstCall = mocks.runAuthor.mock.calls[0]!;
    const secondCall = mocks.runAuthor.mock.calls[1]!;
    expect(firstCall[2]).toBeInstanceOf(AuthoringBudget);
    expect(firstCall[2]).toBe(secondCall[2]);

    // 审计：超时目标记失败分类，不出现成功行。
    const rows = mocks.writeAuthorAudit.mock.calls.map((call) => call[1] as Record<string, unknown>);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ status: "unavailable", candidate_digest: "", failure_category: "ops_authoring_timeout" });
    expect(rows[1]).toMatchObject({
      status: "unavailable",
      failure_category: "ops_authoring_timeout"
    });

    // 恢复：修正后同请求重新调用（新预算）全部就绪。
    mocks.runAuthor.mockReset();
    mocks.runAuthor.mockResolvedValue(readyEngineResult());
    const recovered = await invokeConfigPrepare(
      makeInvocation({ intent: "create", targets: TARGETS, materials: MATERIALS }, [semanticWriteGrant()]),
      [semanticWriteGrant()]
    );
    expect(recovered).toMatchObject({
      ok: true,
      data: { status: "ready", partial: false }
    });
    if (recovered.ok) {
      const recoveredTargets = (recovered.data as { targets: Array<Record<string, unknown>> }).targets;
      expect(recoveredTargets.map((item) => item.status)).toEqual(["ready", "ready"]);
    }
  });

  it("超时后不再派发后续目标，全部无候选且可重试", async () => {
    vi.stubEnv("LUCY_AUTHORING_EXEC_TIMEOUT_MS", "200");
    let observedSignal: AbortSignal | undefined;
    mocks.runAuthor.mockImplementation(async (_input: unknown, signal?: AbortSignal) => {
      observedSignal = signal;
      await wait(400);
      return readyEngineResult();
    });
    const threeTargets = [
      ...TARGETS,
      { kind: "semantic", connection_id: "shop", schema: "sales", table: "payments" }
    ];
    const reply = await invokeConfigPrepare(
      makeInvocation(
        { intent: "create", targets: threeTargets, materials: MATERIALS },
        [semanticWriteGrant()]
      ),
      [semanticWriteGrant()]
    );
    expect(reply.ok).toBe(true);
    if (!reply.ok) return;
    const data = reply.data as { targets: Array<Record<string, unknown>> };
    expect(mocks.runAuthor).toHaveBeenCalledTimes(1);
    expect(observedSignal?.aborted).toBe(true);
    for (const target of data.targets) {
      expect(target.status).toBe("unavailable");
      expect(target.candidate).toBeUndefined();
      expect(target.error).toEqual({ code: "ops_authoring_timeout", retryable: true });
      expect(target.next_step).toEqual({ action: "retry" });
    }
    const rows = mocks.writeAuthorAudit.mock.calls.map((call) => call[1] as Record<string, unknown>);
    expect(rows).toHaveLength(1);
    expect(rows.every((row) => row.status === "unavailable")).toBe(true);
    expect(rows.every((row) => row.failure_category === "ops_authoring_timeout")).toBe(true);
  });
});
