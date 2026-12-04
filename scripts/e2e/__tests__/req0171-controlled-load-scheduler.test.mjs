/**
 * REQ-0171 T01 — 受控负载调度器测试（假时钟 + stub journey，无真实网络）。
 *
 * 覆盖：确定性计划（seed ⇒ 相位/抖动，逐 Agent 节奏，逻辑 ID 在配对间固定）、
 * 有界车道顺延／开放到达重叠、本地产生漏发、按首次计划到达归窗、原截止内
 * 排空、重试绝不重复计数、全名目计数与观测在途、分车道 P95/P99。
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { ABSOLUTE_BUDGETS } from "../lib/mcp-inquiry-performance.mjs";
import {
  DEFAULT_CYCLE_MS,
  HANG_LIMIT_MS,
  buildLoadPlan,
  classifyInquiry,
  evaluateAbsoluteGate,
  runLoadPlan,
  summarizeRun
} from "../lib/req0171-controlled-load.mjs";

const FIXED_WALL_MS = 1_765_000_000_000;

const SIMPLE_CASE = Object.freeze({
  caseId: "QB-BIZ-01",
  ownerBudgetClass: "simple-metric",
  controls: { begin: "查询 superstore_orders 订单数与销售总额", query: { connectionId: "demo-mysql", measures: ["superstore_orders.order_count"], filters: [] } },
  oracle: { kind: "exact", ref: "baseline:demo-mysql.superstore_orders.gold", expect: { order_count: 1000 } }
});
const COMPLEX_CASE = Object.freeze({
  caseId: "QB-JOIN-01",
  ownerBudgetClass: "multi-source-join",
  controls: { begin: "按区域统计销售额与负责人", query: { connectionId: "demo-mysql", measures: ["superstore_orders.total_sales"], dimensions: [{ field: "superstore_orders.region" }] } },
  oracle: { kind: "independent-query", ref: "sql:demo-mysql.superstore_orders_people_by_region" }
});

function makeIdentities(count, prefix = "uat_load_") {
  return Array.from({ length: count }, (_, index) => ({
    identityId: `${prefix}${String(index).padStart(3, "0")}`,
    roleClass: "read_only"
  }));
}

function makePlan(overrides = {}) {
  const tier = overrides.tier ?? "c20";
  const agents = { c20: 20, c35: 35, c50: 50, e200: 200, e300: 300, e500: 500 }[overrides.tier ?? "c20"];
  return buildLoadPlan({
    tier,
    seed: 171,
    identities: makeIdentities(agents),
    cases: [SIMPLE_CASE],
    windowSeconds: 120,
    ...overrides
  });
}

/**
 * 确定性假时钟世界：sleep 只登记定时器，不推进时间；driverSleep 先让刚派发
 * 的 executor 微任务登记其定时器，再把时间推进到「最早的待办事件」（可能是
 * 一笔旅程的结算点），保证并发 journey 的相对时序与真实事件循环一致。
 * 定时器可取消：竞速失败方被 cancel 后从队列摘除，不留孤儿定时器，假时钟
 * 永远按最早存活事件逐步推进（与单调时钟的赛跑无歧义、可复现）。
 */
function createFakeWorld(startMs = 0) {
  let now = startMs;
  let seq = 0;
  const timers = [];
  const fireAt = (target) => {
    now = Math.max(now, target);
    timers.sort((a, b) => a.at - b.at || a.seq - b.seq);
    while (timers.length && timers[0].at <= now) {
      const entry = timers.shift();
      if (!entry.cancelled) entry.resolve();
    }
  };
  const sleepCancellable = (ms) => {
    const at = now + Math.max(0, ms);
    let resolvePromise;
    const promise = new Promise((resolve) => { resolvePromise = resolve; });
    seq += 1;
    const entry = { at, seq, resolve: resolvePromise, cancelled: false };
    timers.push(entry);
    return {
      promise,
      cancel: () => {
        entry.cancelled = true;
        const position = timers.indexOf(entry);
        if (position >= 0) timers.splice(position, 1);
      }
    };
  };
  const sleep = (ms) => sleepCancellable(ms).promise;
  sleep.cancellable = sleepCancellable;
  const driverSleepCancellable = (ms) => {
    const own = sleepCancellable(ms);
    const promise = (async () => {
      await Promise.resolve();
      await Promise.resolve();
      timers.sort((a, b) => a.at - b.at || a.seq - b.seq);
      if (timers.length > 0) fireAt(timers[0].at);
      return own.promise;
    })();
    return { promise, cancel: own.cancel };
  };
  const driverSleep = (ms) => driverSleepCancellable(ms).promise;
  driverSleep.cancellable = driverSleepCancellable;
  return { now: () => now, sleep, driverSleep, pendingTimers: () => timers.length };
}

