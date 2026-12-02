/**
 * REQ-0146 — page-trend 统计与相对判定（纯函数，无 I/O，无浏览器依赖）。
 *
 * nearest-rank 与 webui/scripts/entry-performance.mts 的 nearestRank 一致：
 * rank = max(1, ceil(p × n))，从 1 计。相对警告沿用发版基线噪声带口径
 * （webui/scripts/release-perf-relative.mts）：p95 变慢超过 20% 且绝对差
 * 超过 50ms 才是 warn；compare 在 warn 时仍退出 0（D12）。
 */

export const WARN_ABS_MS = 50;
export const WARN_RATIO = 0.2;

/** nearest-rank 分位：排序后第 max(1, ceil(p×n)) 个（从 1 计）。空数组返回 null。 */
export function nearestRank(values, p) {
  if (!Array.isArray(values) || values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil(p * sorted.length));
  return sorted[rank - 1];
}

/** 计入统计轮次的算术平均。空数组返回 null。 */
export function avg(values) {
  if (!Array.isArray(values) || values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** 汇总字段：n、min、avg、p50、p95、p99、max，并保留原始毫秒数组（D9/D10）。 */
export function summarize(values) {
  const samples = Array.isArray(values) ? values : [];
  return {
    n: samples.length,
    min: samples.length ? Math.min(...samples) : null,
    avg: avg(samples),
    p50: nearestRank(samples, 0.5),
    p95: nearestRank(samples, 0.95),
    p99: nearestRank(samples, 0.99),
    max: samples.length ? Math.max(...samples) : null,
    values: samples
  };
}

/**
 * 序列级 empty 聚合（D16）：全部空为 empty，全部非空为 filled，两者都有为 mixed。
 * 无样本返回 null。
 */
export function emptyAggregate(samples) {
  if (!Array.isArray(samples) || samples.length === 0) return null;
  const hasEmpty = samples.some((sample) => sample.empty === true);
  const hasFilled = samples.some((sample) => sample.empty !== true);
  if (hasEmpty && hasFilled) return "mixed";
  return hasEmpty ? "empty" : "filled";
}

/**
 * 单序列相对判定（浏览器 p95，D11）。previous null 表示没有上一份正式报告。
 * 返回 {status, deltaMs, deltaRatio, note}；status ∈ warn | pass | baseline-seed | skip。
 */
export function deltaVerdict({ previousP95 = null, currentP95 = null, hasPrevious }) {
  if (!hasPrevious) {
    return { status: "baseline-seed", deltaMs: null, deltaRatio: null, note: "no previous formal baseline" };
  }
  if (previousP95 == null || previousP95 <= 0 || currentP95 == null) {
    return { status: "skip", deltaMs: null, deltaRatio: null, note: "missing comparable p95" };
  }
  const deltaMs = currentP95 - previousP95;
  const deltaRatio = deltaMs / previousP95;
  if (deltaMs <= 0) {
    return { status: "pass", deltaMs, deltaRatio, note: "not slower" };
  }
  if (deltaMs > WARN_ABS_MS && deltaRatio > WARN_RATIO) {
    return { status: "warn", deltaMs, deltaRatio, note: ">+20% and >+50ms vs previous" };
  }
  return { status: "pass", deltaMs, deltaRatio, note: "single-sided noise" };
}

/**
 * 序列条目必须声明 metric: "primaryReadyMs"（对比键只有浏览器 p95，SC-05）。
 * 缺失或声明为其他度量（如 apiMs）的条目一律 skip，不参与 warn 计算。
 */
const BROWSER_METRIC = "primaryReadyMs";

function metricGuard(entry) {
  if (entry?.metric === BROWSER_METRIC) return null;
  return { status: "skip", note: `对比键必须是 ${BROWSER_METRIC}（实际 ${entry?.metric ?? "缺失"}）` };
}

/**
 * 整份比较（D11/D16/SC-06）。
 *
 * - previous 为 null：整份 baseline-seed。
 * - 档位不同，或角色／Agent／已启用表计数快照不同：整份 skip，不计算 delta，不记 warn；
 *   包括单侧序列在内的全部序列均为 skip。
 * - 每条浏览器序列（metric 非 primaryReadyMs 的条目直接 skip）：
 *   - 仅本次有 → new-series；仅上一份有 → removed-series（都不记 warn）。
 *   - 上一份 p95 为 0 或缺失 → skip。
 *   - 任一侧 empty 为 mixed，或两侧 empty 聚合不同 → skip。
 *   - 其余按 deltaVerdict 判 warn／pass。
 *
 * 返回 {status, series: [...]}。status ∈ baseline-seed | skip | compared。
 */
export function compareReports(current, previous) {
  if (!previous) {
    return {
      status: "baseline-seed",
      note: "no previous formal baseline",
      series: (current?.series ?? []).map((entry) => ({
        id: entry.id,
        status: "baseline-seed",
        previousP95: null,
        currentP95: entry.summary?.p95 ?? null,
        deltaMs: null,
        deltaRatio: null,
        note: "no previous formal baseline"
      }))
    };
  }

  const snapshotDiffers =
    current.tier !== previous.tier ||
    current.counts?.roles !== previous.counts?.roles ||
    current.counts?.agents !== previous.counts?.agents ||
    current.counts?.enabledTables !== previous.counts?.enabledTables;

  const prevById = new Map((previous.series ?? []).map((entry) => [entry.id, entry]));
  const series = (current.series ?? []).map((entry) => {
    const prior = prevById.get(entry.id);
    prevById.delete(entry.id);
    const currentP95 = entry.summary?.p95 ?? null;
    if (!prior) {
      return {
        id: entry.id,
        status: snapshotDiffers ? "skip" : "new-series",
        previousP95: null,
        currentP95,
        deltaMs: null,
        deltaRatio: null,
        note: snapshotDiffers ? "tier or count snapshot differs" : "series only in current report"
      };
    }
    const previousP95 = prior.summary?.p95 ?? null;
    if (snapshotDiffers) {
      return { id: entry.id, status: "skip", previousP95, currentP95, deltaMs: null, deltaRatio: null, note: "tier or count snapshot differs" };
    }
    const metricVerdict = metricGuard(entry);
    if (metricVerdict) {
      return { id: entry.id, status: metricVerdict.status, previousP95, currentP95, deltaMs: null, deltaRatio: null, note: metricVerdict.note };
    }
    const previousEmpty = prior.empty ?? null;
    const currentEmpty = entry.empty ?? null;
    if (currentEmpty === "mixed" || previousEmpty === "mixed" || (currentEmpty !== null && previousEmpty !== null && currentEmpty !== previousEmpty)) {
      return { id: entry.id, status: "skip", previousP95, currentP95, deltaMs: null, deltaRatio: null, note: "empty-state mismatch or mixed" };
    }
    const verdict = deltaVerdict({ previousP95, currentP95, hasPrevious: true });
    return { id: entry.id, ...verdict, previousP95, currentP95 };
  });
  for (const [id, prior] of prevById) {
    series.push({
      id,
      status: snapshotDiffers ? "skip" : "removed-series",
      previousP95: prior.summary?.p95 ?? null,
      currentP95: null,
      deltaMs: null,
      deltaRatio: null,
      note: snapshotDiffers ? "tier or count snapshot differs" : "series only in previous report"
    });
  }
  return {
    status: snapshotDiffers ? "skip" : "compared",
    note: snapshotDiffers ? "tier or count snapshot differs" : null,
    series
  };
}
