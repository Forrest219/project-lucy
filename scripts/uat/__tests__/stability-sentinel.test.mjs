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
import { buildSentinelArgs } from "../lib/soak-sentinel-companion.mjs";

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
  };
  return {
    ...base,
    ...overrides,
    livez: { ...base.livez, ...(overrides.livez || {}) },
    readyz: { ...base.readyz, ...(overrides.readyz || {}) },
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

test("parseArgs：observe/gate 默认间隔、continuity-mode 默认与非法参数拒绝", () => {
  const obs = parseArgs(["--mode", "observe"], {});
  assert.equal(obs.mode, "observe");
  assert.equal(obs.intervalMs, 30_000);
  assert.equal(obs.continuityMode, "off");

  const obsCreds = parseArgs(["--mode=observe"], { LUCY_SENTINEL_ADMIN_ID: "owner", LUCY_SENTINEL_ADMIN_PASSWORD: "secret" });
  assert.equal(obsCreds.continuityMode, "http");

  // 默认 gate 缺凭据必须 fail-closed 报错（主进程 exit 2）
  assert.ok(parseArgs(["--mode=gate", "--samples=5", "--p99-threshold-ms=200"], {}).error);
  assert.ok(parseArgs(["--mode=gate", "--continuity-mode=container"], {}).error);
  assert.ok(parseArgs(["--continuity-mode=container"], {}).error);
  assert.ok(parseArgs(["--continuity-mode=bogus"], {}).error);

  // gate 模式显式关闭连续性核验必须 fail-closed 报错，除非显式允许无凭据无连续性
  assert.ok(parseArgs(["--mode=gate", "--continuity-mode=off"], {}).error);
  assert.ok(
    parseArgs(["--mode=gate", "--continuity-mode=off"], { LUCY_SENTINEL_ADMIN_ID: "owner", LUCY_SENTINEL_ADMIN_PASSWORD: "secret" }).error,
  );
  const gateOffAllowed = parseArgs(
    ["--mode=gate", "--continuity-mode=off", "--allow-unauthenticated-no-continuity"],
    {},
  );
  assert.equal(gateOffAllowed.error, undefined);
  assert.equal(gateOffAllowed.continuityMode, "off");

  const gateDegraded = parseArgs(["--mode=gate", "--samples=5", "--p99-threshold-ms=200", "--allow-unauthenticated-no-continuity"], {});
  assert.equal(gateDegraded.mode, "gate");
  assert.equal(gateDegraded.intervalMs, 15_000);
  assert.equal(gateDegraded.samples, 5);
  assert.equal(gateDegraded.p99ThresholdMs, 200);
  assert.equal(gateDegraded.continuityMode, "http");
  assert.equal(gateDegraded.allowUnauthenticatedNoContinuity, true);

  const gateWithCreds = parseArgs(["--mode=gate", "--admin-id=owner"], { LUCY_SENTINEL_ADMIN_PASSWORD: "secret" });
  assert.equal(gateWithCreds.continuityMode, "http");
  assert.equal(gateWithCreds.error, undefined);

  const gateContainer = parseArgs(["--mode=gate", "--continuity-mode=container", "--container=lucy-1"], {});
  assert.equal(gateContainer.continuityMode, "container");
  assert.equal(gateContainer.container, "lucy-1");
  assert.equal(gateContainer.error, undefined);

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
  ]);
  assert.equal(pass.verdict, "PASS");
  assert.equal(pass.violations.length, 0);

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
    const body = url.endsWith("/api/health")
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

test("evaluateGate & classifyTick：processRunId 变更与 unclean_exit_detected > 0 必判 FAIL", () => {
  const rRunId = evaluateGate([
    makeSample({ tick: 0, runtime: { processRunId: "run-1", uncleanExitCount: 0 } }),
    makeSample({ tick: 1, health: { snapshot: { uptimeS: 135 } }, runtime: { processRunId: "run-2", uncleanExitCount: 0 } }),
  ]);
  assert.equal(rRunId.verdict, "FAIL");
  assert.equal(rRunId.metrics.restartSignals, 1);
  assert.deepEqual(rRunId.metrics.observedProcessRunIds, ["run-1", "run-2"]);
  assert.ok(rRunId.violations.some((v) => v.rule === "process_run_id_changed"));

  const rUnclean = evaluateGate([
    makeSample({ tick: 0, runtime: { processRunId: "run-1", uncleanExitCount: 1 } }),
  ]);
  assert.equal(rUnclean.verdict, "FAIL");
  assert.equal(rUnclean.metrics.uncleanExitSignals, 1);
  assert.ok(rUnclean.violations.some((v) => v.rule === "unclean_exit_detected"));

  const state = { lastUptimeS: 100, firstProcessRunId: "run-1" };
  const c = classifyTick(
    makeSample({ tick: 1, health: { snapshot: { uptimeS: 115 } }, runtime: { processRunId: "run-2", uncleanExitCount: 1 } }),
    state,
    DEFAULT_GATE_THRESHOLDS,
  );
  assert.equal(c.level, "crit");
  assert.ok(c.flags.includes("process_run_id_changed"));
  assert.ok(c.flags.includes("unclean_exit_detected"));
});

test("runSentinel：登录后自动轮询 runtime-summary 与 causal，捕获进程重启与 unclean_exit_detected", async () => {
  let summaryCalls = 0;
  const mockFetch = async (url) => {
    if (url.endsWith("/api/auth/login")) {
      return {
        status: 200,
        headers: { getSetCookie: () => ["lucy_sid=test-cookie; Path=/; HttpOnly"] },
        text: async () => JSON.stringify({ ok: true }),
      };
    }
    if (url.includes("/api/admin/diagnostics/runtime-summary")) {
      summaryCalls += 1;
      return {
        status: 200,
        text: async () => JSON.stringify({
          ok: true,
          data: {
            processRunId: summaryCalls === 1 ? "run-before" : "run-after",
            startedAt: "2026-12-25T04:00:00.000Z",
            uptimeS: 120,
            lastUncleanExit: null,
          },
        }),
      };
    }
    if (url.includes("/api/admin/diagnostics/causal")) {
      return {
        status: 200,
        text: async () => JSON.stringify({
          ok: true,
          data: {
            entries: summaryCalls === 1 ? [] : [{ kind: "unclean_exit_detected", ts: "2026-12-25T04:01:00.000Z" }],
          },
        }),
      };
    }
    if (url.endsWith("/api/health")) {
      return {
        status: 200,
        text: async () => JSON.stringify({
          ok: true,
          data: { status: "ok", gitSha: "f5f2eb95c600", uptimeS: 120, eventLoop: { p99Ms: 20, maxMs: 80 }, selfHeal: { enabled: true, phase: "normal", restartSuppressed: false } },
        }),
      };
    }
    return { status: 200, text: async () => JSON.stringify({ ok: true, data: { status: "ok" } }) };
  };

  const opts = parseArgs(["--mode=gate", "--samples=2", "--interval-ms=1", "--admin-id=owner", "--quiet"], { LUCY_SENTINEL_ADMIN_PASSWORD: "secret" });
  const res = await runSentinel(opts, { fetch: mockFetch, sleep: async () => {}, registerSignals: false }, { log: () => {}, error: () => {} });
  assert.equal(res.exitCode, 1);
  assert.equal(res.summary.verdict, "FAIL");
  assert.ok(res.summary.violations.some((v) => v.rule === "process_run_id_changed"));
  assert.ok(res.summary.violations.some((v) => v.rule === "unclean_exit_detected"));
  assert.equal(res.summary.continuityVerified, false);
});

test("evaluateGate：requireContinuity=true 时 runtime 缺失/诊断失败必记 continuity_unverified", () => {
  const missing = evaluateGate([makeSample({ runtime: null })], DEFAULT_GATE_THRESHOLDS, { requireContinuity: true });
  assert.equal(missing.verdict, "FAIL");
  assert.ok(missing.violations.some((v) => v.rule === "continuity_unverified"));
  assert.equal(missing.metrics.continuityUnverifiedTicks, 1);
  assert.equal(missing.continuityVerified, false);
  assert.deepEqual(missing.metrics.observedProcessRunIds, []);

  const unverified = evaluateGate(
    [makeSample({ runtime: { processRunId: "run-1", uncleanExitCount: null, summaryStatus: 500, causalStatus: 500 } })],
    DEFAULT_GATE_THRESHOLDS,
    { requireContinuity: true },
  );
  assert.equal(unverified.verdict, "FAIL");
  assert.ok(unverified.violations.some((v) => v.rule === "continuity_unverified"));

  const good = evaluateGate(
    [makeSample({ runtime: { processRunId: "run-1", uncleanExitCount: 0, summaryStatus: 200, causalStatus: 200, lastUncleanExitDetectedAt: null } })],
    DEFAULT_GATE_THRESHOLDS,
    { requireContinuity: true, anchorStartMs: 1_700_000_000_000 },
  );
  assert.equal(good.verdict, "PASS");
  assert.equal(good.continuityVerified, true);
  assert.deepEqual(good.metrics.observedProcessRunIds, ["run-1"]);
});

test("evaluateGate：lastUncleanExitDetectedAt >= anchorStartMs 必记 unclean_exit_detected", () => {
  const anchor = Date.parse("2026-12-25T04:00:00.000Z");
  const r = evaluateGate(
    [makeSample({ runtime: { processRunId: "run-1", uncleanExitCount: 0, lastUncleanExitDetectedAt: new Date(anchor + 1000).toISOString() } })],
    DEFAULT_GATE_THRESHOLDS,
    { requireContinuity: true, anchorStartMs: anchor },
  );
  assert.equal(r.verdict, "FAIL");
  assert.ok(r.violations.some((v) => v.rule === "unclean_exit_detected"));
  assert.equal(r.continuityVerified, false);

  const beforeAnchor = evaluateGate(
    [makeSample({ runtime: { processRunId: "run-1", uncleanExitCount: 0, lastUncleanExitDetectedAt: new Date(anchor - 1000).toISOString() } })],
    DEFAULT_GATE_THRESHOLDS,
    { requireContinuity: true, anchorStartMs: anchor },
  );
  assert.equal(beforeAnchor.verdict, "PASS");
});

function okHealthFetch(extra = {}) {
  return async (url) => {
    if (url.endsWith("/api/health")) {
      return {
        status: 200,
        text: async () => JSON.stringify({
          ok: true,
          data: { status: "ok", gitSha: "f5f2eb95c600", uptimeS: 120, eventLoop: { p99Ms: 20, maxMs: 80 }, selfHeal: { enabled: true, phase: "normal", restartSuppressed: false } },
        }),
      };
    }
    if (extra.onRequest) {
      const handled = await extra.onRequest(url);
      if (handled) return handled;
    }
    return { status: 200, text: async () => JSON.stringify({ ok: true, data: { status: "ok" } }) };
  };
}

test("runSentinel：401 当轮即时重登成功则更新 cookie 并复采，连续性核验通过", async () => {
  let loginCalls = 0;
  let summaryCalls = 0;
  const serverUntil = "2026-12-25T04:00:00.000Z";
  const mockFetch = okHealthFetch({
    onRequest: async (url) => {
      if (url.endsWith("/api/auth/login")) {
        loginCalls += 1;
        return {
          status: 200,
          headers: { getSetCookie: () => [`lucy_sid=cookie-${loginCalls}; Path=/; HttpOnly`] },
          text: async () => JSON.stringify({ ok: true }),
        };
      }
      if (url.includes("/api/admin/diagnostics/runtime-summary")) {
        summaryCalls += 1;
        if (summaryCalls === 1) return { status: 401, text: async () => JSON.stringify({ ok: false }) };
        return {
          status: 200,
          text: async () => JSON.stringify({
            ok: true,
            data: {
              processRunId: "run-ok",
              startedAt: "2026-12-25T03:00:00.000Z",
              uptimeS: 120,
              window: { until: serverUntil },
              lastUncleanExit: null,
            },
          }),
        };
      }
      if (url.includes("/api/admin/diagnostics/causal")) {
        if (summaryCalls <= 1) return { status: 401, text: async () => JSON.stringify({ ok: false }) };
        return {
          status: 200,
          text: async () => JSON.stringify({ ok: true, data: { entries: [], totalMatched: 0 } }),
        };
      }
      return null;
    },
  });

  const now = Date.parse(serverUntil) - 1000;
  const runtimeContext = { cookie: "", sinceMs: now, anchorSinceMs: now, serverStartedAtMs: null };
  const opts = parseArgs(["--mode=gate", "--samples=1", "--interval-ms=1", "--admin-id=owner", "--quiet"], { LUCY_SENTINEL_ADMIN_PASSWORD: "secret" });
  const res = await runSentinel(
    opts,
    { fetch: mockFetch, sleep: async () => {}, registerSignals: false, runtimeContext, now: () => now },
    { log: () => {}, error: () => {} },
  );
  assert.equal(res.exitCode, 0);
  assert.equal(res.summary.verdict, "PASS");
  assert.equal(res.summary.continuityVerified, true);
  assert.equal(loginCalls, 2, "首次排程登录 + 401 当轮即时重登");
  assert.equal(runtimeContext.cookie, "lucy_sid=cookie-2");
  assert.equal(runtimeContext.serverStartedAtMs, Date.parse(serverUntil));
  assert.deepEqual(res.summary.metrics.observedProcessRunIds, ["run-ok"]);
});

test("runSentinel：401 重登失败清空过期 cookie 并落盘 login_availability + continuity_unverified 双重失败", async () => {
  let loginCalls = 0;
  const mockFetch = okHealthFetch({
    onRequest: async (url) => {
      if (url.endsWith("/api/auth/login")) {
        loginCalls += 1;
        if (loginCalls === 1) {
          return {
            status: 200,
            headers: { getSetCookie: () => ["lucy_sid=stale-cookie; Path=/; HttpOnly"] },
            text: async () => JSON.stringify({ ok: true }),
          };
        }
        return { status: 503, text: async () => JSON.stringify({ ok: false, error: { code: "AUTH_UNAVAILABLE" } }) };
      }
      if (url.includes("/api/admin/diagnostics/runtime-summary") || url.includes("/api/admin/diagnostics/causal")) {
        return { status: 401, text: async () => JSON.stringify({ ok: false }) };
      }
      return null;
    },
  });

  const now = Date.now();
  const runtimeContext = { cookie: "", sinceMs: now, anchorSinceMs: now, serverStartedAtMs: null };
  const opts = parseArgs(["--mode=gate", "--samples=1", "--interval-ms=1", "--admin-id=owner", "--quiet"], { LUCY_SENTINEL_ADMIN_PASSWORD: "secret" });
  const res = await runSentinel(
    opts,
    { fetch: mockFetch, sleep: async () => {}, registerSignals: false, runtimeContext, now: () => now },
    { log: () => {}, error: () => {} },
  );
  assert.equal(res.exitCode, 1);
  assert.equal(res.summary.verdict, "FAIL");
  assert.equal(loginCalls, 2);
  assert.equal(runtimeContext.cookie, "", "重登失败必须清空过期 cookie");
  assert.ok(res.summary.violations.some((v) => v.rule === "login_availability"));
  assert.ok(res.summary.violations.some((v) => v.rule === "continuity_unverified"));
  assert.equal(res.summary.continuityVerified, false);
});

test("runSentinel：诊断端点 500 判 continuity_unverified FAIL", async () => {
  const mockFetch = okHealthFetch({
    onRequest: async (url) => {
      if (url.endsWith("/api/auth/login")) {
        return {
          status: 200,
          headers: { getSetCookie: () => ["lucy_sid=cookie-ok; Path=/; HttpOnly"] },
          text: async () => JSON.stringify({ ok: true }),
        };
      }
      if (url.includes("/api/admin/diagnostics/runtime-summary") || url.includes("/api/admin/diagnostics/causal")) {
        return { status: 500, text: async () => JSON.stringify({ ok: false }) };
      }
      return null;
    },
  });
  const opts = parseArgs(["--mode=gate", "--samples=1", "--interval-ms=1", "--admin-id=owner", "--quiet"], { LUCY_SENTINEL_ADMIN_PASSWORD: "secret" });
  const res = await runSentinel(
    opts,
    { fetch: mockFetch, sleep: async () => {}, registerSignals: false },
    { log: () => {}, error: () => {} },
  );
  assert.equal(res.exitCode, 1);
  assert.ok(res.summary.violations.some((v) => v.rule === "continuity_unverified"));
  assert.equal(res.summary.metrics.continuityUnverifiedTicks, 1);
  assert.equal(res.summary.continuityVerified, false);
});

test("runSentinel：首次成功 runtime-summary 锚定服务端时钟，后续轮覆盖宿主机时钟", async () => {
  const serverUntil = "2026-12-25T04:00:00.000Z";
  const serverMs = Date.parse(serverUntil);
  const causalUrls = [];
  const mockFetch = okHealthFetch({
    onRequest: async (url) => {
      if (url.endsWith("/api/auth/login")) {
        return {
          status: 200,
          headers: { getSetCookie: () => ["lucy_sid=cookie-ok; Path=/; HttpOnly"] },
          text: async () => JSON.stringify({ ok: true }),
        };
      }
      if (url.includes("/api/admin/diagnostics/runtime-summary")) {
        return {
          status: 200,
          text: async () => JSON.stringify({
            ok: true,
            data: { processRunId: "run-clock", startedAt: "2026-12-25T03:00:00.000Z", uptimeS: 120, window: { until: serverUntil }, lastUncleanExit: null },
          }),
        };
      }
      if (url.includes("/api/admin/diagnostics/causal")) {
        causalUrls.push(url);
        return { status: 200, text: async () => JSON.stringify({ ok: true, data: { entries: [], totalMatched: 0 } }) };
      }
      return null;
    },
  });
  const hostNow = serverMs - 3_600_000;
  const runtimeContext = { cookie: "", sinceMs: hostNow, anchorSinceMs: hostNow, serverStartedAtMs: null };
  const opts = parseArgs(["--mode=gate", "--samples=2", "--interval-ms=1", "--admin-id=owner", "--quiet"], { LUCY_SENTINEL_ADMIN_PASSWORD: "secret" });
  const res = await runSentinel(
    opts,
    { fetch: mockFetch, sleep: async () => {}, registerSignals: false, runtimeContext, now: () => hostNow },
    { log: () => {}, error: () => {} },
  );
  assert.equal(res.exitCode, 0);
  assert.equal(runtimeContext.serverStartedAtMs, serverMs);
  assert.equal(runtimeContext.anchorSinceMs, serverMs);
  assert.ok(causalUrls.length >= 2);
  assert.ok(causalUrls[causalUrls.length - 1].includes(`sinceMs=${serverMs}`), "第二轮应使用服务端时钟锚点");
});

test("runSentinel：window.until 缺失且 startedAt 为数小时前时不回退为锚点，旧 lastUncleanExit 不误报", async () => {
  const hostNow = Date.parse("2026-12-25T06:00:00.000Z");
  const serverStartedAt = "2026-12-25T03:00:00.000Z";
  const oldDetectedAt = "2026-12-25T03:00:05.000Z";
  const mockFetch = okHealthFetch({
    onRequest: async (url) => {
      if (url.endsWith("/api/auth/login")) {
        return {
          status: 200,
          headers: { getSetCookie: () => ["lucy_sid=cookie-ok; Path=/; HttpOnly"] },
          text: async () => JSON.stringify({ ok: true }),
        };
      }
      if (url.includes("/api/admin/diagnostics/runtime-summary")) {
        return {
          status: 200,
          text: async () => JSON.stringify({
            ok: true,
            data: {
              processRunId: "run-old-residual",
              startedAt: serverStartedAt,
              uptimeS: 10_800,
              // 故意缺失 window.until => serverNowMs === null
              lastUncleanExit: { detectedAt: oldDetectedAt },
            },
          }),
        };
      }
      if (url.includes("/api/admin/diagnostics/causal")) {
        return {
          status: 200,
          text: async () => JSON.stringify({ ok: true, data: { entries: [], totalMatched: 0 } }),
        };
      }
      return null;
    },
  });
  const runtimeContext = { cookie: "", sinceMs: hostNow, anchorSinceMs: hostNow, serverStartedAtMs: null };
  const opts = parseArgs(["--mode=gate", "--samples=1", "--interval-ms=1", "--admin-id=owner", "--quiet"], {
    LUCY_SENTINEL_ADMIN_PASSWORD: "secret",
  });
  const res = await runSentinel(
    opts,
    { fetch: mockFetch, sleep: async () => {}, registerSignals: false, runtimeContext, now: () => hostNow },
    { log: () => {}, error: () => {} },
  );
  assert.equal(res.exitCode, 0);
  assert.equal(res.summary.verdict, "PASS");
  assert.equal(runtimeContext.serverStartedAtMs, null, "serverNowMs 缺失时不得回退到服务端进程 startedAt");
  assert.equal(runtimeContext.anchorSinceMs, hostNow);
  assert.ok(
    !res.summary.violations.some((v) => v.rule === "unclean_exit_detected"),
    JSON.stringify(res.summary.violations),
  );
  assert.equal(res.summary.continuityVerified, true);
});

test("runSentinel：continuity-mode=container 走容器黑盒文件通道", async () => {
  const now = Date.now();
  const opts = parseArgs(["--mode=gate", "--continuity-mode=container", "--container=lucy-1", "--samples=1", "--interval-ms=1", "--quiet"], {});
  const res = await runSentinel(
    opts,
    {
      fetch: okHealthFetch(),
      sleep: async () => {},
      registerSignals: false,
      now: () => now,
      captureContainer: (container, sinceMs) => ({
        source: "container",
        processRunId: "run-container",
        uncleanExitCount: 0,
        serverNowMs: now,
        sinceMs,
        causalFileState: "enoent",
        causalParseErrors: 0,
        prevHeartbeatUnclean: false,
      }),
    },
    { log: () => {}, error: () => {} },
  );
  assert.equal(res.exitCode, 0);
  assert.equal(res.summary.continuityVerified, true);
  assert.deepEqual(res.summary.metrics.observedProcessRunIds, ["run-container"]);
});

test("startSoakSentinel/buildSentinelArgs 透传 continuityMode/container/allowUnauthenticatedNoContinuity", () => {
  const argv = buildSentinelArgs({
    baseUrl: "http://127.0.0.1:1",
    outPath: "/tmp/summary.json",
    adminId: "owner",
    passwordFile: "/tmp/pw",
    continuityMode: "container",
    container: "lucy-1",
    allowUnauthenticatedNoContinuity: true,
  });
  assert.ok(argv.includes("--continuity-mode=container"));
  assert.ok(argv.includes("--container=lucy-1"));
  assert.ok(argv.includes("--allow-unauthenticated-no-continuity"));
  assert.ok(argv.includes("--admin-id=owner"));
  assert.ok(argv.includes("--password-file=/tmp/pw"));
});
