/**
 * REQ-0171 T01 — req0171-enterprise-schedule 单元测试。
 * 覆盖：精确 30s 重复、seed 稳定成对计划、身份全覆盖、open-loop 不等完成、
 * 晚于 grace 的 overdue 计数与原始 deadline 保留。
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  AGENT_COUNT_CHOICES,
  ARRIVAL_INTERVAL_MS,
  buildAgentIdentities,
  firstOffsetForAgent,
  planEnterpriseArrivals,
  planHealthyStressPair,
  runEnterpriseSchedule
} from "../lib/req0171-enterprise-schedule.mjs";

function createFakeClock() {
  let nowMs = 0;
  return {
    now: () => nowMs,
    sleep: (ms) => {
      nowMs += ms;
      return Promise.resolve();
    }
  };
}

describe("REQ-0171 T01 planEnterpriseArrivals", () => {
  it("每位 Agent 的相邻到达精确相隔 30_000ms，deadline 随计划固定", () => {
    const durationMs = 4 * ARRIVAL_INTERVAL_MS;
    const plan = planEnterpriseArrivals({ agentCount: 200, seed: "exact-30s", durationMs });
    const byAgent = new Map();
    for (const arrival of plan.arrivals) {
      if (!byAgent.has(arrival.agentId)) byAgent.set(arrival.agentId, []);
      byAgent.get(arrival.agentId).push(arrival);
    }
    for (const agentId of plan.agents) {
      const arrivals = byAgent.get(agentId);
      assert.ok(arrivals.length >= 1, `${agentId} should have arrivals`);
      const first = firstOffsetForAgent("exact-30s", agentId);
      assert.equal(arrivals[0].offsetMs, first);
      for (let index = 1; index < arrivals.length; index += 1) {
        assert.equal(
          arrivals[index].offsetMs - arrivals[index - 1].offsetMs,
          ARRIVAL_INTERVAL_MS
        );
      }
      for (const arrival of arrivals) {
        assert.equal(arrival.deadlineMs - arrival.offsetMs, ARRIVAL_INTERVAL_MS);
      }
    }
  });

  it("同一 seed 产出稳定计划，healthy/stress 两腿完全一致", () => {
    const options = { agentCount: 300, seed: "stable-pair", durationMs: 90_000 };
    const again = planEnterpriseArrivals(options);
    assert.deepEqual(again, planEnterpriseArrivals(options));

    const pair = planHealthyStressPair(options);
    assert.notEqual(pair.healthy.arrivals, pair.stress.arrivals);
    assert.deepEqual(pair.healthy, pair.stress);
    assert.equal(JSON.stringify(pair.healthy.arrivals), JSON.stringify(pair.stress.arrivals));

    const other = planEnterpriseArrivals({ ...options, seed: "different-seed" });
    assert.notDeepEqual(
      pair.healthy.arrivals.map((arrival) => arrival.offsetMs),
      other.arrivals.map((arrival) => arrival.offsetMs)
    );
  });

  it("200/300/500 身份全覆盖且互不重复，到达全部落在 [0, durationMs) 且单调不减", () => {
    const durationMs = 60_000;
    for (const agentCount of AGENT_COUNT_CHOICES) {
      const plan = planEnterpriseArrivals({ agentCount, seed: "coverage", durationMs });
      assert.equal(plan.agents.length, agentCount);
      assert.equal(new Set(plan.agents).size, agentCount);
      assert.equal(plan.arrivals.length, 2 * agentCount);

      const seenAgents = new Set();
      const seenIds = new Set();
      let previousOffset = -1;
      for (const arrival of plan.arrivals) {
        seenAgents.add(arrival.agentId);
        assert.ok(!seenIds.has(arrival.id), `duplicate id ${arrival.id}`);
        seenIds.add(arrival.id);
        assert.ok(arrival.offsetMs >= 0 && arrival.offsetMs < durationMs);
        assert.ok(arrival.offsetMs >= previousOffset, "offsets must be non-decreasing");
        previousOffset = arrival.offsetMs;
      }
      assert.deepEqual([...seenAgents].sort(), [...plan.agents].sort());

      const firstOffsets = plan.agents.map((agentId) =>
        firstOffsetForAgent("coverage", agentId)
      );
      for (const offset of firstOffsets) {
        assert.ok(offset >= 0 && offset < ARRIVAL_INTERVAL_MS);
      }
    }
  });

  it("拒绝 200/300/500 之外的 Agent 数量", () => {
    assert.throws(() => buildAgentIdentities(100), RangeError);
    assert.throws(() => planEnterpriseArrivals({ agentCount: 1_000 }), RangeError);
  });
});

describe("REQ-0171 T01 runEnterpriseSchedule", () => {
  it("open-loop：execute 永不完成也不阻塞后续派发，且派发时刻与计划完全一致", async () => {
    const clock = createFakeClock();
    const plan = planEnterpriseArrivals({ agentCount: 200, seed: "no-gating", durationMs: 120_000 });
    assert.equal(plan.arrivals.length, 800);

    const dispatchLog = [];
    const result = await runEnterpriseSchedule(plan, {
      now: clock.now,
      sleep: clock.sleep,
      execute: ({ arrival }) => {
        dispatchLog.push({ id: arrival.id, nowMs: clock.now() });
        return new Promise(() => {});
      }
    });

    assert.equal(dispatchLog.length, plan.arrivals.length);
    assert.equal(result.dispatched, plan.arrivals.length);
    assert.equal(result.overdue, 0);
    for (let index = 0; index < plan.arrivals.length; index += 1) {
      assert.equal(dispatchLog[index].id, plan.arrivals[index].id);
      assert.equal(dispatchLog[index].nowMs, result.startedAtMs + plan.arrivals[index].offsetMs);
    }
    assert.ok(result.tasks.every((task) => !task.settled), "no task should be settled");
  });

  it("本地派发晚于 grace 时按原始 deadline 计 overdue，且慢请求不平移后续计划", async () => {
    const plan = {
      arrivals: [
        { id: "agent-000#0", agentId: "agent-000", seq: 0, offsetMs: 5_000, deadlineMs: 35_000, route: "open-loop/agent-000" },
        { id: "agent-000#1", agentId: "agent-000", seq: 1, offsetMs: 35_000, deadlineMs: 65_000, route: "open-loop/agent-000" }
      ]
    };
    let nowMs = 0;
    const missed = [];
    const result = await runEnterpriseSchedule(plan, {
      now: () => nowMs,
      sleep: async (ms) => {
        nowMs += ms + 40_000;
      },
      execute: () => Promise.resolve("ok"),
      graceMs: 1_000,
      onMissedRoute: (record) => missed.push(record)
    });

    assert.equal(result.overdue, 2);
    assert.equal(result.missedRoutes.length, 2);
    assert.equal(missed.length, 2);
    assert.equal(result.missedRoutes[0].latenessMs, 40_000);
    assert.equal(result.missedRoutes[1].latenessMs, 10_000);
    assert.deepEqual(missed, result.missedRoutes);

    assert.equal(result.missedRoutes[0].originalDeadlineMs, 35_000);
    assert.equal(result.tasks[1].originalDeadlineMs, 65_000);
    assert.equal(result.tasks[0].offsetMs, 5_000);
    assert.equal(result.tasks[1].offsetMs, 35_000);
    assert.equal(plan.arrivals[0].deadlineMs, 35_000);
    assert.equal(plan.arrivals[1].deadlineMs, 65_000);
  });

  it("前一次 execute 很慢时，后续到达仍按计划时刻记录 offset/deadline，只记 lateness", async () => {
    const clock = createFakeClock();
    const plan = planEnterpriseArrivals({ agentCount: 200, seed: "slow-prev", durationMs: 120_000 });
    const observedOffsets = [];
    const result = await runEnterpriseSchedule(plan, {
      now: clock.now,
      sleep: clock.sleep,
      execute: ({ arrival }) => {
        observedOffsets.push(arrival.offsetMs);
        clock.sleep(60_000);
        return Promise.resolve();
      },
      graceMs: 1_000
    });

    assert.deepEqual(
      observedOffsets,
      plan.arrivals.map((arrival) => arrival.offsetMs)
    );
    for (let index = 0; index < plan.arrivals.length; index += 1) {
      assert.equal(result.tasks[index].offsetMs, plan.arrivals[index].offsetMs);
      assert.equal(
        result.tasks[index].originalDeadlineMs,
        result.startedAtMs + plan.arrivals[index].deadlineMs
      );
    }
    assert.ok(result.overdue > 0, "slow executions should surface as overdue dispatches");
  });

  it("缺少 now/sleep/execute 注入时直接抛 TypeError", async () => {
    const plan = planEnterpriseArrivals({ agentCount: 200, seed: "deps", durationMs: 30_000 });
    await assert.rejects(() => runEnterpriseSchedule(plan, {}), TypeError);
  });
});
