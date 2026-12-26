#!/usr/bin/env node
import assert from "node:assert/strict";
import test from "node:test";
import {
  apiRetry,
  captureContinuityPair,
  computeRetryTotals,
  evaluateBurst,
  evaluateLoad,
  evaluateVerify,
  parseCliConfig,
  runLoadLoop,
} from "../roles-agent-scale-stress.mjs";

const PASS_CONTINUITY = { pass: true, verdict: "PASS", violations: [] };
const FAIL_CONTINUITY = {
  pass: false,
  verdict: "FAIL",
  violations: [{ rule: "process_run_id_changed", detail: "restart" }],
};

test("apiRetry：503/429 重试留痕 firstStatus/attemptsUsed/retried5xx/retried429；首尝非 5xx 不重试", async () => {
  const sleeps = [];
  const seq = [
    { status: 503, ms: 10, json: { error: { code: "E503" } } },
    { status: 200, ms: 12, json: { ok: true } },
  ];
  let calls = 0;
  const r = await apiRetry("/api/admin/roles", { method: "POST" }, 5, {
    apiFn: async () => seq[calls++],
    sleepFn: async (ms) => sleeps.push(ms),
  });
  assert.equal(r.status, 200);
  assert.equal(r.firstStatus, 503);
  assert.equal(r.attemptsUsed, 2);
  assert.equal(r.retried5xx, 1);
  assert.equal(r.retried429, 0);
  assert.deepEqual(sleeps, [300]);

  const seq429 = [
    { status: 429, ms: 5, json: {} },
    { status: 429, ms: 5, json: {} },
    { status: 200, ms: 9, json: { ok: true } },
  ];
  calls = 0;
  const r429 = await apiRetry("/api/admin/agents", {}, 5, {
    apiFn: async () => seq429[calls++],
    sleepFn: async () => {},
  });
  assert.equal(r429.status, 200);
  assert.equal(r429.firstStatus, 429);
  assert.equal(r429.attemptsUsed, 3);
  assert.equal(r429.retried429, 2);
  assert.equal(r429.retried5xx, 0);

  calls = 0;
  const r400 = await apiRetry("/api/admin/roles", {}, 5, {
    apiFn: async () => ({ status: 400, ms: 3, json: {} }),
    sleepFn: async () => {
      throw new Error("should not sleep on first-attempt 400");
    },
  });
  assert.equal(r400.status, 400);
  assert.equal(r400.firstStatus, 400);
  assert.equal(r400.attemptsUsed, 1);
  assert.equal(r400.retried5xx, 0);
  assert.equal(r400.retried429, 0);

  calls = 0;
  const exhausted = await apiRetry("/api/admin/roles", {}, 3, {
    apiFn: async () => ({ status: 500, ms: 3, json: {} }),
    sleepFn: async () => {},
  });
  assert.equal(exhausted.status, 500);
  assert.equal(exhausted.firstStatus, 500);
  assert.equal(exhausted.attemptsUsed, 3);
  assert.equal(exhausted.retried5xx, 3);
});

test("computeRetryTotals：汇总 retried5xx/retried429/firstAttemptNon200", () => {
  const totals = computeRetryTotals([
    { firstStatus: 503, retried5xx: 1, retried429: 0 },
    { firstStatus: 429, retried5xx: 0, retried429: 2 },
    { firstStatus: 200, retried5xx: 1, retried429: 0 },
    { firstStatus: 500, retried5xx: 2, retried429: 1 },
  ]);
  assert.deepEqual(totals, { retried5xx: 4, retried429: 3, firstAttemptNon200: 3 });
});

test("evaluateVerify：双 200 + 合法数组 + 连续性通过才 PASS", () => {
  const roles = { status: 200, json: { data: { roles: [{ id: "uat_racs_x_r001" }, { id: "base_r" }] } } };
  const agents = { status: 200, json: { data: { agents: [{ id: "uat_racs_x_a001" }] } } };
  const pass = evaluateVerify({ prefix: "uat_racs_x", roles, agents, continuity: PASS_CONTINUITY });
  assert.equal(pass.verdict, "PASS");
  assert.equal(pass.fixtureRoles, 1);
  assert.equal(pass.fixtureAgents, 1);
  assert.equal(pass.baselineRoles, 1);

  for (const bad of [
    { roles: { status: 503, json: {} }, agents, continuity: PASS_CONTINUITY },
    { roles, agents: { status: 500, json: {} }, continuity: PASS_CONTINUITY },
    { roles: { status: 200, json: { data: { roles: "not-array" } } }, agents, continuity: PASS_CONTINUITY },
    { roles, agents, continuity: FAIL_CONTINUITY },
  ]) {
    const r = evaluateVerify({ prefix: "uat_racs_x", ...bad });
    assert.equal(r.verdict, "FAIL");
  }
});

test("runLoadLoop：planned 达到 planTotal 时只停排程，必须等待全部在途请求收口（修复提前 resolve 竞态）", async () => {
  const delays = [];
  const routesFn = (i) => ({ key: `GET /route-${i}`, path: `/route-${i}` });
  const loop = await runLoadLoop({
    cookies: ["c1"],
    planTotal: 4,
    rps: 50,
    durationSec: 1,
    routesFn,
    safetyMs: 5000,
    apiFn: async (path) => {
      delays.push(path);
      await new Promise((r) => setTimeout(r, 60));
      return { status: 200, ms: 60, serverTiming: null };
    },
  });
  assert.equal(loop.planned, 4);
  assert.equal(loop.records.length, 4, "必须等全部 4 个在途请求收口后才 resolve");
  assert.deepEqual(loop.records.map((r) => r.seq).sort((a, b) => a - b), [0, 1, 2, 3]);
  assert.equal(delays.length, 4);
  assert.ok(loop.elapsedMs >= 100, `提前 resolve 会被捕获：elapsedMs=${loop.elapsedMs}`);
});

