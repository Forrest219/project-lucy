#!/usr/bin/env node
/**
 * REQ-0374 G3 — 从机器可读探针报告推导最保守建议值，并支持灵敏度对照与 CI 核对。
 * 直接复用 webui/shared/context-capacity.ts 单一事实源。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CAPACITY_LADDER_RUNGS,
  deriveThreshold,
  passesCell
} from "../../webui/shared/context-capacity.ts";

/** 精确 Clopper-Pearson 单侧置信下界（alpha 默认 0.05，即 95% 置信度）。 */
export function clopperPearsonLowerBound(successes, n, alpha = 0.05) {
  if (!Number.isInteger(n) || n <= 0) return 0;
  if (!Number.isInteger(successes) || successes <= 0) return 0;
  if (successes > n) return 1;
  const k = n - successes; // failures
  const binomCdf = (p) => {
    const q = 1 - p;
    let sum = 0;
    let coeff = 1;
    for (let i = 0; i <= k; i += 1) {
      if (i > 0) coeff = (coeff * (n - i + 1)) / i;
      sum += coeff * Math.pow(q, i) * Math.pow(p, n - i);
    }
    return sum;
  };
  let lo = 0;
  let hi = 1;
  for (let iter = 0; iter < 60; iter += 1) {
    const mid = (lo + hi) / 2;
    if (binomCdf(mid) > alpha) hi = mid;
    else lo = mid;
  }
  return Number(lo.toFixed(6));
}

/** 对 3% / 5% / 10% 窗口占比做灵敏度对照（不改变生效值 5%）。 */
export function computeBudgetSensitivity(derived, minWindow, shares = [0.03, 0.05, 0.1]) {
  const V = CAPACITY_LADDER_RUNGS.filter((r) => r <= derived.firstRoundFloorG);
  if (derived.bisectPoint !== null && derived.bisectAllPassed) {
    V.push(derived.bisectPoint);
  }
  return shares.map((share) => {
    const cap = Math.floor(share * minWindow);
    const eligible = V.filter((v) => v <= Math.min(derived.recallLimit, cap));
    return {
      share,
      capTokens: cap,
      recommendTokens: eligible.length > 0 ? Math.max(...eligible) : null,
      binding: derived.recallLimit <= cap ? "recall" : "budget"
    };
  });
}

export function deriveFromReportObject(report) {
  const res = deriveThreshold({
    reportId: report.reportId,
    matrixId: report.matrixId,
    measuredAt: report.measuredAt,
    estimatorDivisor: report.estimatorDivisor,
    frozenCombos: report.frozenCombos,
    assetTypes: report.assetTypes,
    windowsByCombo: report.windowsByCombo,
    cells: report.cells
  });
  if (!res.ok) return res;
  const minWindow = Math.min(...report.frozenCombos.map((c) => report.windowsByCombo[c]));
  const sensitivity = computeBudgetSensitivity(res.value, minWindow);
  return { ok: true, value: res.value, sensitivity, minWindow };
}

export function summarizeCellConfidence(cell) {
  const buckets = {};
  let totalValid = 0;
  let totalFailures = 0;
  for (const name of ["front", "mid", "tail"]) {
    const b = cell.buckets[name];
    const successes = Math.max(0, b.valid - b.failures);
    totalValid += b.valid;
    totalFailures += b.failures;
    buckets[name] = {
      ...b,
      validRate: b.attempts > 0 ? Number((b.valid / b.attempts).toFixed(4)) : 0,
      lowerBound95: clopperPearsonLowerBound(successes, b.valid, 0.05)
    };
  }
  return {
    comboId: cell.comboId,
    assetType: cell.assetType,
    sizeTokens: cell.sizeTokens,
    passed: passesCell(cell),
    cellLowerBound95: clopperPearsonLowerBound(totalValid - totalFailures, totalValid, 0.05),
    buckets
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const reportPath = process.argv[2];
  if (!reportPath) {
    console.error("Usage: node scripts/capacity/derive-threshold.mjs <report.json>");
    process.exit(2);
  }
  const report = JSON.parse(readFileSync(reportPath, "utf8"));
  const out = deriveFromReportObject(report);
  console.log(JSON.stringify(out, null, 2));
  process.exit(out.ok ? 0 : 1);
}
