/**
 * REQ-0289 v0.6 Plan §2.1 — 分档预算校准（实验候选上限的采样与分项推导）。
 *
 * 只做采样汇总与推导，不调整平台阈值、不改运行参数；未采集/超门限一律判该档失败。
 * 正式校准须在目标档隔离 Docker 中采 5 分钟空载 + 5 分钟典型共载的逐样本，
 * 本模块同时服务测试与 CLI；测试用短窗仅验证算法。
 */

export const CALIBRATION_MIB = 1024 * 1024;

export type CalibrationTier = "L" | "S";

export type CalibrationSample = {
  tMs: number;
  treeRssBytes: number;
  containerCurrentBytes: number | null;
  containerLimitBytes: number | null;
  reservedBytes: number;
};

export type CalibrationWindowSummary = {
  windowMs: number;
  intervalMs: number;
  sampleCount: number;
  treeRssMinBytes: number;
  treeRssP50Bytes: number;
  treeRssPeakBytes: number;
  treeRssP95Bytes: number;
  containerCurrentMinBytes: number | null;
  containerCurrentP50Bytes: number | null;
  containerCurrentP95Bytes: number | null;
  containerCurrentPeakBytes: number | null;
  containerLimitBytes: number | null;
  reservedPeakBytes: number;
  samples: CalibrationSample[];
};

export type TierStaticWorst = {
  tier: CalibrationTier;
  itemsMiB: {
    oldGeneration: number;
    otherV8: number;
    sqliteNativeTemp: number;
    ipcAndResponse: number;
    mainThreadExtra: number;
  };
  staticWorstMiB: number;
  ceilingMiB: number;
};

/** Plan §2.1 候选向量（未验证前不得部署）。 */
export const TIER_STATIC_WORST: Record<CalibrationTier, TierStaticWorst> = {
  L: {
    tier: "L",
    itemsMiB: {
      oldGeneration: 192,
      otherV8: 48,
      sqliteNativeTemp: 64,
      ipcAndResponse: 64,
      mainThreadExtra: 16
    },
    staticWorstMiB: 384,
    ceilingMiB: 384
  },
  S: {
    tier: "S",
    itemsMiB: {
      oldGeneration: 64,
      otherV8: 24,
      sqliteNativeTemp: 24,
      ipcAndResponse: 64,
      mainThreadExtra: 16
    },
    staticWorstMiB: 192,
    ceilingMiB: 192
  }
};

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[index]!;
}

export function summarizeCalibrationWindow(
  samples: CalibrationSample[],
  windowMs: number,
  intervalMs: number
): CalibrationWindowSummary {
  if (samples.length === 0) {
    throw new Error("calibration window produced no samples");
  }
  const tree = samples.map((sample) => sample.treeRssBytes).sort((a, b) => a - b);
  const container = samples
    .map((sample) => sample.containerCurrentBytes)
    .filter((value): value is number => value !== null)
    .sort((a, b) => a - b);
  return {
    windowMs,
    intervalMs,
    sampleCount: samples.length,
    treeRssMinBytes: tree[0]!,
    treeRssP50Bytes: percentile(tree, 0.5),
    treeRssPeakBytes: tree[tree.length - 1]!,
    treeRssP95Bytes: percentile(tree, 0.95),
    containerCurrentMinBytes: container.length > 0 ? container[0]! : null,
    containerCurrentP50Bytes: container.length > 0 ? percentile(container, 0.5) : null,
    containerCurrentP95Bytes: container.length > 0 ? percentile(container, 0.95) : null,
    containerCurrentPeakBytes: container.length > 0 ? container[container.length - 1]! : null,
    containerLimitBytes:
      samples.find((sample) => sample.containerLimitBytes !== null)?.containerLimitBytes ?? null,
    reservedPeakBytes: Math.max(...samples.map((sample) => sample.reservedBytes)),
    samples
  };
}

export async function collectCalibrationWindow(options: {
  durationMs: number;
  intervalMs?: number;
  sampler: () => Promise<CalibrationSample> | CalibrationSample;
  sleep?: (ms: number) => Promise<void>;
  onSample?: (sample: CalibrationSample) => void;
}): Promise<CalibrationWindowSummary> {
  const intervalMs = Math.max(1, options.intervalMs ?? 1_000);
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const samples: CalibrationSample[] = [];
  const startedAt = Date.now();
  const deadline = startedAt + Math.max(1, options.durationMs);
  do {
    const sample = await options.sampler();
    samples.push(sample);
    options.onSample?.(sample);
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await sleep(Math.min(intervalMs, remaining));
  } while (Date.now() <= deadline);
  return summarizeCalibrationWindow(samples, options.durationMs, intervalMs);
}

