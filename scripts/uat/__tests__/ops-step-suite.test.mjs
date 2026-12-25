#!/usr/bin/env node
/**
 * REQ-0317 SC-06：ops-step-suite case07 精确白名单与 --only 解析。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateCase07, parseOnlyArg } from "../ops-step-suite.mjs";

test("parseOnlyArg：同时兼容 --only=07 与 --only 07", () => {
  assert.deepEqual([...parseOnlyArg(["--only=07"])], ["07"]);
  assert.deepEqual([...parseOnlyArg(["--only", "07"])], ["07"]);
  assert.deepEqual([...parseOnlyArg(["--only=R0,07"])].sort(), ["07", "R0"]);
  assert.equal(parseOnlyArg([]).size, 0);
});

function passingCase07(overrides = {}) {
  return {
    stdoutFailureError: { status: 200 },
    stdoutFailureShort: { status: 200 },
    syncSection: [{ status: 202 }, { status: 202 }, { status: 202 }],
    opsSteps: {
      status: 200,
      json: {
        data: {
          stdoutWriteFailed: true,
          stdoutDroppedCount: 2,
          fileWritable: "ok",
        },
      },
    },
    ...overrides,
  };
}

test("evaluateCase07：注入 200、sync-section 202、平铺字段合法且 stdout 失败可见才 PASS", () => {
  const result = evaluateCase07(passingCase07());
  assert.equal(result.verdict, "PASS");
});

test("evaluateCase07：4xx/5xx 与旧 <500 弱断言样本一律 FAIL", () => {
  for (const status of [400, 401, 403, 404, 500, 503]) {
    const injected = evaluateCase07(passingCase07({ stdoutFailureError: { status } }));
    assert.equal(injected.verdict, "FAIL", `stdout-failure ${status} 应 FAIL`);
    const sync = evaluateCase07(passingCase07({
      syncSection: [{ status }, { status: 202 }, { status: 202 }],
    }));
    assert.equal(sync.verdict, "FAIL", `sync-section ${status} 应 FAIL`);
  }
});

test("evaluateCase07：缺少平铺 stdoutWriteFailed 或 writeHealth 嵌套不得 PASS", () => {
  const nested = evaluateCase07(passingCase07({
    opsSteps: {
      status: 200,
      json: { data: { writeHealth: { stdoutWriteFailed: true, stdoutDroppedCount: 2, fileWritable: "ok" } } },
    },
  }));
  assert.equal(nested.verdict, "FAIL");

  const notFailed = evaluateCase07(passingCase07({
    opsSteps: {
      status: 200,
      json: { data: { stdoutWriteFailed: false, stdoutDroppedCount: 0, fileWritable: "ok" } },
    },
  }));
  assert.equal(notFailed.verdict, "FAIL");
});
