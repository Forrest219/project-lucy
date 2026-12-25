#!/usr/bin/env node
/**
 * REQ-0317 SC-01：共享进程连续性硬门禁库正负控与 fail-closed。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  captureProcessContinuityContainer,
  captureProcessContinuityHttp,
  evaluateProcessContinuity,
  resolveEffectiveSinceMs,
} from "../lib/process-continuity-gate.mjs";

const RUN_A = "run-aaa-111";
const RUN_B = "run-bbb-222";
const SERVER_NOW = "2026-12-25T07:00:00.000Z";
const SERVER_NOW_MS = Date.parse(SERVER_NOW);
const HOST_SINCE = SERVER_NOW_MS + 60_000;

function snap(overrides = {}) {
  return {
    processRunId: RUN_A,
    serverNowMs: SERVER_NOW_MS,
    startedAt: "2026-12-25T06:00:00.000Z",
    uptimeS: 3600,
    lastUncleanExit: null,
    uncleanExitCount: 0,
    prevHeartbeatUnclean: false,
    sinceMs: SERVER_NOW_MS,
    ...overrides,
  };
}

function jsonResponse(status, body) {
  return {
    status,
    text: async () => JSON.stringify(body),
    json: async () => body,
  };
}

function makeHttpFetch({ summary, causal, summaryStatus = 200, causalStatus = 200, throwOn } = {}) {
  return async (url) => {
    if (throwOn && String(url).includes(throwOn)) {
      throw new Error("timeout");
    }
    if (String(url).includes("/api/admin/diagnostics/runtime-summary")) {
      return jsonResponse(summaryStatus, summary ?? { ok: true, data: {} });
    }
    if (String(url).includes("/api/admin/diagnostics/causal")) {
      return jsonResponse(causalStatus, causal ?? { ok: true, data: { entries: [], totalMatched: 0 } });
    }
    return jsonResponse(404, { ok: false });
  };
}

test("evaluateProcessContinuity：processRunId 恒定且 uncleanExitCount === 0 判 PASS", () => {
  const result = evaluateProcessContinuity(snap(), snap({ serverNowMs: SERVER_NOW_MS + 1000 }));
  assert.equal(result.pass, true);
  assert.equal(result.verdict, "PASS");
  assert.equal(result.violations.length, 0);
  assert.equal(result.detail.processRunIdBefore, RUN_A);
  assert.equal(result.detail.processRunIdAfter, RUN_A);
  assert.equal(result.detail.uncleanExitCount, 0);
});

test("evaluateProcessContinuity：processRunId 变更判 process_run_id_changed", () => {
  const result = evaluateProcessContinuity(snap(), snap({ processRunId: RUN_B }));
  assert.equal(result.pass, false);
  assert.equal(result.verdict, "FAIL");
  assert.ok(result.violations.some((v) => v.rule === "process_run_id_changed"));
});

test("evaluateProcessContinuity：跑前 processRunId 缺失判 process_run_id_missing_before", () => {
  const result = evaluateProcessContinuity(snap({ processRunId: null }), snap());
  assert.equal(result.pass, false);
  assert.ok(result.violations.some((v) => v.rule === "process_run_id_missing_before"));
});

test("evaluateProcessContinuity：跑后 processRunId 空串判 process_run_id_missing_after", () => {
  const result = evaluateProcessContinuity(snap(), snap({ processRunId: "  " }));
  assert.equal(result.pass, false);
  assert.ok(result.violations.some((v) => v.rule === "process_run_id_missing_after"));
});

test("evaluateProcessContinuity：uncleanExitCount 为 null 判 unclean_exit_unverified", () => {
  const result = evaluateProcessContinuity(snap(), snap({ uncleanExitCount: null }));
  assert.equal(result.pass, false);
  assert.ok(result.violations.some((v) => v.rule === "unclean_exit_unverified"));
});

test("evaluateProcessContinuity：跑前已有 unclean 且默认不允许基线污染判 unclean_exit_detected_before_window", () => {
  const result = evaluateProcessContinuity(snap({ uncleanExitCount: 1 }), snap({ uncleanExitCount: 1 }));
  assert.equal(result.pass, false);
  assert.ok(result.violations.some((v) => v.rule === "unclean_exit_detected_before_window"));
});

test("evaluateProcessContinuity：跑后 uncleanExitCount > 0 判 unclean_exit_detected", () => {
  const result = evaluateProcessContinuity(snap(), snap({ uncleanExitCount: 2 }));
  assert.equal(result.pass, false);
  assert.ok(result.violations.some((v) => v.rule === "unclean_exit_detected"));
});

test("evaluateProcessContinuity：lastUncleanExit.detectedAt >= effectiveSinceMs 判 unclean_exit_detected", () => {
  const result = evaluateProcessContinuity(
    snap(),
    snap({
      uncleanExitCount: 0,
      lastUncleanExit: { detectedAt: SERVER_NOW },
    }),
    { sinceMs: SERVER_NOW_MS },
  );
  assert.equal(result.pass, false);
  assert.ok(result.violations.some((v) => v.rule === "unclean_exit_detected"));
});

test("evaluateProcessContinuity：容器通道 prevHeartbeatUnclean 判 unclean_exit_detected", () => {
  const result = evaluateProcessContinuity(snap(), snap({ prevHeartbeatUnclean: true }));
  assert.equal(result.pass, false);
  assert.ok(result.violations.some((v) => v.rule === "unclean_exit_detected"));
});

test("evaluateProcessContinuity：allowPreexistingUnclean 仅在新增计数或新 detectedAt 时触发", () => {
  const before = snap({
    uncleanExitCount: 1,
    lastUncleanExit: { detectedAt: "2026-12-25T06:30:00.000Z" },
  });
  const same = evaluateProcessContinuity(
    before,
    snap({
      uncleanExitCount: 1,
      lastUncleanExit: { detectedAt: "2026-12-25T06:30:00.000Z" },
    }),
    { allowPreexistingUnclean: true, sinceMs: SERVER_NOW_MS },
  );
  assert.equal(same.pass, true);

  const grown = evaluateProcessContinuity(
    before,
    snap({
      uncleanExitCount: 2,
      lastUncleanExit: { detectedAt: "2026-12-25T07:01:00.000Z" },
    }),
    { allowPreexistingUnclean: true, sinceMs: SERVER_NOW_MS },
  );
  assert.equal(grown.pass, false);
  assert.ok(grown.violations.some((v) => v.rule === "unclean_exit_detected"));
});

test("resolveEffectiveSinceMs：优先纯服务端时钟，禁止 Math.min 混用宿主机时钟", () => {
  const before = snap({ serverNowMs: SERVER_NOW_MS, sinceMs: HOST_SINCE });
  const effective = resolveEffectiveSinceMs(before, HOST_SINCE);
  assert.equal(effective, SERVER_NOW_MS);
  assert.notEqual(effective, HOST_SINCE);
  assert.notEqual(effective, Math.min(HOST_SINCE, SERVER_NOW_MS - 1));
});

test("resolveEffectiveSinceMs：仅当 serverNowMs 缺失时回退宿主机 sinceMs-1000", () => {
  const before = snap({ serverNowMs: null, sinceMs: HOST_SINCE });
  assert.equal(resolveEffectiveSinceMs(before, HOST_SINCE), Math.max(0, HOST_SINCE - 1000));
});

test("captureProcessContinuityHttp：提取 processRunId、window.until 与 totalMatched", async () => {
  const fetchFn = makeHttpFetch({
    summary: {
      ok: true,
      data: {
        processRunId: RUN_A,
        startedAt: "2026-12-25T06:00:00.000Z",
        uptimeS: 12,
        window: { until: SERVER_NOW, since: "2026-12-25T06:00:00.000Z", hours: 1 },
        lastUncleanExit: null,
      },
    },
    causal: {
      ok: true,
      data: {
        processRunId: RUN_A,
        entries: [{ kind: "unclean_exit_detected", tsMs: SERVER_NOW_MS - 10 }],
        totalMatched: 3,
      },
    },
  });
  const cap = await captureProcessContinuityHttp({
    baseUrl: "http://127.0.0.1:9",
    cookie: "lucy_admin_session=x",
    sinceMs: SERVER_NOW_MS - 1000,
    fetchFn,
  });
  assert.equal(cap.processRunId, RUN_A);
  assert.equal(cap.serverNowMs, SERVER_NOW_MS);
  assert.equal(cap.uncleanExitCount, 3);
  assert.equal(cap.totalMatched, 3);
});

test("captureProcessContinuityHttp：诊断 401/500/超时 fail-closed 置 null", async () => {
  const unauth = await captureProcessContinuityHttp({
    baseUrl: "http://127.0.0.1:9",
    cookie: "lucy_admin_session=x",
    sinceMs: SERVER_NOW_MS,
    fetchFn: makeHttpFetch({ summaryStatus: 401, causalStatus: 401, summary: { ok: false }, causal: { ok: false } }),
  });
  assert.equal(unauth.processRunId, null);
  assert.equal(unauth.uncleanExitCount, null);
  assert.equal(unauth.summaryStatus, 401);

  const serverErr = await captureProcessContinuityHttp({
    baseUrl: "http://127.0.0.1:9",
    cookie: "lucy_admin_session=x",
    sinceMs: SERVER_NOW_MS,
    fetchFn: makeHttpFetch({ summaryStatus: 500, causalStatus: 500, summary: { ok: false }, causal: { ok: false } }),
  });
  assert.equal(serverErr.uncleanExitCount, null);

  const timedOut = await captureProcessContinuityHttp({
    baseUrl: "http://127.0.0.1:9",
    cookie: "lucy_admin_session=x",
    sinceMs: SERVER_NOW_MS,
    timeoutMs: 20,
    fetchFn: makeHttpFetch({ throwOn: "runtime-summary" }),
  });
  assert.equal(timedOut.processRunId, null);
  assert.equal(timedOut.uncleanExitCount, null);
});

test("captureProcessContinuityHttp：totalMatched > entries.length 仍按真实命中计数", async () => {
  const fetchFn = makeHttpFetch({
    summary: {
      ok: true,
      data: {
        processRunId: RUN_A,
        window: { until: SERVER_NOW },
        lastUncleanExit: null,
      },
    },
    causal: {
      ok: true,
      data: {
        entries: Array.from({ length: 2 }, (_, i) => ({ kind: "unclean_exit_detected", tsMs: SERVER_NOW_MS + i })),
        totalMatched: 51,
      },
    },
  });
  const cap = await captureProcessContinuityHttp({
    baseUrl: "http://127.0.0.1:9",
    cookie: "c",
    sinceMs: SERVER_NOW_MS,
    fetchFn,
  });
  const verdict = evaluateProcessContinuity(snap({ uncleanExitCount: 0 }), cap, { sinceMs: SERVER_NOW_MS });
  assert.equal(cap.uncleanExitCount, 51);
  assert.equal(verdict.pass, false);
  assert.ok(verdict.violations.some((v) => v.rule === "unclean_exit_detected"));
});

function containerReader(files) {
  return async (filePath) => {
    if (!(filePath in files)) {
      const err = new Error(`ENOENT: ${filePath}`);
      err.code = "ENOENT";
      throw err;
    }
    const value = files[filePath];
    if (value && value.error) {
      const err = new Error(value.error.message || value.error.code);
      err.code = value.error.code;
      throw err;
    }
    return typeof value === "string" ? value : JSON.stringify(value);
  };
}

const HB = "/data/lucy/.ktx-ui/runtime-heartbeat.json";
const PREV = "/data/lucy/.ktx-ui/runtime-heartbeat.prev.json";
const CAUSAL = "/data/lucy/.ktx-ui/causal-diagnostics.jsonl";

test("captureProcessContinuityContainer：优先比较数字 tsMs，ENOENT 且心跳有效计 0", async () => {
  const cap = await captureProcessContinuityContainer("lucy-1", SERVER_NOW_MS - 1000, {
    readFile: containerReader({
      [HB]: { processRunId: RUN_A, pid: 12, startedAt: SERVER_NOW, updatedAt: SERVER_NOW, cleanExit: false },
    }),
    now: () => SERVER_NOW_MS,
  });
  assert.equal(cap.processRunId, RUN_A);
  assert.equal(cap.causalFileState, "enoent");
  assert.equal(cap.uncleanExitCount, 0);
  assert.equal(cap.serverNowMs, SERVER_NOW_MS);
});

test("captureProcessContinuityContainer：tsMs 优先于 Date.parse(ts)，窗口内 unclean 计数", async () => {
  const oldTs = "2020-01-01T00:00:00.000Z";
  const cap = await captureProcessContinuityContainer("lucy-1", SERVER_NOW_MS - 500, {
    readFile: containerReader({
      [HB]: { processRunId: RUN_A, pid: 12, startedAt: SERVER_NOW, updatedAt: SERVER_NOW, cleanExit: false },
      [CAUSAL]: [
        JSON.stringify({ kind: "unclean_exit_detected", ts: oldTs, tsMs: SERVER_NOW_MS - 100 }),
        JSON.stringify({ kind: "other", tsMs: SERVER_NOW_MS }),
      ].join("\n"),
    }),
    now: () => SERVER_NOW_MS,
  });
  assert.equal(cap.uncleanExitCount, 1);
});

test("captureProcessContinuityContainer：EACCES / JSON 损坏 fail-closed 置 uncleanExitCount null", async () => {
  const eacces = await captureProcessContinuityContainer("lucy-1", SERVER_NOW_MS, {
    readFile: containerReader({
      [HB]: { processRunId: RUN_A, pid: 12, startedAt: SERVER_NOW, updatedAt: SERVER_NOW, cleanExit: false },
      [CAUSAL]: { error: { code: "EACCES", message: "permission denied" } },
    }),
    now: () => SERVER_NOW_MS,
  });
  assert.equal(eacces.uncleanExitCount, null);

  const corrupt = await captureProcessContinuityContainer("lucy-1", SERVER_NOW_MS, {
    readFile: containerReader({
      [HB]: { processRunId: RUN_A, pid: 12, startedAt: SERVER_NOW, updatedAt: SERVER_NOW, cleanExit: false },
      [CAUSAL]: "{not-json\n",
    }),
    now: () => SERVER_NOW_MS,
  });
  assert.equal(corrupt.uncleanExitCount, null);
  assert.ok(corrupt.causalParseErrors > 0);
});

test("captureProcessContinuityContainer：心跳缺失或 processRunId 非法 fail-closed", async () => {
  const missing = await captureProcessContinuityContainer("lucy-1", SERVER_NOW_MS, {
    readFile: containerReader({}),
    now: () => SERVER_NOW_MS,
  });
  assert.equal(missing.processRunId, null);

  const badJson = await captureProcessContinuityContainer("lucy-1", SERVER_NOW_MS, {
    readFile: containerReader({ [HB]: "{bad" }),
    now: () => SERVER_NOW_MS,
  });
  assert.equal(badJson.processRunId, null);
});

test("captureProcessContinuityContainer：prevHeartbeatUnclean 5s 兜底", async () => {
  const cap = await captureProcessContinuityContainer("lucy-1", SERVER_NOW_MS, {
    readFile: containerReader({
      [HB]: { processRunId: RUN_B, pid: 99, startedAt: SERVER_NOW, updatedAt: SERVER_NOW, cleanExit: false },
      [PREV]: {
        processRunId: RUN_A,
        pid: 12,
        startedAt: "2026-12-25T06:00:00.000Z",
        updatedAt: new Date(SERVER_NOW_MS - 4000).toISOString(),
        cleanExit: false,
      },
      [CAUSAL]: "",
    }),
    now: () => SERVER_NOW_MS,
  });
  assert.equal(cap.prevHeartbeatUnclean, true);
  const verdict = evaluateProcessContinuity(
    snap({ processRunId: RUN_A }),
    cap,
    { sinceMs: SERVER_NOW_MS },
  );
  assert.equal(verdict.pass, false);
  assert.ok(verdict.violations.some((v) => v.rule === "process_run_id_changed" || v.rule === "unclean_exit_detected"));
});