export type CalibrationDerivation = {
  tier: CalibrationTier;
  staticWorstMiB: number;
  /** 共载窗口按 reservedBytes 拆分的样本数（对账页活跃 / 辅助基线）。 */
  pageActiveSamples: number;
  pageOffSamples: number;
  /** 任务增量 = 页活跃峰值 − 辅助基线 P50；树 RSS 为主，容器 current 并列报告。 */
  taskTreeDeltaBytes: number;
  taskContainerDeltaBytes: number | null;
  baselineTreeP50Bytes: number | null;
  pageActiveTreePeakBytes: number | null;
  baselineContainerP50Bytes: number | null;
  pageActiveContainerPeakBytes: number | null;
  peakDeltaBytes: number;
  peakDeltaMiB: number;
  peakDeltaWithMarginMiB: number;
  calibratedReserveMiB: number;
  ceilingMiB: number;
  withinCeiling: boolean;
  /** 准入容器门：共载辅助基线 P95 + 预留 ≤ 0.75M（C+Pc+R 门）。 */
  containerGateOk: boolean | null;
  containerGateHeadroomBytes: number | null;
  notes: string[];
};

/**
 * 评审后口径（2026-12-25）：
 * - 任务增量与共载辅助基线分离：共载窗口按 sample.reservedBytes > 0（对账页在途）
 *   与 = 0（常驻/周期辅助基线）拆分，基线取 P50（不受空闲页缓存漂移/预热最低点影响）；
 * - 任务增量取树 RSS 与容器 memory.current 的「页活跃峰值 − 辅助基线 P50」较大者，
 *   ×1.2 向上取整到 MiB，与静态最坏估算取大，超档位候选上限即停该档；
 * - 准入容器门独立核对：辅助基线 P95 + 预留 ≤ floor(0.75 × 容器限额)。
 */
