#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  captureProcessContinuityContainer,
  captureProcessContinuityHttp,
  evaluateProcessContinuity,
  resolveEffectiveSinceMs,
} from "../lib/process-continuity-gate.mjs";

const SINCE = 1_700_000_000_000;

function mockHttp({ summary = {}, causal = {} } = {}) {
  return async (url) => {
    if (url.includes("/api/admin/diagnostics/runtime-summary")) {
      return {
        status: summary.status ?? 200,
        text: async () =>
          summary.text ??
          JSON.stringify({
            ok: true,
            data: {
              processRunId: "run-123",
              startedAt: "2026-12-25T03:00:00.000Z",
              uptimeS: 3600,
              window: { until: "2026-12-25T04:00:00.000Z" },
              lastUncleanExit: null,
              ...(summary.data || {}),
            },
          }),
      };
    }
    if (url.includes("/api/admin/diagnostics/causal")) {
      return {
        status: causal.status ?? 200,
        text: async () =>
          causal.text ??
          JSON.stringify({
            ok: true,
            data: {
              entries: [
                { kind: "unclean_exit_detected", ts: "2026-12-25T04:01:00.000Z", evidence: { prevRunId: "run-000" } },
              ],
              totalMatched: 1,
              ...(causal.data || {}),
            },
          }),
      };
    }
    return { status: 404, text: async () => "" };
  };
}