function correctJourney({ journeyMs = 1000, initializeRttMs = 80 } = {}) {
  return {
    scenarioId: "SC09_C20_SIMPLE",
    outcome: "correct",
    correctness: "correct",
    errorClass: null,
    errorMessage: null,
    timeoutMs: null,
    journeyMs,
    mcpJourneyMs: journeyMs,
    initializeRttMs,
    firstCorrectResultMs: journeyMs,
    oracle: { status: "matched", reason: null, ref: SIMPLE_CASE.oracle.ref, details: {} },
    stages: [],
    mcpCalls: [],
    traceId: "trace-stub",
    rpcRequestId: "rpc-stub"
  };
}

async function runWithWorld(plan, executorFactory, { sleepWrapper = null } = {}) {
  const world = createFakeWorld();
  const executor = executorFactory(world);
  const result = await runLoadPlan({
    plan,
    journeyExecutor: executor,
    now: world.now,
    wallNow: () => FIXED_WALL_MS,
    sleep: sleepWrapper ? sleepWrapper(world.driverSleep) : world.driverSleep
  });
  return { ...result, world };
}

describe("buildLoadPlan — 确定性计划", () => {
  test("同一配置产出逐字节相同的到达计划与 digest（健康／故障配对可比）", () => {
    const a = makePlan();
    const b = makePlan();
    assert.equal(a.scheduleDigest, b.scheduleDigest);
    assert.deepEqual(a.arrivals, b.arrivals);
    assert.equal(a.identitySetDigest, b.identitySetDigest);
    assert.equal(a.casesDigest, b.casesDigest);
  });

  test("seed 决定相位：不同 seed 偏移不同，逻辑 ID 集合不变", () => {
    const a = makePlan({ seed: 171 });
    const b = makePlan({ seed: 172 });
    assert.notEqual(a.scheduleDigest, b.scheduleDigest);
    // 逻辑 ID 集合不随 seed 变化（seed 只动相位/抖动，身份×周期网格不变）；
    // arrivals 按计划到达时刻排序，相位不同 ⇒ 数组次序不同，故按集合比较。
    assert.deepEqual(
      [...a.arrivals.map((x) => x.inquiryId)].sort(),
      [...b.arrivals.map((x) => x.inquiryId)].sort()
    );
    assert.notDeepEqual(a.arrivals.map((x) => x.plannedOffsetMs), b.arrivals.map((x) => x.plannedOffsetMs));
  });

  test("逐 Agent 节奏保持 cycleMs；相位在 [0, cycle) 内", () => {
    const plan = makePlan({ windowSeconds: 300 });
    const sampleCount = { simple: 0 };
    for (const arrival of plan.arrivals) sampleCount[arrival.budgetClass] = (sampleCount[arrival.budgetClass] ?? 0) + 1;
    for (let i = 0; i < plan.agentCount; i += 1) {
      const own = plan.arrivals.filter((a) => a.identityIndex === i).sort((x, y) => x.cycleIndex - y.cycleIndex);
      assert.ok(own.length >= 9, `identity ${i} should have ~10 measured cycles`);
      const phase = own.find((a) => a.cycleIndex === 0).plannedOffsetMs;
      assert.ok(phase >= 0 && phase < plan.cycleMs, `phase ${phase} within one cycle`);
      for (let k = 1; k < own.length; k += 1) {
        const spacing = own[k].plannedOffsetMs - own[k - 1].plannedOffsetMs;
        assert.equal(spacing, DEFAULT_CYCLE_MS, `identity ${i} cycle ${own[k - 1].cycleIndex}→${own[k].cycleIndex} keeps the 30s cadence`);
      }
    }
  });

  test("抖动有界且确定：|δ|≤jitterMs，逐 Agent 平均节奏不变", () => {
    const jitterMs = 2000;
    const a = makePlan({ jitterMs, windowSeconds: 300 });
    const b = makePlan({ jitterMs, windowSeconds: 300 });
    assert.deepEqual(a.arrivals, b.arrivals);
    for (let i = 0; i < a.agentCount; i += 1) {
      const own = a.arrivals.filter((x) => x.identityIndex === i).sort((x, y) => x.cycleIndex - y.cycleIndex);
      for (let k = 1; k < own.length; k += 1) {
        const delta = (own[k].plannedOffsetMs - own[k - 1].plannedOffsetMs) - DEFAULT_CYCLE_MS;
        assert.ok(Math.abs(delta) <= 2 * jitterMs, `jitter bounded by ±${2 * jitterMs}`);
      }
    }
    assert.ok(a.arrivals.some((x, i) => x.plannedOffsetMs !== b.arrivals[i].plannedOffsetMs) === false);
  });

  test("爬坡／恢复段在计量窗外（phase 分列，负周期爬坡保持同相位节奏）", () => {
    const plan = makePlan({ rampSeconds: 60, recoverySeconds: 30 });
    const measured = plan.arrivals.filter((a) => a.phase === "measured");
    const ramp = plan.arrivals.filter((a) => a.phase === "ramp");
    const recovery = plan.arrivals.filter((a) => a.phase === "recovery");
    assert.ok(ramp.length > 0 && recovery.length > 0 && measured.length > 0);
    for (const a of measured) assert.ok(a.plannedOffsetMs >= 0 && a.plannedOffsetMs < plan.windowMs);
    for (const a of ramp) assert.ok(a.plannedOffsetMs < 0 && a.plannedOffsetMs >= -plan.rampMs);
    for (const a of recovery) assert.ok(a.plannedOffsetMs >= plan.windowMs && a.plannedOffsetMs < plan.windowMs + plan.recoveryMs);
    const oneRampIdentity = ramp[0].identityIndex;
    const series = plan.arrivals.filter((a) => a.identityIndex === oneRampIdentity).sort((x, y) => x.cycleIndex - y.cycleIndex);
    for (let k = 1; k < series.length; k += 1) {
      assert.equal(series[k].plannedOffsetMs - series[k - 1].plannedOffsetMs, DEFAULT_CYCLE_MS);
    }
  });

  test("题型轮转精确（两案例 (i+k)%2），开放档 e200 需要 200 身份", () => {
    const plan = buildLoadPlan({
      tier: "e200",
      seed: 7,
      identities: makeIdentities(200, "uat_ent_"),
      cases: [SIMPLE_CASE, COMPLEX_CASE],
      windowSeconds: 1800
    });
    assert.equal(plan.mode, "open");
    const first = plan.arrivals[0];
    const sameIdentity = plan.arrivals.filter((a) => a.identityIndex === first.identityIndex).sort((x, y) => x.cycleIndex - y.cycleIndex);
    for (let k = 1; k < sameIdentity.length; k += 1) {
      assert.notEqual(sameIdentity[k].caseId, sameIdentity[k - 1].caseId, "two cases alternate per identity");
    }
    assert.throws(() => buildLoadPlan({
      tier: "e200", seed: 7, identities: makeIdentities(50), cases: [SIMPLE_CASE], windowSeconds: 1800
    }), /requires at least 200/);
    assert.throws(() => makePlan({ tier: "e500", windowSeconds: 300, identities: makeIdentities(500) }), /windowSeconds >= 600/);
    assert.throws(() => buildLoadPlan({
      tier: "c99", seed: 1, identities: makeIdentities(3), cases: [SIMPLE_CASE], windowSeconds: 600
    }), /unknown tier/);
  });
});

