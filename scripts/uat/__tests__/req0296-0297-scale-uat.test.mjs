#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  computeEpochAnchorMs,
  createEpochRotationState,
  createRotationStopController,
  evaluateAagc04,
  resolveLoginCredentials,
  rotateEpochsOnce,
  runEpochRotationLoop,
  warmupAllWindows,
} from "../req0296-0297-scale-uat.mjs";

const baseArgs = () => ({
  rows: 1_050_000,
  probes: Array.from({ length: 10 }, () => ({ status: 200, ms: 12 })),
  calls: Array.from({ length: 10 }, () => ({ window: "24h", status: 200, ms: 40, summaryDegraded: false, total: 100, code: null })),
  windows: [{ label: "24h", days: 1 }],
  continuityBefore: { processRunId: "run-1", uncleanExitCount: 0, sinceMs: 1_700_000_000_000 },
  continuityAfter: { processRunId: "run-1", uncleanExitCount: 0, sinceMs: 1_700_000_000_000, lastUncleanExit: null },
  containerBefore: { startedAt: "2026-12-25T00:00:00Z", restartCount: 0, running: true },
  containerAfter: { startedAt: "2026-12-25T00:00:00Z", restartCount: 0, running: true },
  sinceMs: 1_700_000_000_000,
  warmupFailures: [],
});

test("evaluateAagc04：全部 200、livez 健康、processRunId 恒定且无 unclean_exit 时 PASS", () => {
  const r = evaluateAagc04(baseArgs());
  assert.equal(r.verdict, "PASS");
  assert.ok(r.checks.every((c) => c.pass));
  assert.deepEqual(r.failureReasons, []);
  assert.equal(r.summaryMetrics.totalCalls, 10);
  assert.equal(r.summaryMetrics.ok200, 10);
  assert.equal(r.summaryMetrics.count503, 0);
  assert.equal(r.summaryMetrics.ratio503, 0);
  assert.ok(r.warmup);
});

test("evaluateAagc04：出现 503 AUDIT_QUERY_BUSY 必判 FAIL（回归 2026-12-22 30,146 次 503 洗绿事故）", () => {
  const args = baseArgs();
  args.calls.push({ window: "24h", status: 503, ms: 3, summaryDegraded: null, total: null, code: "AUDIT_QUERY_BUSY" });
  const r = evaluateAagc04(args);
  assert.equal(r.verdict, "FAIL");
  const auditCheck = r.checks.find((c) => c.name.includes("100% HTTP 200"));
  assert.equal(auditCheck.pass, false);
  assert.equal(auditCheck.detail.count503, 1);
});

test("evaluateAagc04：2026-12-22 历史样本回放（30,146 次 503）必判 FAIL 且完整输出 non200/count503/ratio503", () => {
  const calls = [];
  for (let i = 0; i < 30_146; i += 1) {
    calls.push({ window: "24h", status: 503, ms: 5, summaryDegraded: null, total: null, code: "AUDIT_QUERY_BUSY" });
  }
  for (let i = 0; i < 204; i += 1) {
    calls.push({ window: "24h", status: 200, ms: 40, summaryDegraded: false, total: 100, code: null });
  }
  const r = evaluateAagc04({
    ...baseArgs(),
    calls,
    windows: [{ label: "24h", days: 1 }],
  });
  assert.equal(r.verdict, "FAIL");
  assert.equal(r.summaryMetrics.totalCalls, 30_350);
  assert.equal(r.summaryMetrics.ok200, 204);
  assert.equal(r.summaryMetrics.non200, 30_146);
  assert.equal(r.summaryMetrics.count503, 30_146);
  assert.equal(r.summaryMetrics.count5xx, 30_146);
  assert.ok(Math.abs(r.summaryMetrics.ratio503 - 30_146 / 30_350) < 1e-5);
  assert.deepEqual(r.statuses, { 503: 30_146, 200: 204 });
  const reasons = r.failureReasons.join(" | ");
  assert.match(reasons, /non200=30146\/30350/);
  assert.match(reasons, /count503=30146/);
  assert.match(reasons, /ratio503=99\.33%/);
  assert.equal(r.checks.find((c) => c.name.includes("100% HTTP 200")).pass, false);
});

