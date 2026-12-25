#!/usr/bin/env node
/**
 * stability-sentinel.mjs 单测：全内存 mock fetch，按 webui/server/index.ts 真实
 * `/api/health` 响应结构（uptimeS、eventLoop.{p99Ms,maxMs}、displayBusy.{busy,graceServes}、
 * selfHeal）验证参数解析、字段提取、observe/gate 双模式、4 类硬红线与 B4/B5 回归。
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyTick,
  DEFAULT_GATE_THRESHOLDS,
  evaluateGate,
  extractHealthSnapshot,
  parseArgs,
  runSentinel,
} from "../stability-sentinel.mjs";
import { buildSoakSentinelArgs } from "../lib/soak-sentinel-companion.mjs";

function makeSample(overrides = {}) {
  const base = {
    ts: "2026-11-26T03:00:00.000Z",
    tick: 0,
    livez: { status: 200, ms: 12, error: null },
    readyz: { status: 200, ms: 18, ok: true, reason: null, dataStatus: "ok", error: null },
    health: {
      status: 200,
      ms: 25,
      error: null,
      snapshot: {
        status: "ok",
        gitSha: "f5f2eb95c600",
        uptimeS: 120,
        eventLoop: { p99Ms: 22, maxMs: 85 },
        selfHeal: { enabled: true, phase: "normal", stuckDomain: null, failingForMs: 0, restartSuppressed: false, lastProbe: null, lastEvent: null },
        displayBusy: { busy: 0, graceServes: 0, byReason: {}, recentCount: 0 },
        mcpCapacity: null,
      },
    },
    mcp: { status: 401, ms: 15, error: null },
    login: { status: 200, ms: 40, ok: true, error: null },
    runtime: {
      processRunId: "run-stable",
      uncleanExitCount: 0,
      lastUncleanExitDetectedAt: null,
      serverNowMs: Date.parse("2026-11-26T03:00:00.000Z"),
    },
  };
  return {
    ...base,
    ...overrides,
    livez: { ...base.livez, ...(overrides.livez || {}) },
    readyz: { ...base.readyz, ...(overrides.readyz || {}) },
    runtime: overrides.runtime === null ? null : { ...base.runtime, ...(overrides.runtime || {}) },
    health: {
      ...base.health,
      ...(overrides.health || {}),
      snapshot: overrides.health?.snapshot === null
        ? null
        : {
            ...base.health.snapshot,
            ...(overrides.health?.snapshot || {}),
            eventLoop: { ...base.health.snapshot.eventLoop, ...(overrides.health?.snapshot?.eventLoop || {}) },
            selfHeal: overrides.health?.snapshot?.selfHeal === null
              ? null
              : { ...base.health.snapshot.selfHeal, ...(overrides.health?.snapshot?.selfHeal || {}) },
          },
    },
  };
}

test("parseArgs：observe/gate 默认间隔与非法参数拒绝", () => {
  const obs = parseArgs(["--mode", "observe"], {});
  assert.equal(obs.mode, "observe");
  assert.equal(obs.intervalMs, 30_000);

  const gate = parseArgs(["--mode=gate", "--samples=5", "--p99-threshold-ms=200", "--allow-unauthenticated-no-continuity"], {});
  assert.equal(gate.mode, "gate");
  assert.equal(gate.intervalMs, 15_000);
  assert.equal(gate.samples, 5);
  assert.equal(gate.p99ThresholdMs, 200);
  assert.equal(gate.allowUnauthenticatedNoContinuity, true);

  const missingCreds = parseArgs(["--mode=gate", "--samples=1"], {});
  assert.ok(missingCreds.error);
  assert.match(missingCreds.error, /凭据|continuity|container|admin/i);

  const containerMissing = parseArgs(["--mode=gate", "--continuity-mode=container", "--allow-unauthenticated-no-continuity"], {});
  assert.ok(containerMissing.error);

  const containerOk = parseArgs(["--mode=gate", "--continuity-mode=container", "--container=lucy-1"], {});
  assert.equal(containerOk.continuityMode, "container");
  assert.equal(containerOk.container, "lucy-1");
  assert.ok(!containerOk.error);

  assert.ok(parseArgs(["--mode=bad"], {}).error);
  assert.ok(parseArgs(["--samples=0"], {}).error);
  assert.ok(parseArgs(["--unknown"], {}).error);
});

test("extractHealthSnapshot：按 index.ts 真实 /api/health 契约提取 uptimeS/eventLoop/displayBusy/selfHeal", () => {
  const snap = extractHealthSnapshot({
    ok: true,
    data: {
      status: "ok",
      gitSha: "f5f2eb95c600",
      uptimeS: 420,
      eventLoop: { p99Ms: 1054.3, maxMs: 1634.7, windowSeconds: 60 },
      selfHeal: { enabled: true, phase: "stuck", stuckDomain: "mcp", failingForMs: 65000, restartSuppressed: false },
      displayBusy: { busy: 4, graceServes: 2, byReason: { metadata_overdue: 4 }, recent: [{ uptimeS: 180 }] },
      ktxRuntime: { ready: true, status: "ready" },
    },
  });
  assert.equal(snap.gitSha, "f5f2eb95c600");
  assert.equal(snap.uptimeS, 420);
  assert.equal(snap.eventLoop.p99Ms, 1054.3);
  assert.equal(snap.eventLoop.maxMs, 1634.7);
  assert.equal(snap.selfHeal.phase, "stuck");
  assert.equal(snap.selfHeal.stuckDomain, "mcp");
  assert.equal(snap.displayBusy.busy, 4);
  assert.equal(snap.displayBusy.graceServes, 2);
});

test("evaluateGate：全绿样本 PASS；0 样本 FAIL", () => {
  const pass = evaluateGate([
    makeSample({ tick: 0, health: { snapshot: { uptimeS: 100 } } }),
    makeSample({ tick: 1, health: { snapshot: { uptimeS: 115 } } }),
  ], DEFAULT_GATE_THRESHOLDS, { requireContinuity: true, anchorStartMs: Date.parse("2026-11-26T02:00:00.000Z") });
  assert.equal(pass.verdict, "PASS");
  assert.equal(pass.violations.length, 0);
  assert.equal(pass.continuityVerified, true);

  const empty = evaluateGate([]);
  assert.equal(empty.verdict, "FAIL");
});

test("evaluateGate（B4）：KTX reload 窗口 health.status=degraded 且 readyz=200 不误报 FAIL", () => {
  const r = evaluateGate([
    makeSample({ tick: 0, readyz: { status: 200, ok: true, dataStatus: "degraded" }, health: { snapshot: { status: "degraded", uptimeS: 100 } } }),
    makeSample({ tick: 1, readyz: { status: 200, ok: true, dataStatus: "ok" }, health: { snapshot: { status: "ok", uptimeS: 115 } } }),
  ]);
  assert.equal(r.verdict, "PASS");
  assert.equal(r.metrics.degradedTicks, 1);
});

test("evaluateGate：503/502、登录失败、uptimeS 隐性重启、自愈触发、连续 p99 与单次 max 均判 FAIL", () => {
  // 1) 503 入口失败
  const r503 = evaluateGate([makeSample({ readyz: { status: 503, ok: false, reason: "stuck" } })]);
  assert.equal(r503.verdict, "FAIL");
  assert.ok(r503.violations.some((v) => v.rule === "http_availability"));

  // 2) 登录失败
  const rLogin = evaluateGate([makeSample({ login: { status: 503, ms: 45, ok: false, error: "http_503" } })]);
  assert.equal(rLogin.verdict, "FAIL");
  assert.ok(rLogin.violations.some((v) => v.rule === "login_availability"));

  // 3) B1: uptimeS 回退（隐性重启）
  const rRestart = evaluateGate([
    makeSample({ tick: 0, health: { snapshot: { uptimeS: 500 } } }),
    makeSample({ tick: 1, health: { snapshot: { uptimeS: 12 } } }),
  ]);
  assert.equal(rRestart.verdict, "FAIL");
  assert.ok(rRestart.violations.some((v) => v.rule === "unexpected_restart"));

  // 4) P1-81 自愈触发
  const rHeal = evaluateGate([
    makeSample({ health: { snapshot: { selfHeal: { phase: "stuck", stuckDomain: "mcp" } } } }),
  ]);
  assert.equal(rHeal.verdict, "FAIL");
  assert.ok(rHeal.violations.some((v) => v.rule === "self_heal_triggered"));

  // 5) 连续 3 轮 eventLoop p99 > 250ms（2 轮不触发，3 轮触发）
  const twoP99 = evaluateGate([
    makeSample({ tick: 0, health: { snapshot: { eventLoop: { p99Ms: 300, maxMs: 400 } } } }),
    makeSample({ tick: 1, health: { snapshot: { eventLoop: { p99Ms: 310, maxMs: 420 } } } }),
    makeSample({ tick: 2, health: { snapshot: { eventLoop: { p99Ms: 25, maxMs: 80 } } } }),
  ]);
  assert.equal(twoP99.verdict, "PASS");

  const threeP99 = evaluateGate([
    makeSample({ tick: 0, health: { snapshot: { eventLoop: { p99Ms: 300, maxMs: 400 } } } }),
    makeSample({ tick: 1, health: { snapshot: { eventLoop: { p99Ms: 310, maxMs: 420 } } } }),
    makeSample({ tick: 2, health: { snapshot: { eventLoop: { p99Ms: 280, maxMs: 450 } } } }),
  ]);
  assert.equal(threeP99.verdict, "FAIL");
  assert.ok(threeP99.violations.some((v) => v.rule === "event_loop_p99"));

  // 6) 单次 eventLoop max > 1000ms
  const maxSpike = evaluateGate([
    makeSample({ health: { snapshot: { eventLoop: { p99Ms: 90, maxMs: 1250 } } } }),
  ]);
  assert.equal(maxSpike.verdict, "FAIL");
  assert.ok(maxSpike.violations.some((v) => v.rule === "event_loop_max"));
});

test("classifyTick：observe 模式准确标注 crit/warn 与 flags", () => {
  const state = { lastUptimeS: 300 };
  const s = makeSample({
    health: { snapshot: { uptimeS: 10, selfHeal: { phase: "unhealthy", restartSuppressed: true } } },
  });
  const c = classifyTick(s, state, DEFAULT_GATE_THRESHOLDS);
  assert.equal(c.level, "crit");
  assert.ok(c.flags.includes("restart_uptime_reset"));
  assert.ok(c.flags.includes("self_heal_suppressed"));
});

test("runSentinel（B5）：睡眠期间收到停止信号立刻唤醒退出，不等待整轮 intervalMs", async () => {
  const mockFetchOk = async (url) => {
    const body = String(url).endsWith("/api/health")
      ? { ok: true, data: { status: "ok", gitSha: "f5f2eb95c600", uptimeS: 100, eventLoop: { p99Ms: 21, maxMs: 80 }, selfHeal: { enabled: true, phase: "normal", restartSuppressed: false }, displayBusy: { busy: 0, graceServes: 0, recent: [] } } }
      : { ok: true, data: { status: "ok" } };
    return { status: 200, text: async () => JSON.stringify(body) };
  };
  const ac = new AbortController();
  const opts = parseArgs(["--mode=gate", "--interval-ms=60000", "--samples=10", "--quiet", "--allow-unauthenticated-no-continuity"], {});
  const started = performance.now();
  setTimeout(() => ac.abort(), 30);
  const res = await runSentinel(opts, { fetch: mockFetchOk, registerSignals: false, stopSignal: ac.signal }, { log: () => {}, error: () => {} });
  const elapsed = performance.now() - started;
  assert.equal(res.exitCode, 0);
  assert.equal(res.summary.sampleCount, 1);
  assert.equal(res.summary.continuityVerified, false);
  assert.ok(elapsed < 1000, `期望可中断睡眠在 <1s 内退出，实际 ${elapsed}ms`);
});

test("runSentinel：gate 模式全绿返回 exit 0，故障返回 exit 1；observe 模式故障仍返回 exit 0", async () => {
  const mockFetchOk = async (url) => {
    const body = url.endsWith("/api/health")
      ? { ok: true, data: { status: "ok", gitSha: "f5f2eb95c600", uptimeS: 100, eventLoop: { p99Ms: 21, maxMs: 80 }, selfHeal: { enabled: true, phase: "normal", restartSuppressed: false }, displayBusy: { busy: 0, graceServes: 0, recent: [] } } }
      : { ok: true, data: { status: "ok" } };
    return { status: 200, text: async () => JSON.stringify(body) };
  };
  const mockFetch503 = async () => ({ status: 503, text: async () => "503 Service Temporarily Unavailable" });

  const io = { log: () => {}, error: () => {} };
  const okOpts = parseArgs(["--mode=gate", "--samples=2", "--interval-ms=1", "--quiet", "--allow-unauthenticated-no-continuity"], {});
  const okRes = await runSentinel(okOpts, { fetch: mockFetchOk, sleep: async () => {}, registerSignals: false }, io);
  assert.equal(okRes.exitCode, 0);
  assert.equal(okRes.summary.verdict, "PASS");
  assert.equal(okRes.summary.continuityVerified, false);

  const failRes = await runSentinel(okOpts, { fetch: mockFetch503, sleep: async () => {}, registerSignals: false }, io);
  assert.equal(failRes.exitCode, 1);
  assert.equal(failRes.summary.verdict, "FAIL");

  const obsOpts = parseArgs(["--mode=observe", "--samples=1", "--interval-ms=1", "--quiet"], {});
  const obsRes = await runSentinel(obsOpts, { fetch: mockFetch503, sleep: async () => {}, registerSignals: false }, io);
  assert.equal(obsRes.exitCode, 0);
  assert.equal(obsRes.summary.verdict, "FAIL");
});

test("evaluateGate：requireContinuity 时缺失 runtime / processRunId / uncleanExitCount 判 continuity_unverified", () => {
  const missing = evaluateGate([makeSample({ runtime: null })], DEFAULT_GATE_THRESHOLDS, { requireContinuity: true });
  assert.equal(missing.verdict, "FAIL");
  assert.ok(missing.violations.some((v) => v.rule === "continuity_unverified"));

  const noId = evaluateGate(
    [makeSample({ runtime: { processRunId: null, uncleanExitCount: 0 } })],
    DEFAULT_GATE_THRESHOLDS,
    { requireContinuity: true },
  );
  assert.ok(noId.violations.some((v) => v.rule === "continuity_unverified"));
  assert.equal(noId.continuityVerified, false);
});

test("evaluateGate：processRunId 漂移与 unclean_exit_detected / lastUncleanExitDetectedAt 判 FAIL", () => {
  const changed = evaluateGate([
    makeSample({ tick: 0, runtime: { processRunId: "run-a", uncleanExitCount: 0 } }),
    makeSample({ tick: 1, runtime: { processRunId: "run-b", uncleanExitCount: 0 } }),
  ], DEFAULT_GATE_THRESHOLDS, { requireContinuity: true, anchorStartMs: Date.parse("2026-11-26T02:00:00.000Z") });
  assert.equal(changed.verdict, "FAIL");
  assert.ok(changed.violations.some((v) => v.rule === "process_run_id_changed"));

  const unclean = evaluateGate(
    [makeSample({ runtime: { processRunId: "run-a", uncleanExitCount: 2 } })],
    DEFAULT_GATE_THRESHOLDS,
    { requireContinuity: true, anchorStartMs: Date.parse("2026-11-26T02:00:00.000Z") },
  );
  assert.ok(unclean.violations.some((v) => v.rule === "unclean_exit_detected"));

  const last = evaluateGate(
    [makeSample({
      runtime: {
        processRunId: "run-a",
        uncleanExitCount: 0,
        lastUncleanExitDetectedAt: Date.parse("2026-11-26T03:00:00.000Z"),
      },
    })],
    DEFAULT_GATE_THRESHOLDS,
    { requireContinuity: true, anchorStartMs: Date.parse("2026-11-26T02:00:00.000Z") },
  );
  assert.ok(last.violations.some((v) => v.rule === "unclean_exit_detected"));
});

test("runSentinel：诊断 500 判 continuity_unverified；带凭据全绿则 continuityVerified true", async () => {
  const healthBody = {
    ok: true,
    data: {
      status: "ok",
      gitSha: "f5f2eb95c600",
      uptimeS: 100,
      eventLoop: { p99Ms: 21, maxMs: 80 },
      selfHeal: { enabled: true, phase: "normal", restartSuppressed: false },
      displayBusy: { busy: 0, graceServes: 0, recent: [] },
    },
  };
  const summaryOk = {
    ok: true,
    data: {
      processRunId: "run-live",
      startedAt: "2026-12-25T06:00:00.000Z",
      uptimeS: 100,
      window: { until: "2026-12-25T07:00:00.000Z", hours: 1 },
      lastUncleanExit: null,
    },
  };
  const makeFetch = ({ diagStatus = 200 } = {}) => async (url, init = {}) => {
    const u = String(url);
    if (u.endsWith("/api/auth/login")) {
      return {
        status: 200,
        headers: { getSetCookie: () => ["lucy_admin_session=abc; Path=/"] },
        text: async () => JSON.stringify({ ok: true }),
      };
    }
    if (u.includes("/api/admin/diagnostics/")) {
      if (diagStatus !== 200) return { status: diagStatus, text: async () => JSON.stringify({ ok: false }) };
      if (u.includes("runtime-summary")) return { status: 200, text: async () => JSON.stringify(summaryOk) };
      return { status: 200, text: async () => JSON.stringify({ ok: true, data: { entries: [], totalMatched: 0, processRunId: "run-live" } }) };
    }
    if (u.endsWith("/api/health")) return { status: 200, text: async () => JSON.stringify(healthBody) };
    return { status: 200, text: async () => JSON.stringify({ ok: true, data: { status: "ok" } }) };
  };

  const io = { log: () => {}, error: () => {} };
  const opts = parseArgs([
    "--mode=gate", "--samples=1", "--interval-ms=1", "--quiet",
    "--admin-id=owner",
  ], { LUCY_SENTINEL_ADMIN_PASSWORD: "pw" });
  assert.equal(opts.error, undefined);

  const fail = await runSentinel(opts, { fetch: makeFetch({ diagStatus: 500 }), sleep: async () => {}, registerSignals: false }, io);
  assert.equal(fail.exitCode, 1);
  assert.ok(fail.summary.violations.some((v) => v.rule === "continuity_unverified"));

  const ok = await runSentinel(opts, { fetch: makeFetch(), sleep: async () => {}, registerSignals: false }, io);
  assert.equal(ok.exitCode, 0);
  assert.equal(ok.summary.continuityVerified, true);
  assert.deepEqual(ok.summary.observedProcessRunIds, ["run-live"]);
});

test("runSentinel：401 当轮即时重登；成功复采，失败落 login_availability + continuity_unverified", async () => {
  const healthBody = {
    ok: true,
    data: {
      status: "ok", gitSha: "x", uptimeS: 50,
      eventLoop: { p99Ms: 10, maxMs: 20 },
      selfHeal: { enabled: true, phase: "normal", restartSuppressed: false },
      displayBusy: { busy: 0, graceServes: 0, recent: [] },
    },
  };
  let diagCalls = 0;
  let loginCalls = 0;
  const fetchReloginOk = async (url) => {
    const u = String(url);
    if (u.endsWith("/api/health")) return { status: 200, text: async () => JSON.stringify(healthBody) };
    if (u.endsWith("/api/auth/login")) {
      loginCalls += 1;
      return {
        status: 200,
        headers: { getSetCookie: () => ["lucy_admin_session=fresh; Path=/"] },
        text: async () => JSON.stringify({ ok: true }),
      };
    }
    if (u.includes("/api/admin/diagnostics/")) {
      diagCalls += 1;
      if (diagCalls <= 2) return { status: 401, text: async () => JSON.stringify({ ok: false }) };
      if (u.includes("runtime-summary")) {
        return {
          status: 200,
          text: async () => JSON.stringify({
            ok: true,
            data: {
              processRunId: "run-after-restart",
              window: { until: "2026-12-25T07:00:01.000Z" },
              lastUncleanExit: { detectedAt: "2026-12-25T07:00:00.500Z" },
            },
          }),
        };
      }
      return {
        status: 200,
        text: async () => JSON.stringify({
          ok: true,
          data: { entries: [{ kind: "unclean_exit_detected", tsMs: Date.parse("2026-12-25T07:00:00.500Z") }], totalMatched: 1 },
        }),
      };
    }
    return { status: 200, text: async () => JSON.stringify({ ok: true, data: { status: "ok" } }) };
  };

  const opts = parseArgs(["--mode=gate", "--samples=1", "--interval-ms=1", "--quiet", "--login-every=99", "--admin-id=owner"], { LUCY_SENTINEL_ADMIN_PASSWORD: "pw" });
  assert.equal(opts.error, undefined);
  const io = { log: () => {}, error: () => {} };
  const restarted = await runSentinel(opts, { fetch: fetchReloginOk, sleep: async () => {}, registerSignals: false }, io);
  assert.equal(restarted.exitCode, 1);
  assert.ok(loginCalls >= 1);
  assert.ok(restarted.summary.violations.some((v) => v.rule === "unclean_exit_detected" || v.rule === "continuity_unverified" || v.rule === "process_run_id_changed"));

  let loginFailCalls = 0;
  const fetchReloginFail = async (url) => {
    const u = String(url);
    if (u.endsWith("/api/health")) return { status: 200, text: async () => JSON.stringify(healthBody) };
    if (u.endsWith("/api/auth/login")) {
      loginFailCalls += 1;
      return { status: 503, headers: { getSetCookie: () => [] }, text: async () => JSON.stringify({ ok: false }) };
    }
    if (u.includes("/api/admin/diagnostics/")) return { status: 401, text: async () => JSON.stringify({ ok: false }) };
    return { status: 200, text: async () => JSON.stringify({ ok: true, data: { status: "ok" } }) };
  };
  const failed = await runSentinel(opts, { fetch: fetchReloginFail, sleep: async () => {}, registerSignals: false }, io);
  assert.equal(failed.exitCode, 1);
  assert.ok(loginFailCalls >= 1);
  assert.ok(failed.summary.violations.some((v) => v.rule === "login_availability"));
  assert.ok(failed.summary.violations.some((v) => v.rule === "continuity_unverified"));
});

test("buildSoakSentinelArgs：透传 continuityMode / container / allowUnauthenticatedNoContinuity", () => {
  const args = buildSoakSentinelArgs({
    baseUrl: "http://127.0.0.1:9",
    outPath: "/tmp/s.json",
    continuityMode: "container",
    container: "lucy-x",
    allowUnauthenticatedNoContinuity: true,
  });
  assert.ok(args.includes("--continuity-mode=container"));
  assert.ok(args.includes("--container=lucy-x"));
  assert.ok(args.includes("--allow-unauthenticated-no-continuity"));
});