describe("runLoadPlan — 车道模式（有界并发）", () => {
  test("全部快速正确：sent==scheduled、零漏发、goodput 与 per-lane 统计正确", async () => {
    const plan = makePlan({ windowSeconds: 120 });
    const { records, runMeta, world } = await runWithWorld(plan, (world) => async () => {
      await world.sleep(1000);
      return correctJourney({ journeyMs: 1000 });
    });
    assert.equal(world.pendingTimers(), 0, "竞速失败的唤醒定时器全部取消，无孤儿定时器");
    const summary = summarizeRun({ plan, records, runMeta });
    assert.equal(summary.counts.scheduled, plan.arrivals.filter((a) => a.phase === "measured").length);
    assert.equal(summary.counts.missed, 0);
    assert.equal(summary.counts.sent, summary.counts.scheduled);
    assert.equal(summary.counts.correctWithinBudget, summary.counts.scheduled);
    assert.equal(summary.loadPlanComplete, true);
    assert.equal(summary.absoluteGate.verdict, "PASS");
    assert.equal(Object.keys(summary.perLane).length, 20);
    const measuredPerLane = new Map();
    for (const a of plan.arrivals) {
      if (a.phase !== "measured") continue;
      measuredPerLane.set(a.laneId, (measuredPerLane.get(a.laneId) ?? 0) + 1);
    }
    for (const [laneId, lane] of Object.entries(summary.perLane)) {
      assert.equal(lane.sampleCount, measuredPerLane.get(laneId));
      assert.equal(lane.medianMs, 1000);
      assert.equal(lane.p95Ms, "not_estimable"); // 每车道样本 < 20
    }
    assert.equal(summary.goodputPerMinute, summary.counts.scheduled / 2);
    assert.ok(summary.inFlight.average >= 0 && summary.inFlight.peak >= 1);
  });

  test("有界车道：车道被占时到达顺延（deferredMs>0），同车道绝不并发", async () => {
    // 5.5s 旅程 × 5s 周期 × 60s 最小计量窗：每周期顺延 0.5s；每车道 k=0..11，
    // 末笔 k=11 计划 55s+p、结算 66s+p ≤ 原截止 70s+p（55s + simple 15s 单跑
    // 截止），顺延最大 5.5s 超 5s 漏发阈值但车道被占 ⇒ 记 deferred 而非漏发。
    const plan = makePlan({ windowSeconds: 60, cycleMs: 5000 });
    const inFlightByLane = new Map();
    let maxPerLane = 0;
    const { records } = await runWithWorld(plan, (world) => async (arrival) => {
      inFlightByLane.set(arrival.laneId, (inFlightByLane.get(arrival.laneId) ?? 0) + 1);
      maxPerLane = Math.max(maxPerLane, inFlightByLane.get(arrival.laneId));
      await world.sleep(5500);
      inFlightByLane.set(arrival.laneId, inFlightByLane.get(arrival.laneId) - 1);
      return correctJourney({ journeyMs: 5500 });
    });
    assert.ok(maxPerLane <= 1, "a lane never runs two journeys concurrently");
    const deferred = records.filter((r) => r.phase === "measured" && r.sent && r.deferredMs > 0);
    assert.ok(deferred.length > 0, "5.5s journeys with 5s cycles defer subsequent arrivals");
    assert.ok(records.every((r) => !r.missed), "deferral is not a local generation miss");
    const summary = summarizeRun({ plan, records });
    assert.equal(summary.counts.missed, 0);
    assert.equal(summary.counts.timeouts, 0); // 5.5s 旅程 + 累计顺延 5.5s 仍在 15s simple 截止内
  });

  test("本地产生漏发：宿主停滞超阈值的计划到达被记 missed、不发送", async () => {
    const plan = makePlan({ windowSeconds: 120, missThresholdMs: 2000 });
    let sleepCalls = 0;
    const { records } = await runWithWorld(
      plan,
      () => async () => correctJourney({ journeyMs: 100 }),
      { sleepWrapper: (sleep) => (ms) => {
        sleepCalls += 1;
        return sleep(sleepCalls === 4 ? ms + 30_000 : ms);
      } }
    );
    const summary = summarizeRun({ plan, records });
    assert.ok(summary.counts.missed > 0, "the 30s host stall must produce local generation misses");
    assert.equal(summary.counts.sent + summary.counts.missed, summary.counts.scheduled);
    assert.equal(summary.loadPlanComplete, false);
    const missedRecords = records.filter((r) => r.missed);
    assert.ok(missedRecords.every((r) => r.missedReason === "local_generation_miss" && !r.sent));
  });

  test("截止排空与最多计一次：永不结算的旅程按原截止中止一次，迟到结算不再计数", async () => {
    const plan = makePlan({ windowSeconds: 60, cycleMs: 5000 });
    const trapped = plan.arrivals.find((a) => a.phase === "measured").inquiryId;
    let lateResolve = null;
    const { records } = await runWithWorld(plan, (world) => async (arrival) => {
      if (arrival.inquiryId === trapped) {
        return new Promise((resolve) => { lateResolve = resolve; }); // 永不结算，直至测试手动释放
      }
      await world.sleep(50);
      return correctJourney({ journeyMs: 50 });
    });
    const trappedRecord = records.find((r) => r.inquiryId === trapped);
    assert.equal(trappedRecord.abortedByDeadline, true);
    assert.equal(trappedRecord.journey.outcome, "timeout");
    const summary = summarizeRun({ plan, records });
    assert.equal(summary.counts.timeouts, 1);
    assert.equal(summary.counts.sent, summary.counts.scheduled);
    assert.equal(summary.counts.correctWithinBudget, summary.counts.scheduled - 1);
    assert.equal(summary.absoluteGate.verdict, "FAIL"); // 超时为绝对门禁失败
    // 截止后的迟到结算不得再出现（runLoadPlan 已返回且 record.settled 一去不返）。
    lateResolve?.(correctJourney({ journeyMs: 50 }));
    await Promise.resolve();
    assert.equal(trappedRecord.journey.outcome, "timeout");
  });

  // 评审项：settledQueue 先于 sweep 处理时，不得收受越过原计划截止的真实
  // 成功。结算时刻以 promise 实际落地处捕获，达到/越过原截止即按截止中止。
  test("原截止边界：真实成功在原截止时刻之后才结算的按超时计，绝不计入有效吞吐", async () => {
    const plan = makePlan({ windowSeconds: 60, cycleMs: 5000 });
    const trapped = plan.arrivals.find((a) => a.phase === "measured").inquiryId;
    const { records, world } = await runWithWorld(plan, (world) => async (arrival) => {
      if (arrival.inquiryId === trapped) {
        await world.sleep(arrival.deadlineMs); // 恰好睡满整个原计划截止
        return correctJourney({ journeyMs: arrival.deadlineMs });
      }
      await world.sleep(50);
      return correctJourney({ journeyMs: 50 });
    });
    const trappedRecord = records.find((r) => r.inquiryId === trapped);
    assert.equal(trappedRecord.abortedByDeadline, true, "settled exactly at the original deadline counts as deadline abort");
    assert.equal(trappedRecord.journey.outcome, "timeout");
    const summary = summarizeRun({ plan, records });
    assert.equal(summary.counts.timeouts, 1, "the late success is counted as a timeout, never as correct");
    assert.equal(summary.counts.correctWithinBudget, summary.counts.sent - 1);
    assert.equal(world.pendingTimers(), 0);
  });

  test("按首次计划到达归窗：晚于窗口结束但在原截止内排空的仍计本窗", async () => {
    // 7s 周期 × 6s 旅程：无顺延，最末到达在窗口内、结算在窗外（原截止内排空）。
    const plan = makePlan({ windowSeconds: 60, cycleMs: 7000 });
    const { records } = await runWithWorld(plan, (world) => async () => {
      await world.sleep(6000);
      return correctJourney({ journeyMs: 6000 });
    });
    const summary = summarizeRun({ plan, records });
    const lastPlanned = records.filter((r) => r.phase === "measured")
      .sort((a, b) => b.plannedOffsetMs - a.plannedOffsetMs)[0];
    assert.ok(lastPlanned.settledOffsetMs > plan.windowMs, "the last planned inquiry drains past the window end");
    assert.equal(summary.counts.correctWithinBudget, summary.counts.sent);
  });

  test("观测在途：平均/峰值按窗口裁剪（爬坡尾部计入），与手算一致", async () => {
    // 4s 旅程 × 5s 周期 + 30s 爬坡：无顺延，窗口内既有完整区间也有爬坡尾部。
    const plan = makePlan({ windowSeconds: 60, rampSeconds: 30, cycleMs: 5000 });
    const durationMs = 4000;
    const { records } = await runWithWorld(plan, (world) => async () => {
      await world.sleep(durationMs);
      return correctJourney({ journeyMs: durationMs });
    });
    const summary = summarizeRun({ plan, records });
    let integral = 0;
    const events = [];
    for (const r of records) {
      if (r.actualStartOffsetMs == null || r.settledOffsetMs == null) continue;
      const start = Math.max(0, Math.min(r.actualStartOffsetMs, plan.windowMs));
      const end = Math.max(0, Math.min(r.settledOffsetMs, plan.windowMs));
      if (end <= start) continue;
      integral += end - start;
      events.push(start, end);
    }
    assert.ok(events.length > 0);
    assert.ok(Math.abs(summary.inFlight.average - integral / plan.windowMs) < 1e-9);
    assert.ok(summary.inFlight.peak >= 1 && summary.inFlight.peak <= plan.agentCount);
    // 峰值与手算一致：假时钟零顺延 ⇒ 区间恰为 [planned, planned+4s] 按窗裁剪；
    // 爬坡尾部（planned<0）经裁剪后在窗口开头计入。扫掠顺序与汇总侧同约定
    // （同一时刻先结算后准入），与相位具体分布无关。
    const idealEvents = [];
    for (const arrival of plan.arrivals) {
      const start = Math.max(0, Math.min(arrival.plannedOffsetMs, plan.windowMs));
      const end = Math.max(0, Math.min(arrival.plannedOffsetMs + durationMs, plan.windowMs));
      if (end <= start) continue;
      idealEvents.push({ t: start, delta: 1 }, { t: end, delta: -1 });
    }
    idealEvents.sort((x, y) => (x.t === y.t ? x.delta - y.delta : x.t - y.t));
    let idealOpen = 0;
    let expectedPeak = 0;
    for (const event of idealEvents) {
      idealOpen += event.delta;
      expectedPeak = Math.max(expectedPeak, idealOpen);
    }
    assert.equal(summary.inFlight.peak, expectedPeak);
  });
});