test("evaluateAagc04：预热任一窗口非 200 记入 warmupFailures 并阻断 PASS", () => {
  const args = baseArgs();
  args.warmupFailures = [{ epoch: 0, anchorMs: 1_700_000_040_000, window: "24h", status: 503, code: "AUDIT_QUERY_BUSY", ms: 12 }];
  const r = evaluateAagc04(args);
  assert.equal(r.verdict, "FAIL");
  assert.equal(r.warmup.failureCount, 1);
  assert.equal(r.warmup.failures.length, 1);
  assert.equal(r.checks.find((c) => c.name.includes("100% HTTP 200")).pass, false);
  assert.ok(r.failureReasons.some((x) => x.includes("warmupFailures=1")));
});

test("evaluateAagc04：容器未重启但 processRunId 变更或 unclean_exit_detected > 0 必判 FAIL", () => {
  const args = baseArgs();
  args.continuityAfter = { processRunId: "run-2", uncleanExitCount: 2, sinceMs: 1_700_000_000_000, lastUncleanExit: { detectedAt: "2026-12-25T00:01:00Z" } };
  const r = evaluateAagc04(args);
  assert.equal(r.verdict, "FAIL");
  const contCheck = r.checks.find((c) => c.name.includes("processRunId"));
  assert.equal(contCheck.pass, false);
});

test("Epoch 轮换：anchor_0 递减 60s，新键严格早于当前键且序列预热全部窗口", async () => {
  const anchor0 = 1_700_000_040_000;
  const windows = [{ label: "24h", days: 1 }, { label: "7d", days: 7 }, { label: "30d", days: 30 }];
  const state = createEpochRotationState(anchor0);
  assert.equal(computeEpochAnchorMs(anchor0, 0), anchor0);
  assert.equal(computeEpochAnchorMs(anchor0, 1), anchor0 - 60_000);
  assert.equal(computeEpochAnchorMs(anchor0, 2), anchor0 - 120_000);

  const calls = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const callSummary = async (anchorMs, win) => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    calls.push({ anchorMs, window: win.label });
    await new Promise((r) => setTimeout(r, 1));
    inFlight -= 1;
    return { status: 200, ms: 5, code: null };
  };
  const failures = [];
  const res = await rotateEpochsOnce({
    state,
    windows,
    callSummary,
    onFailure: (f) => failures.push(f),
  });
  assert.equal(res.allOk, true);
  assert.equal(state.epoch, 1);
  assert.equal(state.activeAnchorMs, anchor0 - 60_000);
  assert.equal(calls.length, 3);
  assert.ok(calls.every((c) => c.anchorMs === anchor0 - 60_000));
  assert.deepEqual(calls.map((c) => c.window), ["24h", "7d", "30d"]);
  assert.equal(maxInFlight, 1, "单路串行预热，冷未命中并发严格 = 1");
  assert.equal(failures.length, 0);

  // 第二次轮换继续递减并切换
  await rotateEpochsOnce({ state, windows, callSummary, onFailure: (f) => failures.push(f) });
  assert.equal(state.epoch, 2);
  assert.equal(state.activeAnchorMs, anchor0 - 120_000);
});

