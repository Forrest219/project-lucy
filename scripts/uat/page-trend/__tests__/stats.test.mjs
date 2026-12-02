#!/usr/bin/env node
/**
 * REQ-0146 stats.mjs 单测：nearest-rank（SC-10）、avg、相对警告与整份比较（SC-06）。
 * 全部纯函数，不启动浏览器。
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  avg,
  compareReports,
  deltaVerdict,
  emptyAggregate,
  nearestRank,
  summarize
} from "../stats.mjs";

test("SC-10 nearest-rank：n=20 时 p95 是第 19 个，p99 等于 max", () => {
  const values = Array.from({ length: 20 }, (_, i) => (i + 1) * 10);
  assert.equal(nearestRank(values, 0.95), 190);
  assert.equal(nearestRank(values, 0.99), 200);
  assert.equal(nearestRank(values, 0.99), Math.max(...values));
});

test("SC-10 nearest-rank：n=100 时 p99 是第 99 个，与 max 分开", () => {
  const values = Array.from({ length: 100 }, (_, i) => (i + 1) * 10);
  assert.equal(nearestRank(values, 0.99), 990);
  assert.equal(Math.max(...values), 1000);
  assert.notEqual(nearestRank(values, 0.99), Math.max(...values));
});

test("SC-10 nearest-rank 边界：n=1 取唯一值；空数组返回 null；乱序输入仍排序", () => {
  assert.equal(nearestRank([42], 0.5), 42);
  assert.equal(nearestRank([], 0.95), null);
  assert.equal(nearestRank([300, 100, 200], 0.5), 200);
});

test("SC-10 avg 是算术平均；summarize 保留原始数组", () => {
  const summary = summarize([10, 20, 30]);
  assert.equal(summary.avg, 20);
  assert.equal(summary.n, 3);
  assert.equal(summary.min, 10);
  assert.equal(summary.max, 30);
  assert.deepEqual(summary.values, [10, 20, 30]);
  assert.equal(summarize([]).avg, null);
  assert.equal(avg([]), null);
});

test("D11 无上一份正式报告：baseline-seed", () => {
  const verdict = deltaVerdict({ previousP95: null, currentP95: 120, hasPrevious: false });
  assert.equal(verdict.status, "baseline-seed");
});

test("D11 变慢超过 20% 且超过 50ms 才是 warn；只满足一边是 pass", () => {
  // +21% 且 +120ms：两边都超 → warn
  assert.equal(deltaVerdict({ previousP95: 1000, currentP95: 1210, hasPrevious: true }).status, "warn");
  // +60ms 但只有 +5%：单边 → pass
  assert.equal(deltaVerdict({ previousP95: 1000, currentP95: 1060, hasPrevious: true }).status, "pass");
  // +25% 但只有 +12ms：单边 → pass
  assert.equal(deltaVerdict({ previousP95: 1000, currentP95: 1012, hasPrevious: true }).status, "pass");
  // 变快：pass
  assert.equal(deltaVerdict({ previousP95: 1000, currentP95: 800, hasPrevious: true }).status, "pass");
  // 恰好 +50ms 不算「超过」：+5% 单边 → pass
  assert.equal(deltaVerdict({ previousP95: 1000, currentP95: 1050, hasPrevious: true }).status, "pass");
});

test("D11 上一份 p95 为 0 或缺失、当前缺失：skip", () => {
  assert.equal(deltaVerdict({ previousP95: 0, currentP95: 120, hasPrevious: true }).status, "skip");
  assert.equal(deltaVerdict({ previousP95: null, currentP95: 120, hasPrevious: true }).status, "skip");
  assert.equal(deltaVerdict({ previousP95: 100, currentP95: null, hasPrevious: true }).status, "skip");
});

test("SC-06 没有上一份：整份 baseline-seed，每条序列 baseline-seed", () => {
  const result = compareReports(
    { tier: "lean", counts: { roles: 3, agents: 4, enabledTables: 5 }, series: [{ id: "document-load:/overview", summary: { p95: 120 } }] },
    null
  );
  assert.equal(result.status, "baseline-seed");
  assert.equal(result.series[0].status, "baseline-seed");
});

test("SC-06 档位或三项计数快照不同：整份 skip，不产生 warn", () => {
  const current = {
    tier: "lean",
    counts: { roles: 3, agents: 4, enabledTables: 5 },
    series: [{ id: "s1", summary: { p95: 5000 }, empty: "filled" }]
  };
  const previousSameCounts = {
    tier: "scale",
    counts: { roles: 3, agents: 4, enabledTables: 5 },
    series: [{ id: "s1", summary: { p95: 100 }, empty: "filled" }]
  };
  const byTier = compareReports(current, previousSameCounts);
  assert.equal(byTier.status, "skip");
  assert.equal(byTier.series[0].status, "skip");

  const previousOtherCounts = {
    tier: "lean",
    counts: { roles: 9, agents: 4, enabledTables: 5 },
    series: [{ id: "s1", summary: { p95: 100 }, empty: "filled" }]
  };
  const byCounts = compareReports(current, previousOtherCounts);
  assert.equal(byCounts.status, "skip");
  assert.equal(byCounts.series[0].status, "skip");
  for (const entry of [...byTier.series, ...byCounts.series]) {
    assert.notEqual(entry.status, "warn");
  }
});

test("SC-06 仅一侧存在的序列：new-series / removed-series，且不记 warn", () => {
  const result = compareReports(
    {
      tier: "lean",
      counts: { roles: 3, agents: 4, enabledTables: 5 },
      series: [
        { id: "shared", metric: "primaryReadyMs", summary: { p95: 110 }, empty: "filled" },
        { id: "only-current", metric: "primaryReadyMs", summary: { p95: 90 }, empty: "filled" }
      ]
    },
    {
      tier: "lean",
      counts: { roles: 3, agents: 4, enabledTables: 5 },
      series: [
        { id: "shared", metric: "primaryReadyMs", summary: { p95: 100 }, empty: "filled" },
        { id: "only-previous", metric: "primaryReadyMs", summary: { p95: 80 }, empty: "filled" }
      ]
    }
  );
  const byId = new Map(result.series.map((entry) => [entry.id, entry]));
  assert.equal(byId.get("shared").status, "pass");
  assert.equal(byId.get("only-current").status, "new-series");
  assert.equal(byId.get("only-previous").status, "removed-series");
  for (const entry of result.series) assert.notEqual(entry.status, "warn");
});

test("SC-06/D16 任一侧 mixed，或 empty 聚合不同：该序列 skip", () => {
  const base = { tier: "lean", counts: { roles: 3, agents: 4, enabledTables: 5 } };
  const result = compareReports(
    {
      ...base,
      series: [
        { id: "now-mixed", metric: "primaryReadyMs", summary: { p95: 120 }, empty: "mixed" },
        { id: "now-empty", metric: "primaryReadyMs", summary: { p95: 120 }, empty: "empty" },
        { id: "steady", metric: "primaryReadyMs", summary: { p95: 300 }, empty: "filled" }
      ]
    },
    {
      ...base,
      series: [
        { id: "now-mixed", metric: "primaryReadyMs", summary: { p95: 100 }, empty: "filled" },
        { id: "now-empty", metric: "primaryReadyMs", summary: { p95: 100 }, empty: "filled" },
        { id: "steady", metric: "primaryReadyMs", summary: { p95: 100 }, empty: "filled" }
      ]
    }
  );
  const byId = new Map(result.series.map((entry) => [entry.id, entry]));
  assert.equal(byId.get("now-mixed").status, "skip");
  assert.equal(byId.get("now-empty").status, "skip");
  assert.equal(byId.get("steady").status, "warn");
});

test("D16 emptyAggregate：全空 empty、全非空 filled、混合 mixed", () => {
  assert.equal(emptyAggregate([{ empty: true }, { empty: true }]), "empty");
  assert.equal(emptyAggregate([{ empty: false }, { empty: false }]), "filled");
  assert.equal(emptyAggregate([{ empty: true }, { empty: false }]), "mixed");
  assert.equal(emptyAggregate([]), null);
});

test("SC-05 对比键只有浏览器 p95：非 primaryReadyMs 度量的序列被显式拒绝（skip）", () => {
  const base = { tier: "lean", counts: { roles: 1, agents: 1, enabledTables: 1 } };
  // 把 apiMs 写进对比键：series 条目必须声明 metric: "primaryReadyMs"，
  // 缺失或声明成 apiMs 的条目一律 skip，不得参与 warn 计算。
  const apiMetricResult = compareReports(
    { ...base, series: [{ id: "s1", metric: "apiMs", summary: { p95: 5000 }, empty: "filled" }] },
    { ...base, series: [{ id: "s1", metric: "primaryReadyMs", summary: { p95: 100 }, empty: "filled" }] }
  );
  assert.equal(apiMetricResult.series[0].status, "skip");

  const missingMetric = compareReports(
    { ...base, series: [{ id: "s2", summary: { p95: 5000 }, empty: "filled" }] },
    { ...base, series: [{ id: "s2", metric: "primaryReadyMs", summary: { p95: 100 }, empty: "filled" }] }
  );
  assert.equal(missingMetric.series[0].status, "skip");

  const okResult = compareReports(
    { ...base, series: [{ id: "s3", metric: "primaryReadyMs", summary: { p95: 300 }, empty: "filled" }] },
    { ...base, series: [{ id: "s3", metric: "primaryReadyMs", summary: { p95: 100 }, empty: "filled" }] }
  );
  assert.equal(okResult.series[0].status, "warn");
});

test("SC-06 档位或计数快照不同：包括单侧序列在内的全部序列都是 skip", () => {
  const current = {
    tier: "lean",
    counts: { roles: 3, agents: 4, enabledTables: 5 },
    series: [
      { id: "shared", metric: "primaryReadyMs", summary: { p95: 5000 }, empty: "filled" },
      { id: "only-current", metric: "primaryReadyMs", summary: { p95: 90 }, empty: "filled" }
    ]
  };
  const previous = {
    tier: "scale",
    counts: { roles: 3, agents: 4, enabledTables: 5 },
    series: [
      { id: "shared", metric: "primaryReadyMs", summary: { p95: 100 }, empty: "filled" },
      { id: "only-previous", metric: "primaryReadyMs", summary: { p95: 80 }, empty: "filled" }
    ]
  };
  const result = compareReports(current, previous);
  assert.equal(result.status, "skip");
  const byId = new Map(result.series.map((entry) => [entry.id, entry]));
  assert.equal(byId.get("shared").status, "skip");
  assert.equal(byId.get("only-current").status, "skip");
  assert.equal(byId.get("only-previous").status, "skip");
});