test("runLoadLoop：安全截止兜底收口并记录 dropped；请求异常记 status 0", async () => {
  const timedOut = await runLoadLoop({
    cookies: ["c1"],
    planTotal: 2,
    rps: 100,
    durationSec: 1,
    safetyMs: 70,
    routesFn: (i) => ({ key: `GET /slow-${i}`, path: `/slow-${i}` }),
    apiFn: () => new Promise(() => {}),
  });
  assert.equal(timedOut.planned, 2);
  assert.equal(timedOut.records.length, 0);
  assert.equal(timedOut.dropped, 2);

  const withError = await runLoadLoop({
    cookies: ["c1"],
    planTotal: 1,
    rps: 100,
    durationSec: 1,
    safetyMs: 2000,
    routesFn: () => ({ key: "GET /boom", path: "/boom" }),
    apiFn: async () => {
      throw new Error("network_down");
    },
  });
  assert.equal(withError.records.length, 1);
  assert.equal(withError.records[0].status, 0);
  assert.match(withError.records[0].error, /network_down/);
});

test("evaluateLoad：non200=0 && completed===planTotal && continuity.pass 才 PASS", () => {
  const records = [
    { key: "GET /roles", status: 200, ms: 10 },
    { key: "GET /roles", status: 200, ms: 20 },
  ];
  const pass = evaluateLoad({ records, planned: 2, planTotal: 2, continuity: PASS_CONTINUITY, elapsedMs: 1000 });
  assert.equal(pass.verdict, "PASS");
  assert.equal(pass.actual.completed, 2);
  assert.equal(pass.actual.non200Count, 0);
  assert.equal(pass.actual.actualRps, 2);

  const has503 = evaluateLoad({
    records: [...records, { key: "GET /roles", status: 503, ms: 5 }],
    planned: 3,
    planTotal: 3,
    continuity: PASS_CONTINUITY,
    elapsedMs: 1000,
  });
  assert.equal(has503.verdict, "FAIL");
  assert.equal(has503.actual.non200Count, 1);
  assert.equal(has503.actual.status5xxCount, 1);

  const incomplete = evaluateLoad({ records, planned: 3, planTotal: 3, continuity: PASS_CONTINUITY });
  assert.equal(incomplete.verdict, "FAIL");

  const continuityFail = evaluateLoad({ records, planned: 2, planTotal: 2, continuity: FAIL_CONTINUITY });
  assert.equal(continuityFail.verdict, "FAIL");
});

test("evaluateBurst：全部 200 且连续性通过才 PASS", () => {
  const results = Array.from({ length: 5 }, (_, i) => ({ status: 200, ms: 10 + i * 5, serverTiming: null }));
  const pass = evaluateBurst({ results, continuity: PASS_CONTINUITY });
  assert.equal(pass.verdict, "PASS");
  assert.equal(pass.concurrency, 5);
  assert.deepEqual(pass.statuses, { 200: 5 });
  assert.equal(pass.non200Count, 0);

  const with503 = evaluateBurst({
    results: [...results, { status: 503, ms: 5 }],
    continuity: PASS_CONTINUITY,
  });
  assert.equal(with503.verdict, "FAIL");
  assert.equal(with503.non200Count, 1);
  assert.deepEqual(with503.statuses, { 200: 5, 503: 1 });

  const continuityFail = evaluateBurst({ results, continuity: FAIL_CONTINUITY });
  assert.equal(continuityFail.verdict, "FAIL");
});

test("captureContinuityPair：before.serverNowMs 为 null 时 after 采集用 effectiveSinceMs，评估传原始 sinceMs（不双重 -1000ms）", async () => {
  const rawSince = 1_700_000_000_000;
  const captureCalls = [];
  const captureHttp = async (args) => {
    captureCalls.push(args.sinceMs);
    return { processRunId: "run-1", uncleanExitCount: 0, serverNowMs: null, sinceMs: args.sinceMs };
  };
  const pair = await captureContinuityPair("sid=1", rawSince, {
    captureHttp,
    baseUrl: "http://127.0.0.1:1",
  });
  const res = await pair.after();
  assert.equal(captureCalls[0], rawSince);
  assert.equal(captureCalls[1], rawSince - 1000, "after 采集仍使用 effectiveSinceMs");
  assert.equal(res.continuity.detail.effectiveSinceMs, rawSince - 1000, "评估只回退一次 -1000ms");
  assert.equal(res.continuity.pass, true);
});

test("parseCliConfig：默认档位与参数覆写", () => {
  const defaults = parseCliConfig([]);
  assert.equal(defaults.cmd, "all");
  assert.equal(defaults.ROLE_COUNT, 300);
  assert.equal(defaults.AGENT_COUNT, 110);
  assert.equal(defaults.TPA, 10);
  assert.equal(defaults.RPS, 10);
  assert.equal(defaults.DURATION_SEC, 60);
  assert.equal(defaults.SESSIONS, 5);
  assert.equal(defaults.BURST_N, 50);

  const custom = parseCliConfig(["load", "--rps", "25", "--duration-sec", "5", "--sessions", "2"]);
  assert.equal(custom.cmd, "load");
  assert.equal(custom.RPS, 25);
  assert.equal(custom.DURATION_SEC, 5);
  assert.equal(custom.SESSIONS, 2);
});