test("Epoch 轮换：任一窗口预热非 200 时不切换 activeAnchorMs 并记录 failure", async () => {
  const anchor0 = 1_700_000_040_000;
  const windows = [{ label: "24h", days: 1 }, { label: "7d", days: 7 }, { label: "30d", days: 30 }];
  const state = createEpochRotationState(anchor0);
  state.activeAnchorMs = anchor0 - 60_000;
  state.epoch = 1;
  const failures = [];
  const callSummary = async (anchorMs, win) => {
    if (win.label === "7d") return { status: 503, ms: 8, code: "AUDIT_QUERY_BUSY" };
    return { status: 200, ms: 5, code: null };
  };
  const res = await rotateEpochsOnce({
    state,
    windows,
    callSummary,
    onFailure: (f) => failures.push(f),
  });
  assert.equal(res.allOk, false);
  assert.equal(res.epoch, 2);
  assert.equal(state.epoch, 2);
  assert.equal(state.activeAnchorMs, anchor0 - 60_000, "新桶未全部预热成功时不得切换 activeAnchorMs");
  assert.equal(failures.length, 1);
  assert.equal(failures[0].window, "7d");
  assert.equal(failures[0].status, 503);
  assert.equal(failures[0].epoch, 2);
});

test("Epoch 轮换：warmupAllWindows 逐窗记录失败，runEpochRotationLoop 按间隔轮换并在停止信号后退出", async () => {
  const windows = [{ label: "24h", days: 1 }];
  const failures = [];
  const allOk = await warmupAllWindows({
    epoch: 0,
    anchorMs: 1_700_000_040_000,
    windows,
    callSummary: async () => ({ status: 500, ms: 3, code: "INTERNAL" }),
    onFailure: (f) => failures.push(f),
  });
  assert.equal(allOk, false);
  assert.equal(failures.length, 1);

  const anchor0 = 1_700_000_040_000;
  const state = createEpochRotationState(anchor0);
  let rotations = 0;
  let stop = false;
  const sleepFn = async () => {
    rotations += 1;
    if (rotations >= 3) stop = true;
  };
  await runEpochRotationLoop({
    state,
    windows,
    callSummary: async () => ({ status: 200, ms: 2, code: null }),
    intervalMs: 20_000,
    shouldStop: () => stop,
    sleepFn,
  });
  assert.equal(rotations, 3);
  assert.equal(state.epoch, 2);
  assert.equal(state.activeAnchorMs, anchor0 - 120_000);
});

test("warmupAllWindows：shouldStop 为真时不再发起后续窗口请求且不视为全部预热成功", async () => {
  const seen = [];
  let stop = false;
  const allOk = await warmupAllWindows({
    epoch: 1,
    anchorMs: 1_700_000_040_000,
    windows: [{ label: "24h", days: 1 }, { label: "7d", days: 7 }, { label: "30d", days: 30 }],
    callSummary: async (anchorMs, win) => {
      seen.push(win.label);
      stop = true;
      return { status: 200, ms: 5, code: null };
    },
    shouldStop: () => stop,
  });
  assert.deepEqual(seen, ["24h"]);
  assert.equal(allOk, false);
});

test("Epoch 轮换：fixed-rate 20s 节拍按首窗完成时刻扣除预热耗时（15200ms 而非 20000ms）", async () => {
  const anchor0 = 1_700_000_040_000;
  const windows = [{ label: "24h", days: 1 }, { label: "7d", days: 7 }, { label: "30d", days: 30 }];
  const state = createEpochRotationState(anchor0);
  let clock = 1_000_000;
  state.activeFirstWarmedAtMs = clock;
  const sleeps = [];
  let stop = false;
  const callSummary = async () => {
    // 单窗冷查耗时统一 2.4s：首窗 2.4s，后两窗合计 4.8s
    clock += 2_400;
    return { status: 200, ms: 2_400, code: null };
  };
  const sleepFn = async (ms) => {
    sleeps.push(ms);
    clock += ms;
    if (sleeps.length >= 2) stop = true;
  };
  await runEpochRotationLoop({
    state,
    windows,
    callSummary,
    intervalMs: 20_000,
    shouldStop: () => stop,
    sleepFn,
    now: () => clock,
  });
  assert.deepEqual(sleeps, [20_000, 15_200]);
  assert.equal(state.epoch, 1);
  assert.equal(state.activeAnchorMs, anchor0 - 60_000);
  assert.equal(state.activeFirstWarmedAtMs, 1_000_000 + 20_000 + 2_400);
});

