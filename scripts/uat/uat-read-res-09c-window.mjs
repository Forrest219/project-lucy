/**
 * UAT-READ-RES-09-C 混压窗口判定（纯函数，供跑器与单测共用）。
 *
 * 合同：docs/qa/uat/suites/interactive-read-resilience/cases.md §UAT-READ-RES-09（09-C）
 *   - A 类 503 为 0，登记表外 503 为 0，压力窗 C 类为 0；
 *   - 任一格连续降级超 180 秒（D_max）判 FAIL；
 *   - 每格至少 10 个前台样本；
 *   - 合法问数与独立 SQL 值一致。
 */
import { A_CLASS_BUSY_REASONS } from "./interactive-read-resilience.mjs";

export const MIX_DEFAULTS = Object.freeze({
  durationMs: 15 * 60_000,
  queryIntervalMs: 5_000,
  handshakeConcurrency: 50,
  queryConcurrency: 50,
  apiProbeIntervalMs: 5_000,
  probeIntervalMs: 1_000,
  maxContinuousDegradedMs: 180_000,
  minSamplesPerCell: 10,
  degradedGapMs: 5_000
});

const C_CLASS_BUSY_REASONS = new Set(["ACCESS_RECOVERY_REQUIRED", "DISPLAY_RECONCILIATION_FAILED"]);

export function planMixWindows({
  durationMs = MIX_DEFAULTS.durationMs,
  intervalMs = MIX_DEFAULTS.queryIntervalMs,
  startMs = 0
} = {}) {
  if (!(durationMs > 0) || !(intervalMs > 0)) throw new Error("durationMs and intervalMs must be > 0");
  const windows = [];
  for (let t = 0; t < durationMs; t += intervalMs) {
    windows.push({
      index: windows.length,
      startMs: startMs + t,
      endMs: startMs + Math.min(t + intervalMs, durationMs),
      durationMs: Math.min(t + intervalMs, durationMs) - t
    });
  }
  return windows;
}

/** 连续降级时长：相邻降级样本间隔超过 degradedGapMs 即视为间断。 */
export function longestDegradedRun(receipts = [], { gapMs = MIX_DEFAULTS.degradedGapMs, at = (r) => r.clientDoneMs } = {}) {
  const degraded = receipts
    .filter((r) => r.display && (r.display.state === "stale" || r.display.state === "pending"))
    .map((r) => ({ t: Number(at(r)), state: r.display.state }))
    .filter((r) => Number.isFinite(r.t))
    .sort((a, b) => a.t - b.t);
  let longest = 0;
  let runStart = null;
  let prev = null;
  for (const item of degraded) {
    if (runStart == null) {
      runStart = item.t;
      prev = item.t;
      continue;
    }
    if (item.t - prev > gapMs) {
      longest = Math.max(longest, prev - runStart);
      runStart = item.t;
    }
    prev = item.t;
  }
  if (runStart != null) longest = Math.max(longest, prev - runStart);
  return longest;
}

export function judgeMixWindow({ receipts = [], cells = [], opts = {} } = {}) {
  const cfg = { ...MIX_DEFAULTS, ...opts };
  const issues = [];
  const busy503 = receipts.filter((r) => r.httpStatus === 503);
  const classA = busy503.filter((r) => A_CLASS_BUSY_REASONS.includes(r.busyReason));
  if (classA.length) issues.push({ code: "classA_503", count: classA.length });
  const unregistered = busy503.filter((r) => !A_CLASS_BUSY_REASONS.includes(r.busyReason) && !C_CLASS_BUSY_REASONS.has(r.busyReason));
  if (unregistered.length) issues.push({ code: "unregistered_503", count: unregistered.length });
  const classC = busy503.filter((r) => C_CLASS_BUSY_REASONS.has(r.busyReason));
  if (classC.length) issues.push({ code: "classC_503", count: classC.length });

  const longest = longestDegradedRun(receipts, { gapMs: cfg.degradedGapMs, at: (r) => r.clientDoneMs });
  if (longest > cfg.maxContinuousDegradedMs) {
    issues.push({ code: "continuous_degraded_exceeded", longestMs: longest, limitMs: cfg.maxContinuousDegradedMs });
  }

  const below = cells.filter((cell) => receipts.filter((r) => r.cell === cell.id).length < cfg.minSamplesPerCell);
  if (below.length) issues.push({ code: "sample_below_floor", cells: below.map((c) => c.id), floor: cfg.minSamplesPerCell });

  const wrong = receipts.filter(
    (r) => r.kind === "query" && r.expected?.sqlValue != null && r.observed?.sqlValue != null && String(r.expected.sqlValue) !== String(r.observed.sqlValue)
  );
  if (wrong.length) issues.push({ code: "query_value_mismatch", count: wrong.length });

  return {
    verdict: issues.length === 0 ? "PASS" : "FAIL",
    issues,
    metrics: {
      receipts: receipts.length,
      cells: cells.length,
      busy503: busy503.length,
      classA: classA.length,
      classC: classC.length,
      longestDegradedMs: longest
    }
  };
}