describe("runLoadPlan — 开放身份模式（30s 计划周期，允许重叠）", () => {
  test("计划到达即使同身份在途重叠也照常发出；漏发单独计数", async () => {
    const plan = buildLoadPlan({
      tier: "e200",
      seed: 99,
      identities: makeIdentities(200, "uat_ent_"),
      cases: [SIMPLE_CASE],
      windowSeconds: 1800,
      cycleMs: 10_000 // 测试提速：周期缩短但开放语义不变（deadline 15s > 周期 ⇒ 可重叠）
    });
    const { records } = await runWithWorld(plan, (world) => async () => {
      await world.sleep(12_000); // 旅程 12s ⇒ 同身份相邻到达（10s）必然重叠在途
      return correctJourney({ journeyMs: 12_000 });
    });
    const summary = summarizeRun({ plan, records });
    assert.equal(summary.counts.missed, 0);
    assert.equal(summary.counts.sent, summary.counts.scheduled);
    // 由 records 重建至少一个身份的重叠区间（planned < prevSettle）。
    const byIdentity = new Map();
    for (const r of records.filter((x) => x.sent)) {
      const list = byIdentity.get(r.identityId) ?? [];
      list.push(r);
      byIdentity.set(r.identityId, list);
    }
    let overlapped = 0;
    for (const list of byIdentity.values()) {
      list.sort((a, b) => a.actualStartOffsetMs - b.actualStartOffsetMs);
      for (let i = 1; i < list.length; i += 1) {
        if (list[i].actualStartOffsetMs < list[i - 1].settledOffsetMs) overlapped += 1;
      }
    }
    assert.ok(overlapped > 0, "open-loop identities overlap in flight");
    assert.equal(summary.inFlight.peak > plan.agentCount, true, "peak exceeds identity count due to overlaps");
  });
});