export function deriveCalibratedReserveMiB(input: {
  tier: CalibrationTier;
  idle: CalibrationWindowSummary;
  coLoad: CalibrationWindowSummary;
  reserveBytes?: number;
}): CalibrationDerivation {
  const staticWorst = TIER_STATIC_WORST[input.tier];
  const notes: string[] = [];
  const reserveBytes =
    input.reserveBytes ?? staticWorst.ceilingMiB * CALIBRATION_MIB;
  const pageOn = input.coLoad.samples.filter((sample) => sample.reservedBytes > 0);
  const pageOff = input.coLoad.samples.filter((sample) => sample.reservedBytes === 0);
  if (pageOn.length === 0) notes.push("page_active_samples_missing");
  if (pageOff.length === 0) notes.push("helper_baseline_samples_missing");

  const treeOff = pageOff.map((sample) => sample.treeRssBytes).sort((a, b) => a - b);
  const treeOn = pageOn.map((sample) => sample.treeRssBytes).sort((a, b) => a - b);
  const contOff = pageOff
    .map((sample) => sample.containerCurrentBytes)
    .filter((value): value is number => value !== null)
    .sort((a, b) => a - b);
  const contOn = pageOn
    .map((sample) => sample.containerCurrentBytes)
    .filter((value): value is number => value !== null)
    .sort((a, b) => a - b);

  const baselineTreeP50 = treeOff.length > 0 ? percentile(treeOff, 0.5) : null;
  const pageActiveTreePeak = treeOn.length > 0 ? treeOn[treeOn.length - 1]! : null;
  const baselineContainerP50 = contOff.length > 0 ? percentile(contOff, 0.5) : null;
  const pageActiveContainerPeak = contOn.length > 0 ? contOn[contOn.length - 1]! : null;

  const taskTreeDeltaBytes =
    baselineTreeP50 !== null && pageActiveTreePeak !== null
      ? Math.max(0, pageActiveTreePeak - baselineTreeP50)
      : 0;
  const taskContainerDeltaBytes =
    baselineContainerP50 !== null && pageActiveContainerPeak !== null
      ? Math.max(0, pageActiveContainerPeak - baselineContainerP50)
      : null;
  const peakDeltaBytes = Math.max(taskTreeDeltaBytes, taskContainerDeltaBytes ?? 0);
  const peakDeltaWithMarginBytes = Math.ceil((peakDeltaBytes * 6) / 5);
  const peakDeltaWithMarginMiB = Math.ceil(peakDeltaWithMarginBytes / CALIBRATION_MIB);
  const calibratedReserveMiB = Math.max(staticWorst.staticWorstMiB, peakDeltaWithMarginMiB);
  if (!Number.isFinite(calibratedReserveMiB) || calibratedReserveMiB <= 0) {
    notes.push("derivation_invalid");
  }
  let withinCeiling = calibratedReserveMiB > 0 && calibratedReserveMiB <= staticWorst.ceilingMiB;
  if (pageOn.length === 0 || pageOff.length === 0) withinCeiling = false;
  if (!withinCeiling) notes.push("exceeds_plan_ceiling_stop_tier");

  const limitBytes =
    input.coLoad.containerLimitBytes ?? input.idle.containerLimitBytes ?? null;
  let containerGateOk: boolean | null = null;
  let containerGateHeadroomBytes: number | null = null;
  // 容器门使用辅助基线（pageOff）的 P95，不含对账页活跃样本（pageOn）的混合 P95。
  const baselineContainerP95 =
    contOff.length > 0 ? percentile(contOff, 0.95) : null;
  if (limitBytes === null) {
    notes.push("container_limit_missing");
  } else if (baselineContainerP95 === null) {
    notes.push("container_current_missing");
  } else {
    const gateLimit = Math.floor(limitBytes * 0.75);
    containerGateHeadroomBytes = gateLimit - (baselineContainerP95 + reserveBytes);
    containerGateOk = containerGateHeadroomBytes >= 0;
    if (!containerGateOk) notes.push("container_gate_exceeded");
  }

  return {
    tier: input.tier,
    staticWorstMiB: staticWorst.staticWorstMiB,
    pageActiveSamples: pageOn.length,
    pageOffSamples: pageOff.length,
    taskTreeDeltaBytes,
    taskContainerDeltaBytes,
    baselineTreeP50Bytes: baselineTreeP50,
    pageActiveTreePeakBytes: pageActiveTreePeak,
    baselineContainerP50Bytes: baselineContainerP50,
    pageActiveContainerPeakBytes: pageActiveContainerPeak,
    peakDeltaBytes,
    peakDeltaMiB: Math.round((peakDeltaBytes / CALIBRATION_MIB) * 100) / 100,
    peakDeltaWithMarginMiB,
    calibratedReserveMiB,
    ceilingMiB: staticWorst.ceilingMiB,
    withinCeiling,
    containerGateOk,
    containerGateHeadroomBytes,
    notes
  };
}

export type ReconciliationBudgetCalibrationReport = {
  schemaVersion: "req0289-budget-calibration/v2";
  tier: CalibrationTier;
  generatedAt: string;
  idleWindowMs: number;
  coLoadWindowMs: number;
  idle: CalibrationWindowSummary;
  coLoad: CalibrationWindowSummary;
  derivation: CalibrationDerivation;
};

export async function runReconciliationBudgetCalibration(options: {
  tier: CalibrationTier;
  idleMs: number;
  coLoadMs: number;
  intervalMs?: number;
  sampler: () => Promise<CalibrationSample> | CalibrationSample;
  startCoLoad?: () => Promise<void> | void;
  stopCoLoad?: () => Promise<void> | void;
  onSample?: (phase: "idle" | "coLoad", sample: CalibrationSample) => void;
}): Promise<ReconciliationBudgetCalibrationReport> {
  const idle = await collectCalibrationWindow({
    durationMs: options.idleMs,
    intervalMs: options.intervalMs,
    sampler: options.sampler,
    onSample: (sample) => options.onSample?.("idle", sample)
  });
  await options.startCoLoad?.();
  let coLoad: CalibrationWindowSummary;
  try {
    coLoad = await collectCalibrationWindow({
      durationMs: options.coLoadMs,
      intervalMs: options.intervalMs,
      sampler: options.sampler,
      onSample: (sample) => options.onSample?.("coLoad", sample)
    });
  } finally {
    await options.stopCoLoad?.();
  }
  return {
    schemaVersion: "req0289-budget-calibration/v2",
    tier: options.tier,
    generatedAt: new Date().toISOString(),
    idleWindowMs: options.idleMs,
    coLoadWindowMs: options.coLoadMs,
    idle,
    coLoad,
    derivation: deriveCalibratedReserveMiB({ tier: options.tier, idle, coLoad })
  };
}
