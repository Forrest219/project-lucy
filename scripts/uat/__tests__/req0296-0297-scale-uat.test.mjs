#!/usr/bin/env node
/**
 * REQ-0317 SC-03 / SC-04：AAGC-04 硬门禁与 2026-12-22 503 洗绿回放。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateAagc04 } from "../req0296-0297-scale-uat.mjs";

function passingInput(overrides = {}) {
  const probes = Array.from({ length: 10 }, () => ({ status: 200, ms: 12 }));
  const calls = Array.from({ length: 20 }, (_, i) => ({ window: "24h", status: 200, ms: 40 + i }));
  return {
    rows: 1_000_000,
    probes,
    calls,
    warmupFailures: [],
    continuityBefore: { processRunId: "run-a", uncleanExitCount: 0, lastUncleanExit: null, serverNowMs: 1 },
    continuityAfter: { processRunId: "run-a", uncleanExitCount: 0, lastUncleanExit: null, serverNowMs: 2 },
    containerBefore: { startedAt: "t0", restartCount: 0, running: true },
    containerAfter: { startedAt: "t0", restartCount: 0, running: true },
    warmup: { skipped: false },
    ...overrides,
  };
}

test("evaluateAagc04：100% HTTP 200 + livez + 连续性通过判 PASS", () => {
  const result = evaluateAagc04(passingInput());
  assert.equal(result.verdict, "PASS");
  assert.equal(result.summaryMetrics.non200, 0);
  assert.equal(result.summaryMetrics.count503, 0);
  assert.equal(result.summaryMetrics.ratio503, 0);
  assert.ok(result.checks.every((c) => c.pass));
});

test("evaluateAagc04：任一审计调用非 200 不得洗绿，含 503", () => {
  const input = passingInput();
  input.calls[3] = { window: "24h", status: 503, ms: 5100, code: "AUDIT_QUERY_BUSY" };
  const result = evaluateAagc04(input);
  assert.equal(result.verdict, "FAIL");
  assert.ok(result.summaryMetrics.non200 >= 1);
  assert.ok(result.summaryMetrics.count503 >= 1);
  assert.ok(result.failureReasons.some((r) => /non200|503/i.test(r)));
});

test("evaluateAagc04：回放 2026-12-22 30146 次 503 必判 FAIL 且输出 ratio503", () => {
  const total = 30_350;
  const count503 = 30_146;
  const calls = [
    ...Array.from({ length: count503 }, () => ({ window: "24h", status: 503, ms: 5100 })),
    ...Array.from({ length: total - count503 }, () => ({ window: "24h", status: 200, ms: 40 })),
  ];
  const result = evaluateAagc04(passingInput({ calls }));
  assert.equal(result.verdict, "FAIL");
  assert.equal(result.summaryMetrics.count503, 30146);
  assert.equal(result.summaryMetrics.non200, 30146);
  assert.ok(result.summaryMetrics.ratio503 > 99);
  assert.ok(result.failureReasons.some((r) => String(r).includes("30146") || /503/.test(r)));
  assert.ok(result.failureReasons.some((r) => /ratio503|99/.test(String(r))));
});

test("evaluateAagc04：warmupFailures 非空直接 FAIL", () => {
  const result = evaluateAagc04(passingInput({
    warmupFailures: [{ epoch: 0, window: "24h", status: 503 }],
  }));
  assert.equal(result.verdict, "FAIL");
});

test("evaluateAagc04：进程连续性失败不得 PASS", () => {
  const result = evaluateAagc04(passingInput({
    continuityAfter: { processRunId: "run-b", uncleanExitCount: 1, lastUncleanExit: { detectedAt: "2026-12-22T00:00:00.000Z" } },
  }));
  assert.equal(result.verdict, "FAIL");
  assert.equal(result.continuity.pass, false);
});

test("evaluateAagc04：livez 非 200 或 P99 >= 200ms 判 FAIL", () => {
  const livezFail = evaluateAagc04(passingInput({
    probes: [{ status: 503, ms: 10 }, { status: 200, ms: 10 }],
  }));
  assert.equal(livezFail.verdict, "FAIL");

  const slow = evaluateAagc04(passingInput({
    probes: Array.from({ length: 100 }, (_, i) => ({ status: 200, ms: i >= 98 ? 250 : 10 })),
  }));
  assert.equal(slow.verdict, "FAIL");
});