describe("classifyInquiry — 名目分类", () => {
  const baseRecord = (journey, extras = {}) => ({
    inquiryId: "inq-0-k0",
    warmBudgetMs: 10_000,
    sent: true,
    missed: false,
    plannedUtcMs: FIXED_WALL_MS,
    actualStartUtcMs: FIXED_WALL_MS,
    settledOffsetMs: 1000,
    abortedByDeadline: false,
    journey,
    ...extras
  });

  test("502/503/429/超时/断连/错误/未验证各自的桶", () => {
    const withStatus = (status) => correctJourney({ journeyMs: 500 });
    let flags = classifyInquiry({ record: baseRecord({ ...withStatus(), outcome: "crash", correctness: "incorrect", errorClass: null, mcpCalls: [{ httpStatus: 502 }] }) });
    assert.deepEqual([flags.http502, flags.http503, flags.errored], [true, false, false]);
    flags = classifyInquiry({ record: baseRecord({ outcome: "crash", correctness: "incorrect", errorClass: null, mcpCalls: [{ httpStatus: 503 }] }) });
    assert.deepEqual([flags.http502, flags.http503], [false, true]);
    flags = classifyInquiry({ record: baseRecord({ outcome: "empty_envelope", correctness: "incorrect", errorClass: "empty_envelope", mcpCalls: [{ httpStatus: 429 }] }) });
    assert.equal(flags.rateLimited, true);
    flags = classifyInquiry({ record: baseRecord({ outcome: "denied", correctness: "incorrect", errorClass: "query_concurrency_exceeded" }) });
    assert.equal(flags.rateLimited, true);
    flags = classifyInquiry({ record: baseRecord({ outcome: "timeout", correctness: "incorrect", errorClass: "timeout", timeoutMs: 15_000, journeyMs: 15_000 }) });
    assert.equal(flags.timeout, true);
    flags = classifyInquiry({ record: baseRecord({ outcome: "crash", correctness: "incorrect", errorClass: "transport_error" }) });
    assert.equal(flags.transportDisconnect, true);
    flags = classifyInquiry({ record: baseRecord({ outcome: "wrong_answer", correctness: "incorrect", errorClass: "oracle_mismatch", journeyMs: 500 }) });
    assert.equal(flags.errored, true);
    flags = classifyInquiry({ record: baseRecord({ outcome: "correct", correctness: "unknown", errorClass: null, journeyMs: 500, oracle: { status: "not_verifiable" } }) });
    assert.equal(flags.correctUnverified, true);
    assert.equal(flags.withinWarmBudget, false);
    flags = classifyInquiry({ record: baseRecord(correctJourney({ journeyMs: 10_500 })) });
    assert.equal(flags.correctVerified, true);
    assert.equal(flags.withinWarmBudget, false, "10.5s 超出 simple 暖态 10s 预算");
    flags = classifyInquiry({ record: baseRecord(correctJourney({ journeyMs: 9_000 })) });
    assert.equal(flags.withinWarmBudget, true);
  });

  test("proxy-kill 回执窗口内的断连记为计划内，窗口外为非预期", () => {
    const receiptWindows = [{
      injectionId: "op-1",
      condition: "proxy-kill",
      expectServiceInterruption: true,
      startUtcMs: FIXED_WALL_MS - 1000,
      endUtcMs: FIXED_WALL_MS + 60_000
    }];
    const journey = { outcome: "crash", correctness: "incorrect", errorClass: "transport_error", journeyMs: null };
    let flags = classifyInquiry({ record: baseRecord(journey), receiptWindows });
    assert.deepEqual([flags.transportDisconnect, flags.disconnectPlanned], [true, true]);
    flags = classifyInquiry({
      record: baseRecord(journey, { actualStartUtcMs: FIXED_WALL_MS + 120_000, plannedUtcMs: FIXED_WALL_MS + 120_000 }),
      receiptWindows
    });
    assert.deepEqual([flags.transportDisconnect, flags.disconnectPlanned], [true, false]);
    // webui-kill-restart 不视为服务中断窗口（7879 本应存活）。
    const webuiWindows = [{ ...receiptWindows[0], condition: "webui-kill-restart", expectServiceInterruption: false }];
    flags = classifyInquiry({ record: baseRecord(journey), receiptWindows: webuiWindows });
    assert.equal(flags.disconnectPlanned, false);
  });
});

