#!/usr/bin/env node
/**
 * REQ-0317 SC-05：角色压测脚本可测试化、verify 零静默重试、load 竞态与重试留痕。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  apiRetry,
  evaluateBurst,
  evaluateLoad,
  evaluateVerify,
  runLoadLoop,
} from "../roles-agent-scale-stress.mjs";

test("evaluateVerify：首尝非 200 或连续性失败判 FAIL，不得依赖重试成功", () => {
  const failStatus = evaluateVerify({
    roles: { status: 503, json: { data: { roles: [] } } },
    agents: { status: 200, json: { data: { agents: [] } } },
    continuity: { pass: true, verdict: "PASS", violations: [] },
  });
  assert.equal(failStatus.verdict, "FAIL");
  assert.equal(failStatus.exitCode, 1);

  const failCont = evaluateVerify({
    roles: { status: 200, json: { data: { roles: [{ id: "r1" }] } } },
    agents: { status: 200, json: { data: { agents: [{ id: "a1" }] } } },
    continuity: { pass: false, verdict: "FAIL", violations: [{ rule: "process_run_id_changed" }] },
  });
  assert.equal(failCont.verdict, "FAIL");

  const pass = evaluateVerify({
    roles: { status: 200, json: { data: { roles: [{ id: "r1" }] } } },
    agents: { status: 200, json: { data: { agents: [{ id: "a1" }] } } },
    continuity: { pass: true, verdict: "PASS", violations: [] },
  });
  assert.equal(pass.verdict, "PASS");
  assert.equal(pass.exitCode, 0);
});

test("runLoadLoop：planned 达到 planTotal 后不得提前 resolve，须等 records 收口", async () => {
  const planTotal = 8;
  let inFlight = 0;
  let maxInFlight = 0;
  const started = [];
  const apiFn = async () => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    started.push(Date.now());
    await new Promise((r) => setTimeout(r, 40));
    inFlight -= 1;
    return { status: 200, ms: 40, serverTiming: null };
  };
  const t0 = Date.now();
  const result = await runLoadLoop({
    planTotal,
    intervalMs: 5,
    sessions: ["c"],
    routes: (i) => ({ key: "GET /api/admin/roles", path: "/api/admin/roles" }),
    apiFn,
    safetyTimeoutMs: 5_000,
  });
  const elapsed = Date.now() - t0;
  assert.equal(result.records.length, planTotal);
  assert.equal(result.planned, planTotal);
  assert.ok(maxInFlight > 1, "应允许在途请求重叠");
  assert.ok(elapsed >= 40, `须等待在途请求完成，实际 ${elapsed}ms`);
});

test("evaluateLoad：non200 或未完成或连续性失败判 FAIL", () => {
  const fail = evaluateLoad({
    records: [{ status: 503 }, { status: 200 }],
    planTotal: 2,
    completed: 2,
    continuity: { pass: true },
  });
  assert.equal(fail.verdict, "FAIL");
  assert.equal(fail.exitCode, 1);

  const incomplete = evaluateLoad({
    records: [{ status: 200 }],
    planTotal: 2,
    completed: 1,
    continuity: { pass: true },
  });
  assert.equal(incomplete.verdict, "FAIL");

  const pass = evaluateLoad({
    records: [{ status: 200 }, { status: 200 }],
    planTotal: 2,
    completed: 2,
    continuity: { pass: true },
  });
  assert.equal(pass.verdict, "PASS");
  assert.equal(pass.exitCode, 0);
});

test("evaluateBurst：非 200 或连续性失败判 FAIL", () => {
  const fail = evaluateBurst({
    results: [{ status: 200 }, { status: 503 }],
    continuity: { pass: true },
  });
  assert.equal(fail.verdict, "FAIL");
  const pass = evaluateBurst({
    results: [{ status: 200 }, { status: 200 }],
    continuity: { pass: true },
  });
  assert.equal(pass.verdict, "PASS");
});

test("apiRetry：返回 firstStatus / attemptsUsed / retried5xx / retried429", async () => {
  let n = 0;
  const fakeApi = async () => {
    n += 1;
    if (n === 1) return { status: 503, ms: 1, json: null };
    if (n === 2) return { status: 429, ms: 1, json: null };
    return { status: 200, ms: 1, json: { ok: true } };
  };
  const result = await apiRetry("/api/admin/roles", { apiFn: fakeApi, sleepFn: async () => {} }, 5);
  assert.equal(result.status, 200);
  assert.equal(result.firstStatus, 503);
  assert.equal(result.attemptsUsed, 3);
  assert.equal(result.retried5xx, 1);
  assert.equal(result.retried429, 1);
});