test("Epoch 轮换：单次轮换预热失败时退避完整 intervalMs，不以 waitMs=0 空转重试", async () => {
  const anchor0 = 1_700_000_040_000;
  const windows = [{ label: "24h", days: 1 }, { label: "7d", days: 7 }];
  const state = createEpochRotationState(anchor0);
  let clock = 1_000_000;
  state.activeFirstWarmedAtMs = clock;
  const sleeps = [];
  let stop = false;
  const callSummary = async () => {
    clock += 5_000;
    return { status: 503, ms: 5_000, code: "AUDIT_QUERY_BUSY" };
  };
  const sleepFn = async (ms) => {
    sleeps.push(ms);
    clock += ms;
    if (sleeps.length >= 3) stop = true;
  };
  await runEpochRotationLoop({
    state,
    windows,
    callSummary,
    intervalMs: 20_000,
    shouldStop: () => stop,
    sleepFn,
    now: () => clock,
  });
  assert.deepEqual(sleeps, [20_000, 20_000, 20_000]);
  assert.equal(state.activeAnchorMs, anchor0);
});

test("createRotationStopController：stopRotator 在长间隔下立即清理定时器退出，不挂起事件循环", async () => {
  const controller = createRotationStopController();
  const started = performance.now();
  const sleepPromise = controller.interruptibleSleep(60_000);
  setTimeout(() => controller.stopRotator(), 20);
  await sleepPromise;
  const elapsed = performance.now() - started;
  assert.equal(controller.isStopped(), true);
  assert.ok(elapsed < 1000, `期望 stopRotator 后立即退出，实际 ${elapsed}ms`);
  // 停止后再次休眠应立即返回
  const t2 = performance.now();
  await controller.interruptibleSleep(60_000);
  assert.ok(performance.now() - t2 < 100);
});

test("evaluateAagc04：before.serverNowMs 为 null 时 sinceMs 只回退一次 -1000ms", () => {
  const rawSince = 1_700_000_000_000;
  const r = evaluateAagc04({
    ...baseArgs(),
    continuityBefore: { processRunId: "run-1", uncleanExitCount: 0, serverNowMs: null, sinceMs: rawSince },
    continuityAfter: { processRunId: "run-1", uncleanExitCount: 0, sinceMs: rawSince, lastUncleanExit: null },
    sinceMs: rawSince,
  });
  assert.equal(r.continuity.detail.effectiveSinceMs, rawSince - 1000);
  assert.equal(r.verdict, "PASS");
});

test("resolveLoginCredentials：优先 LUCY_DEMO_ADMIN_*，其次 LUCY_DEMO_LOGIN_FILE，最后回退 .owner-password", (t) => {
  assert.deepEqual(
    resolveLoginCredentials({ LUCY_DEMO_ADMIN_ID: "env-id", LUCY_DEMO_ADMIN_PASSWORD: "env-pw" }, "/nonexistent"),
    { adminId: "env-id", password: "env-pw" },
  );

  const dir = mkdtempSync(path.join(tmpdir(), "aagc04-cred-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const loginFile = path.join(dir, "login.txt");
  writeFileSync(loginFile, "姓名：文件账号\n密码：文件密码\n");
  assert.deepEqual(
    resolveLoginCredentials({ LUCY_DEMO_LOGIN_FILE: loginFile }, null),
    { adminId: "文件账号", password: "文件密码" },
  );
  writeFileSync(path.join(dir, ".owner-password"), "fallback-pw\n");
  assert.deepEqual(
    resolveLoginCredentials({}, dir),
    { adminId: "uatowner0296", password: "fallback-pw" },
  );
});