describe("evaluateAbsoluteGate — SC-02 绝对门禁", () => {
  const gatePlan = makePlan({ windowSeconds: 120 });
  const passCounts = {
    scheduled: 40, sent: 40, missed: 0, errored: 0, rateLimited: 0, timeouts: 0,
    disconnectsUnexpected: 0, http5xxUnexpected: 0, deniedUnexpected: 0
  };

  test("分位口径：≥20 用 P95，<20 回退中位数；预算突破即 FAIL", () => {
    const few = evaluateAbsoluteGate({
      plan: gatePlan,
      counts: passCounts,
      perClassSamples: new Map([["simple", [1000, 2000, 3000]]]),
      initializeSamples: [80, 90]
    });
    assert.equal(few.perClass.simple.claim.metric, "median(fallback)");
    assert.equal(few.verdict, "PASS");
    const many = evaluateAbsoluteGate({
      plan: gatePlan,
      counts: passCounts,
      perClassSamples: new Map([["simple", Array.from({ length: 20 }, () => 3000).concat([12_000])]]),
      initializeSamples: [80]
    });
    assert.equal(many.verdict, "PASS", "P95=3000 ≤ 10000；一只 12s 离群不破 P95 门禁（12s ≤ 30s 挂起上限）");
    const breach = evaluateAbsoluteGate({
      plan: gatePlan,
      counts: passCounts,
      perClassSamples: new Map([["simple", Array.from({ length: 20 }, () => 12_000)]]),
      initializeSamples: [80]
    });
    assert.equal(breach.verdict, "FAIL");
    assert.ok(breach.reasons.some((r) => r.includes("warm budget")));
  });

  test("超时、非预期断连/5xx、产品错误、意外拒绝、initialize 超 30s 与 P50/P99 门禁", () => {
    const fail = (overrides) => evaluateAbsoluteGate({
      plan: gatePlan,
      counts: { ...passCounts, ...overrides },
      perClassSamples: new Map([["simple", [1000]]]),
      initializeSamples: [80]
    });
    assert.equal(fail({ timeouts: 1 }).verdict, "FAIL");
    assert.equal(fail({ disconnectsUnexpected: 1 }).verdict, "FAIL");
    assert.equal(fail({ http5xxUnexpected: 1 }).verdict, "FAIL");
    assert.equal(fail({ errored: 1 }).verdict, "FAIL");
    assert.equal(fail({ deniedUnexpected: 1 }).verdict, "FAIL");
    const hang = evaluateAbsoluteGate({
      plan: gatePlan,
      counts: passCounts,
      perClassSamples: new Map([["simple", [1000]]]),
      initializeSamples: [HANG_LIMIT_MS + 1]
    });
    assert.equal(hang.verdict, "FAIL");
    const p50Breach = evaluateAbsoluteGate({
      plan: gatePlan,
      counts: passCounts,
      perClassSamples: new Map([["simple", [1000]]]),
      initializeSamples: [500, 600]
    });
    assert.equal(p50Breach.verdict, "FAIL"); // 暖 initialize P50 ≤ 200ms
    const p99Breach = evaluateAbsoluteGate({
      plan: gatePlan,
      counts: passCounts,
      perClassSamples: new Map([["simple", [1000]]]),
      initializeSamples: Array.from({ length: 100 }, () => 100).concat([3000, 3000])
    });
    assert.equal(p99Breach.verdict, "FAIL"); // 102 个样本里 P99=3000 > 2000
  });

  test("复杂类使用 30s 暖态预算与 60s 单跑截止", () => {
    assert.equal(ABSOLUTE_BUDGETS.mcp.complex.journeyWarmP95Ms, 30_000);
    const plan = buildLoadPlan({
      tier: "c20", seed: 5, identities: makeIdentities(20), cases: [COMPLEX_CASE], windowSeconds: 120
    });
    assert.equal(plan.arrivals[0].warmBudgetMs, 30_000);
    assert.equal(plan.arrivals[0].deadlineMs, 60_000);
    const gate = evaluateAbsoluteGate({
      plan,
      counts: passCounts,
      perClassSamples: new Map([["complex", [25_000, 28_000]]]),
      initializeSamples: [90]
    });
    assert.equal(gate.verdict, "PASS");
  });
});

