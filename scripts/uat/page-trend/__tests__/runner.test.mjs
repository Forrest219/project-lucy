#!/usr/bin/env node
/**
 * REQ-0146 runner 单测：D18 apiMs 窗口、只读方法守卫、轮次状态机（预热／失败／不可见）、
 * tab 计划归属与 LATEST 解析。不启动浏览器、不连 demo。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import {
  EXCLUDED_API_PATHS,
  VISIBILITY_RETRY_MAX,
  isDisallowedWrite,
  joinTabPlans,
  pickApiTimings,
  resolveLatestReport,
  sampleSeries,
  toReadySpec
} from "../runner.mjs";
import { loadPageModules } from "../registry.mjs";

const PAGE_TREND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("D18 pickApiTimings：只保留窗口内、responseEnd>0 的同源 /api/ 请求，取单次最慢", () => {
  const entries = [
    { name: "http://127.0.0.1:55176/api/admin/roles", requestStart: 5, responseEnd: 40 },
    { name: "http://127.0.0.1:55176/api/admin/agents", requestStart: 10, responseEnd: 25 },
    { name: "http://127.0.0.1:55176/api/livez", requestStart: 1, responseEnd: 3 },
    { name: "http://127.0.0.1:55176/api/admin/ui-usage/page-view", requestStart: 2, responseEnd: 4 },
    { name: "http://127.0.0.1:55176/api/admin/ui-usage/catalog-navigation-event", requestStart: 2, responseEnd: 6 },
    { name: "http://127.0.0.1:55176/api/admin/config", requestStart: 30, responseEnd: 0 }, // responseEnd=0 → 排除
    { name: "http://127.0.0.1:55176/api/admin/late", requestStart: 50, responseEnd: 90 },  // 晚于就绪 → 排除
    { name: "http://127.0.0.1:55176/api/early", requestStart: 1, responseEnd: 4 },         // 早于时钟起点 → 排除
    { name: "http://evil.example/api/admin/x", requestStart: 1, responseEnd: 9 }           // 由页内过滤同源，此处仍按路径保留
  ];
  const result = pickApiTimings(entries, { clockStart: 2, readyNow: 60 });
  assert.equal(result.apiCount, 2); // roles、agents（evil.example 起点早于时钟起点，被窗口排除；同源过滤在页内完成）
  assert.equal(result.apiMs, 35); // max(40-5, 25-10) = 35
});

test("D18 pickApiTimings：0 条记 null，且排除路径清单正确", () => {
  assert.deepEqual(pickApiTimings([{ name: "http://x/api/livez", requestStart: 0, responseEnd: 5 }], { clockStart: 0, readyNow: 10 }), {
    apiMs: null,
    apiCount: 0
  });
  assert.deepEqual(EXCLUDED_API_PATHS, ["/api/livez", "/api/admin/ui-usage/page-view", "/api/admin/ui-usage/catalog-navigation-event"]);
});

test("SC-07 只读守卫：GET/HEAD、遥测、进页探测与 dryRun 预览放行；真实写入判失败", () => {
  assert.equal(isDisallowedWrite("GET", "/api/admin/roles"), false);
  assert.equal(isDisallowedWrite("head", "/api/health"), false);
  assert.equal(isDisallowedWrite("POST", "/api/admin/ui-usage/page-view"), false);
  assert.equal(isDisallowedWrite("POST", "/api/admin/ui-usage/catalog-navigation-event"), false);
  assert.equal(isDisallowedWrite("POST", "/api/connections/demo-mysql/test"), false);
  assert.equal(isDisallowedWrite("POST", "/api/admin/roles/preview-row-policy"), false);
  assert.equal(isDisallowedWrite("POST", "/api/admin/row-policy/templates/batch"), false);
  assert.equal(isDisallowedWrite("PUT", "/api/sources/a/b/c", { dryRun: true, patch: {} }), false);
  assert.equal(isDisallowedWrite("POST", "/api/sources/a/b/c/import", { dryRun: true, yaml: "x" }), false);
  assert.equal(isDisallowedWrite("POST", "/api/admin/roles"), true);
  assert.equal(isDisallowedWrite("POST", "/api/connections"), true);
  assert.equal(isDisallowedWrite("PUT", "/api/sources/a/b/c"), true);
  assert.equal(isDisallowedWrite("PUT", "/api/sources/a/b/c", { dryRun: false, patch: {} }), true);
  assert.equal(isDisallowedWrite("PATCH", "/api/admin/roles/x"), true);
  assert.equal(isDisallowedWrite("DELETE", "/api/admin/agents/y"), true);
});

test("D9 轮次状态机：预热 1 轮不进统计；预热超时只进 warmupFailures；默认 20 轮", async () => {
  let calls = 0;
  const result = await sampleSeries({
    rounds: 20,
    runRound: async (isWarmup) => {
      calls += 1;
      if (isWarmup && calls === 1) return { ok: false }; // 首次预热超时，重采成功
      return { ok: true, sample: { primaryReadyMs: 100, apiMs: null, apiCount: 0, empty: false } };
    }
  });
  assert.equal(result.samples.length, 20);
  assert.equal(result.warmupFailures, 1);
  assert.equal(result.failures, 0);
  assert.equal(calls, 22);
  assert.ok(result.samples.every((sample) => sample.primaryReadyMs === 100));
});

test("D9 预热重试有上限：连续失败的预热在 5 次后停止采样，且不算正式失败", async () => {
  const result = await sampleSeries({
    rounds: 20,
    runRound: async () => ({ ok: false })
  });
  assert.equal(result.warmupFailures, 5);
  assert.equal(result.failures, 0);
  assert.equal(result.samples.length, 0);
});

test("D9 正式轮失败：failures 加一且停止采样；不再编造毫秒", async () => {
  let calls = 0;
  const result = await sampleSeries({
    rounds: 20,
    runRound: async (isWarmup) => {
      calls += 1;
      if (isWarmup) return { ok: true, sample: { primaryReadyMs: 1, apiMs: null, apiCount: 0, empty: false } };
      calls += 0;
      if (resultStop()) return { ok: false };
      return { ok: true, sample: { primaryReadyMs: 100, apiMs: null, apiCount: 0, empty: false } };
      function resultStop() {
        return calls > 5;
      }
    }
  });
  assert.equal(result.failures, 1);
  assert.equal(result.samples.length, 4);
  assert.equal(result.warmupFailures, 0);
});

test("D3 单轮 20 秒不可见：记入正式 failures 并停止；不编造毫秒", async () => {
  const result = await sampleSeries({
    rounds: 20,
    runRound: async () => ({ invisible: true })
  });
  assert.equal(result.failures, 1);
  assert.equal(result.samples.length, 0);
});

test("D3 预热轮 20 秒不可见同样记入正式 failures 并停止（D9 预热超时豁免不覆盖不可见）", async () => {
  let warmupCalls = 0;
  const result = await sampleSeries({
    rounds: 20,
    runRound: async (isWarmup) => {
      if (isWarmup) warmupCalls += 1;
      return { invisible: true };
    }
  });
  assert.equal(result.failures, 1);
  assert.equal(result.warmupFailures, 0);
  assert.equal(warmupCalls, 1);
  assert.equal(result.samples.length, 0);
});

test("D18 pickApiTimings：排除路径精确匹配（/api/livezXXX 不受 /api/livez 排除影响，F-16）", () => {
  const result = pickApiTimings(
    [
      { name: "http://x/api/livez", requestStart: 0, responseEnd: 5 },
      { name: "http://x/api/livezXXX", requestStart: 0, responseEnd: 7 }
    ],
    { clockStart: 0, readyNow: 10 }
  );
  assert.equal(result.apiCount, 1);
  assert.equal(result.apiMs, 7);
});

test("F-08 sampleSeries：致命失败（fatal）在预热轮立即计入正式 failures 并停止，不被预热重试豁免", async () => {
  let calls = 0;
  const result = await sampleSeries({
    rounds: 20,
    runRound: async () => {
      calls += 1;
      return { ok: false, fatal: true, reason: "清理失败" };
    }
  });
  assert.equal(result.failures, 1);
  assert.equal(result.warmupFailures, 0);
  assert.equal(result.samples.length, 0);
  assert.equal(calls, 1);
});

test("F-14 sampleSeries：retry（作废重采）不进统计不进 failures；超过上限按不可见失败", async () => {
  let calls = 0;
  const retried = await sampleSeries({
    rounds: 3,
    warmup: 0,
    runRound: async () => {
      calls += 1;
      if (calls === 1) return { retry: true };
      return { ok: true, sample: { primaryReadyMs: 10, apiMs: null, apiCount: 0, empty: false } };
    }
  });
  assert.equal(retried.samples.length, 3);
  assert.equal(retried.failures, 0);
  assert.equal(calls, 4);

  let alwaysRetry = 0;
  const exhausted = await sampleSeries({
    rounds: 3,
    runRound: async () => {
      alwaysRetry += 1;
      return { retry: true };
    }
  });
  assert.equal(exhausted.failures, 1);
  assert.equal(alwaysRetry, VISIBILITY_RETRY_MAX + 1);
});

test("F-02 toReadySpec：统一 waitReadyInPage 的 canonical 形状（ready.any 顶层化、gone 保留）", () => {
  const spec = toReadySpec({ any: ["#a"], gone: ["#drawer"] }, { emptySelector: "#empty", timeoutMs: 1234 });
  assert.deepEqual(spec.ready.any, ["#a"]);
  assert.deepEqual(spec.gone, ["#drawer"]);
  assert.equal(spec.emptySelector, "#empty");
  assert.equal(spec.timeoutMs, 1234);
  // 旧顶层写法与对象写法都接受
  assert.deepEqual(toReadySpec({ ready: { any: ["#b"] } }).ready.any, ["#b"]);
  assert.deepEqual(toReadySpec(["#c"]).ready.any, ["#c"]);
  assert.deepEqual(toReadySpec(null).gone, []);
});

test("SC-02/D6 tab 计划：全部 measure 行被恰好归属；动态 tab 按 tab 键各一条", async () => {
  const inventory = JSON.parse(readFileSync(path.join(PAGE_TREND_ROOT, "tab-inventory.json"), "utf8"));
  const { modules } = await loadPageModules();
  const plans = joinTabPlans(inventory, modules);
  assert.deepEqual(plans.unowned, []);
  const measureRows = inventory.rows.filter((row) => row.mode === "measure");
  const expectedSeries = measureRows.flatMap((row) => row.tabs.map((tab) => `tab:${row.source}::${row.tablist}::${tab.key}`));
  const actualSeries = [...plans.pageTabs.values(), ...plans.detailTabs.values()].flat().map((plan) => plan.seriesId);
  assert.deepEqual([...actualSeries].sort(), [...expectedSeries].sort());
  // 动态 tablist（Role 权限编辑面）按 tab 键 5 条，不按 tablist 合并
  const roleTabs = plans.detailTabs.get("admin-roles") ?? [];
  assert.equal(roleTabs.length, 5);
  assert.deepEqual(roleTabs.map((plan) => plan.tabKey).sort(), ["overview", "rowPolicy", "tables", "tools", "usage"].sort());
  // AgentDetail 的 tab 带 panel 选择器；页面行 select 来自清单
  const agentTabs = plans.detailTabs.get("admin-agents") ?? [];
  assert.ok(agentTabs.every((plan) => plan.panel?.startsWith("#tab-panel-")));
  // F-10：每个 tab 计划都带同 tablist 内另一个键的选择器，供计时前切离
  for (const plan of [...plans.pageTabs.values(), ...plans.detailTabs.values()].flat()) {
    assert.ok(plan.siblingSelect, `tab 计划缺 siblingSelect：${plan.seriesId}`);
    assert.notEqual(plan.siblingSelect, plan.select);
  }
  const callTabs = plans.pageTabs.get("ops-calls") ?? [];
  assert.equal(callTabs.length, 4);
  assert.ok(callTabs.every((plan) => plan.select.includes("call-monitor-range")));
});

test("D15 resolveLatestReport：符号链接与单行目录名两种指针都能解析；缺失返回 null", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "wpt-latest-"));
  try {
    assert.equal(resolveLatestReport(root), null);

    mkdirSync(path.join(root, "run-a"));
    writeFileSync(path.join(root, "run-a", "report.json"), "{}", "utf8");
    symlinkSync("run-a", path.join(root, "LATEST"));
    assert.equal(resolveLatestReport(root), path.join(root, "run-a", "report.json"));

    rmSync(path.join(root, "LATEST"));
    writeFileSync(path.join(root, "LATEST"), "run-a\n", "utf8");
    assert.equal(resolveLatestReport(root), path.join(root, "run-a", "report.json"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("SC-04 报告序列命名稳定：document-load/spa-return 按 navTo，tab 按源文件+tablist+键", async () => {
  const inventory = JSON.parse(readFileSync(path.join(PAGE_TREND_ROOT, "tab-inventory.json"), "utf8"));
  const { modules } = await loadPageModules();
  const plans = joinTabPlans(inventory, modules);
  const overview = modules.find((module) => module.navTo === "/overview");
  assert.equal(`document-load:${overview.navTo}`, "document-load:/overview");
  const firstCallTab = (plans.pageTabs.get("ops-calls"))[0];
  assert.equal(firstCallTab.seriesId, "tab:webui/src/pages/ops/CallMonitor.tsx::时间窗口::1h");
});
