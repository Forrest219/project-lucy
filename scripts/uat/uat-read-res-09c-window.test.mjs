import { test } from "node:test";
import assert from "node:assert/strict";
import { planMixWindows, longestDegradedRun, judgeMixWindow, MIX_DEFAULTS } from "./uat-read-res-09c-window.mjs";

test("planMixWindows: 15 minutes at 5s yields 180 windows", () => {
  const windows = planMixWindows();
  assert.equal(windows.length, 180);
  assert.equal(windows.at(-1).endMs, MIX_DEFAULTS.durationMs);
  assert.throws(() => planMixWindows({ durationMs: 0 }), /must be > 0/);
});

test("longestDegradedRun: continuous stale samples accumulate; a long gap resets", () => {
  // 每 5 秒一个样本，连续到 200 秒（gap 不大于 5 秒阈值）
  const continuous = Array.from({ length: 41 }, (_, i) => i * 5_000).map((t) => ({
    clientDoneMs: t,
    display: { state: "stale" }
  }));
  assert.equal(longestDegradedRun(continuous), 200_000);

  // 0–3 秒连续，随后 300 秒处断开；单点不产生持续时间
  const broken = [0, 3_000, 300_000].map((t) => ({ clientDoneMs: t, display: { state: "pending" } }));
  assert.equal(longestDegradedRun(broken), 3_000);
});

test("judgeMixWindow: a clean window passes", () => {
  const cells = [{ id: "X0-001" }];
  const receipts = Array.from({ length: 10 }, (_, i) => ({
    id: `r${i}`,
    cell: "X0-001",
    httpStatus: 200,
    clientDoneMs: i * 1_000,
    display: { state: "fresh", ageMs: 0 },
    kind: "query",
    expected: { sqlValue: 7 },
    observed: { sqlValue: 7 }
  }));
  const result = judgeMixWindow({ receipts, cells });
  assert.equal(result.verdict, "PASS");
  assert.deepEqual(result.issues, []);
});

test("judgeMixWindow: A-class 503, unregistered 503 and C-class 503 all fail", () => {
  const cells = [{ id: "X0-001" }];
  const base = Array.from({ length: 10 }, (_, i) => ({ id: `r${i}`, cell: "X0-001", httpStatus: 200, clientDoneMs: i * 1_000 }));
  const withA = [...base, { id: "a", cell: "X0-001", httpStatus: 503, busyReason: "build_wait_timeout", clientDoneMs: 1_000 }];
  assert.ok(judgeMixWindow({ receipts: withA, cells }).issues.some((i) => i.code === "classA_503"));

  const withUnregistered = [...base, { id: "u", cell: "X0-001", httpStatus: 503, busyReason: "mystery", clientDoneMs: 1_000 }];
  assert.ok(judgeMixWindow({ receipts: withUnregistered, cells }).issues.some((i) => i.code === "unregistered_503"));

  const withC = [...base, { id: "c", cell: "X0-001", httpStatus: 503, busyReason: "DISPLAY_RECONCILIATION_FAILED", clientDoneMs: 1_000 }];
  assert.ok(judgeMixWindow({ receipts: withC, cells }).issues.some((i) => i.code === "classC_503"));
});

test("judgeMixWindow: continuous degraded beyond D_max fails; sample floor and query mismatch fail", () => {
  const cells = [{ id: "X0-001" }];
  const degraded = Array.from({ length: 41 }, (_, i) => i * 5_000).map((t) => ({
    id: `d${t}`,
    cell: "X0-001",
    httpStatus: 200,
    clientDoneMs: t,
    display: { state: "stale", ageMs: 1_000 }
  }));
  const result = judgeMixWindow({ receipts: degraded, cells });
  assert.ok(result.issues.some((i) => i.code === "continuous_degraded_exceeded"));
  assert.ok(!result.issues.some((i) => i.code === "sample_below_floor"));

  const sparse = [{ id: "s", cell: "X0-001", httpStatus: 200, clientDoneMs: 0 }];
  assert.ok(judgeMixWindow({ receipts: sparse, cells }).issues.some((i) => i.code === "sample_below_floor"));

  const wrong = Array.from({ length: 10 }, (_, i) => ({
    id: `q${i}`,
    cell: "X0-001",
    httpStatus: 200,
    clientDoneMs: i,
    kind: "query",
    expected: { sqlValue: 7 },
    observed: { sqlValue: 6 }
  }));
  assert.ok(judgeMixWindow({ receipts: wrong, cells }).issues.some((i) => i.code === "query_value_mismatch"));
});