function withTempDir(t, prefix = "pcg-") {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function localExec(script) {
  return execFileSync(process.execPath, ["-e", script], { encoding: "utf8" });
}

test("evaluateProcessContinuity：processRunId 恒定且 uncleanExitCount=0 时 PASS", () => {
  const before = { processRunId: "run-aaa", sinceMs: SINCE, uncleanExitCount: 0 };
  const after = { processRunId: "run-aaa", sinceMs: SINCE, uncleanExitCount: 0, lastUncleanExit: null };
  const res = evaluateProcessContinuity(before, after);
  assert.equal(res.pass, true);
  assert.equal(res.verdict, "PASS");
  assert.equal(res.violations.length, 0);
});

test("evaluateProcessContinuity：processRunId 变更判 FAIL（模拟容器内 supervisor 重启）", () => {
  const before = { processRunId: "run-aaa", sinceMs: SINCE, uncleanExitCount: 0 };
  const after = { processRunId: "run-bbb", sinceMs: SINCE, uncleanExitCount: 0 };
  const res = evaluateProcessContinuity(before, after);
  assert.equal(res.pass, false);
  assert.equal(res.verdict, "FAIL");
  assert.ok(res.violations.some((v) => v.rule === "process_run_id_changed"));
});

test("evaluateProcessContinuity：unclean_exit_detected > 0 判 FAIL", () => {
  const before = { processRunId: "run-aaa", sinceMs: SINCE, uncleanExitCount: 0 };
  const after = { processRunId: "run-aaa", sinceMs: SINCE, uncleanExitCount: 2 };
  const res = evaluateProcessContinuity(before, after);
  assert.equal(res.pass, false);
  assert.ok(res.violations.some((v) => v.rule === "unclean_exit_detected"));
});

test("evaluateProcessContinuity：缺失 processRunId 或无法核验 unclean_exit 时 fail-closed", () => {
  const res = evaluateProcessContinuity(
    { processRunId: null, summaryStatus: 401 },
    { processRunId: null, summaryStatus: 401, uncleanExitCount: null, causalStatus: 401 },
  );
  assert.equal(res.pass, false);
  assert.ok(res.violations.some((v) => v.rule === "process_run_id_missing_before"));
  assert.ok(res.violations.some((v) => v.rule === "process_run_id_missing_after"));
  assert.ok(res.violations.some((v) => v.rule === "unclean_exit_unverified"));
});

test("evaluateProcessContinuity：causalParseErrors > 0 视同无法核验（fail-closed）", () => {
  const res = evaluateProcessContinuity(
    { processRunId: "run-aaa", sinceMs: SINCE, uncleanExitCount: 0, causalParseErrors: 1 },
    { processRunId: "run-aaa", sinceMs: SINCE, uncleanExitCount: 0, lastUncleanExit: null },
  );
  assert.equal(res.pass, false);
  assert.ok(res.violations.some((v) => v.rule === "unclean_exit_unverified"));
});

test("evaluateProcessContinuity：跑前已污染基线触发 unclean_exit_detected_before_window", () => {
  const oldDetectedAt = "2026-12-25T00:00:00Z";
  const before = {
    processRunId: "run-aaa",
    sinceMs: SINCE,
    uncleanExitCount: 1,
    serverNowMs: SINCE + 5000,
    lastUncleanExit: { detectedAt: oldDetectedAt },
  };
  const after = { processRunId: "run-aaa", sinceMs: SINCE, uncleanExitCount: 1, lastUncleanExit: { detectedAt: oldDetectedAt } };
  const res = evaluateProcessContinuity(before, after, { sinceMs: SINCE });
  assert.equal(res.pass, false);
  assert.ok(res.violations.some((v) => v.rule === "unclean_exit_detected_before_window"));

  const ok = evaluateProcessContinuity(before, after, {
    sinceMs: SINCE,
    allowPreexistingUnclean: true,
  });
  assert.equal(ok.pass, true, JSON.stringify(ok.violations));

  const newCount = evaluateProcessContinuity(before, { ...after, uncleanExitCount: 2, lastUncleanExit: { detectedAt: "2026-12-25T00:00:00Z" } }, {
    sinceMs: SINCE,
    allowPreexistingUnclean: true,
  });
  assert.equal(newCount.pass, false);
  assert.ok(newCount.violations.some((v) => v.rule === "unclean_exit_detected"));

  const newerDetected = evaluateProcessContinuity(before, { ...after, lastUncleanExit: { detectedAt: "2026-12-25T01:00:00Z" } }, {
    sinceMs: SINCE,
    allowPreexistingUnclean: true,
  });
  assert.equal(newerDetected.pass, false);
  assert.ok(newerDetected.violations.some((v) => v.rule === "unclean_exit_detected"));
});

test("evaluateProcessContinuity：lastUncleanExit.detectedAt >= effectiveSinceMs 触发 unclean_exit_detected", () => {
  const before = { processRunId: "run-aaa", sinceMs: SINCE, uncleanExitCount: 0, serverNowMs: Date.parse("2026-12-25T04:00:00Z") };
  const after = {
    processRunId: "run-aaa",
    sinceMs: SINCE,
    uncleanExitCount: 0,
    lastUncleanExit: { detectedAt: "2026-12-25T04:00:01Z" },
  };
  const res = evaluateProcessContinuity(before, after, { sinceMs: SINCE });
  assert.equal(res.pass, false);
  assert.ok(res.violations.some((v) => v.rule === "unclean_exit_detected"));
  assert.equal(res.detail.effectiveSinceMs, Date.parse("2026-12-25T04:00:00Z"));
});

test("resolveEffectiveSinceMs：优先纯服务端时钟，仅 null 时回退宿主机 sinceMs - 1000（严禁 Math.min）", () => {
  assert.equal(resolveEffectiveSinceMs({ serverNowMs: 1_000, sinceMs: 5_000 }, 5_000), 1_000);
  assert.equal(resolveEffectiveSinceMs({ serverNowMs: 9_000, sinceMs: 5_000 }, 5_000), 9_000);
  assert.equal(resolveEffectiveSinceMs({ serverNowMs: null }, 5_000), 4_000);
  assert.equal(resolveEffectiveSinceMs({ serverNowMs: null }, 200), 0);
});

test("captureProcessContinuityHttp：从 runtime-summary 与 causal 端点正确采集，并解析 serverNowMs/totalMatched", async () => {
  const sinceMs = Date.parse("2026-12-25T04:00:00.000Z");
  const snap = await captureProcessContinuityHttp({
    baseUrl: "http://127.0.0.1:55176",
    cookie: "sid=abc",
    sinceMs,
    fetchFn: mockHttp(),
  });
  assert.equal(snap.processRunId, "run-123");
  assert.equal(snap.uncleanExitCount, 1);
  assert.equal(snap.summaryStatus, 200);
  assert.equal(snap.causalStatus, 200);
  assert.equal(snap.serverNowMs, Date.parse("2026-12-25T04:00:00.000Z"));

  const truncated = await captureProcessContinuityHttp({
    baseUrl: "http://127.0.0.1:55176",
    cookie: "sid=abc",
    sinceMs,
    fetchFn: mockHttp({
      causal: {
        data: {
          entries: [{ kind: "unclean_exit_detected", tsMs: Date.parse("2026-12-25T04:01:00.000Z") }],
          totalMatched: 60,
        },
      },
    }),
  });
  assert.equal(truncated.uncleanExitCount, 60, "totalMatched 大于 entries 数量时不得被 limit=50 截断漏计");
  const evalTruncated = evaluateProcessContinuity(
    { processRunId: "run-1", uncleanExitCount: 0, serverNowMs: sinceMs },
    { processRunId: "run-1", uncleanExitCount: truncated.uncleanExitCount, lastUncleanExit: null },
    { sinceMs },
  );
  assert.equal(evalTruncated.pass, false);
  assert.ok(evalTruncated.violations.some((v) => v.rule === "unclean_exit_detected"));
});

test("captureProcessContinuityHttp：诊断端点 401/500/超时 fail-closed", async () => {
  const failed = await captureProcessContinuityHttp({
    baseUrl: "http://127.0.0.1:55176",
    cookie: "sid=abc",
    sinceMs: SINCE,
    fetchFn: mockHttp({ summary: { status: 500 }, causal: { status: 500 } }),
  });
  assert.equal(failed.processRunId, null);
  assert.equal(failed.uncleanExitCount, null);
  assert.equal(failed.serverNowMs, null);
  const res = evaluateProcessContinuity(failed, failed, { sinceMs: SINCE });
  assert.equal(res.pass, false);
  assert.ok(res.violations.some((v) => v.rule === "process_run_id_missing_before"));
  assert.ok(res.violations.some((v) => v.rule === "unclean_exit_unverified"));

  const rejected = await captureProcessContinuityHttp({
    baseUrl: "http://127.0.0.1:55176",
    cookie: "sid=abc",
    sinceMs: SINCE,
    fetchFn: mockHttp({ summary: { status: 401 }, causal: { status: 401 } }),
  });
  assert.equal(rejected.processRunId, null);
  assert.equal(rejected.uncleanExitCount, null);

  const timingOut = await captureProcessContinuityHttp({
    baseUrl: "http://127.0.0.1:55176",
    cookie: "sid=abc",
    sinceMs: SINCE,
    fetchFn: async () => {
      throw new Error("timeout");
    },
  });
  assert.equal(timingOut.summaryStatus, 0);
  assert.equal(timingOut.uncleanExitCount, null);
});

test("captureProcessContinuityContainer：ENOENT 且 heartbeat 有效时计 0，损坏行/读错/prev 心跳 fail-closed", (t) => {
  const dir = withTempDir(t);
  const now = Date.now();
  writeFileSync(
    path.join(dir, "runtime-heartbeat.json"),
    JSON.stringify({ processRunId: "run-container", pid: 12, startedAt: new Date(now - 60_000).toISOString(), updatedAt: new Date(now).toISOString(), cleanExit: false }),
  );

  const enoent = captureProcessContinuityContainer("fake", now - 60_000, { dir, execFn: (cmd, args) => localExec(args[4]) });
  assert.equal(enoent.processRunId, "run-container");
  assert.equal(enoent.causalFileState, "enoent");
  assert.equal(enoent.uncleanExitCount, 0);
  assert.equal(typeof enoent.serverNowMs, "number");
  assert.equal(evaluateProcessContinuity(enoent, enoent, { sinceMs: now - 60_000 }).pass, true);

  writeFileSync(
    path.join(dir, "causal-diagnostics.jsonl"),
    `${JSON.stringify({ kind: "unclean_exit_detected", tsMs: now - 10_000, ts: "old" })}\n{bad-json\n`,
  );
  const corrupted = captureProcessContinuityContainer("fake", now - 60_000, { dir, execFn: (cmd, args) => localExec(args[4]) });
  assert.equal(corrupted.causalParseErrors, 1);
  assert.equal(corrupted.uncleanExitCount, null);
  const corruptEval = evaluateProcessContinuity(enoent, corrupted, { sinceMs: now - 60_000 });
  assert.equal(corruptEval.pass, false);
  assert.ok(corruptEval.violations.some((v) => v.rule === "unclean_exit_unverified"));

  writeFileSync(
    path.join(dir, "causal-diagnostics.jsonl"),
    `${JSON.stringify({ kind: "unclean_exit_detected", tsMs: now - 10_000, ts: "1970-01-01T00:00:00Z" })}\n${JSON.stringify({ kind: "unclean_exit_detected", tsMs: now - 120_000, ts: "old" })}\n`,
  );
  const counted = captureProcessContinuityContainer("fake", now - 60_000, { dir, execFn: (cmd, args) => localExec(args[4]) });
  assert.equal(counted.uncleanExitCount, 1, "tsMs 优先于 ts，且早于窗口的条目不计入");
  const countedEval = evaluateProcessContinuity(enoent, counted, { sinceMs: now - 60_000 });
  assert.equal(countedEval.pass, false);
  assert.ok(countedEval.violations.some((v) => v.rule === "unclean_exit_detected"));

  rmSync(path.join(dir, "causal-diagnostics.jsonl"));
  mkdirSync(path.join(dir, "causal-diagnostics.jsonl"));
  const nonEnoent = captureProcessContinuityContainer("fake", now - 60_000, { dir, execFn: (cmd, args) => localExec(args[4]) });
  assert.equal(nonEnoent.causalFileState, "read_error");
  assert.equal(nonEnoent.uncleanExitCount, null);
});

test("captureProcessContinuityContainer：runtime-heartbeat.prev.json 5s 兜底判定 prevHeartbeatUnclean", (t) => {
  const dir = withTempDir(t);
  const now = Date.now();
  writeFileSync(
    path.join(dir, "runtime-heartbeat.json"),
    JSON.stringify({ processRunId: "run-new", pid: 20, startedAt: new Date(now - 10_000).toISOString(), updatedAt: new Date(now).toISOString(), cleanExit: false }),
  );
  writeFileSync(
    path.join(dir, "runtime-heartbeat.prev.json"),
    JSON.stringify({ processRunId: "run-old", cleanExit: false, updatedAt: new Date(now - 3_000).toISOString() }),
  );
  writeFileSync(path.join(dir, "causal-diagnostics.jsonl"), "");

  const before = {
    processRunId: "run-new",
    uncleanExitCount: 0,
    serverNowMs: now - 10_000,
  };
  const after = captureProcessContinuityContainer("fake", now - 10_000, { dir, execFn: (cmd, args) => localExec(args[4]) });
  assert.equal(after.prevHeartbeatUnclean, true);
  const res = evaluateProcessContinuity(before, after, { sinceMs: now - 10_000 });
  assert.equal(res.pass, false);
  assert.ok(res.violations.some((v) => v.rule === "unclean_exit_detected"));

  // 旧归档超出 5s 兜底窗口时不应误报
  writeFileSync(
    path.join(dir, "runtime-heartbeat.prev.json"),
    JSON.stringify({ processRunId: "run-old", cleanExit: false, updatedAt: new Date(now - 30_000).toISOString() }),
  );
  const stale = captureProcessContinuityContainer("fake", now - 10_000, { dir, execFn: (cmd, args) => localExec(args[4]) });
  assert.equal(stale.prevHeartbeatUnclean, false);
});

test("captureProcessContinuityContainer：heartbeat 缺失或损坏时 processRunId=null 且 ENOENT 不得 fail-open", (t) => {
  const dir = withTempDir(t);
  const now = Date.now();
  const snap = captureProcessContinuityContainer("fake", now - 60_000, { dir, execFn: (cmd, args) => localExec(args[4]) });
  assert.equal(snap.processRunId, null);
  assert.equal(snap.uncleanExitCount, null, "heartbeat 无效时 causal ENOENT 不得计 0");
  assert.equal(snap.causalFileState, "enoent_unverified");
  const res = evaluateProcessContinuity(snap, snap, { sinceMs: now });
  assert.equal(res.pass, false);
  assert.ok(res.violations.some((v) => v.rule === "process_run_id_missing_before"));
  assert.ok(res.violations.some((v) => v.rule === "unclean_exit_unverified"));
});