describe("summarizeRun — 去重与完备性", () => {
  test("同一逻辑 ID 防御性去重（重试／迟到结算绝不重复计数）", () => {
    const plan = makePlan();
    const arrival = plan.arrivals.find((a) => a.phase === "measured");
    const dup = {
      inquiryId: arrival.inquiryId,
      identityId: arrival.identityId,
      identityIndex: arrival.identityIndex,
      laneId: arrival.laneId,
      cycleIndex: arrival.cycleIndex,
      caseId: arrival.caseId,
      budgetClass: arrival.budgetClass,
      phase: "measured",
      plannedOffsetMs: arrival.plannedOffsetMs,
      plannedUtcMs: FIXED_WALL_MS + arrival.plannedOffsetMs,
      deadlineMs: arrival.deadlineMs,
      warmBudgetMs: arrival.warmBudgetMs,
      sent: true,
      missed: false,
      missedReason: null,
      actualStartOffsetMs: arrival.plannedOffsetMs,
      actualStartUtcMs: FIXED_WALL_MS + arrival.plannedOffsetMs,
      settledOffsetMs: arrival.plannedOffsetMs + 500,
      deferredMs: 0,
      journey: correctJourney({ journeyMs: 500 }),
      settled: true,
      abortedByDeadline: false
    };
    const summary = summarizeRun({ plan, records: [dup, { ...dup }] });
    assert.equal(summary.counts.correctWithinBudget, 1, "same inquiryId counts once");
    assert.equal(summary.counts.sent, 2, "both settlements are recorded facts");
  });
});
