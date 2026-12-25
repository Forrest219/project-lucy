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
  treeRssPeakBytes: number;
  treeRssP95Bytes: number;
  containerCurrentMinBytes: number | null;
  containerCurrentPeakBytes: number | null;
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
    treeRssPeakBytes: tree[tree.length - 1]!,
    treeRssP95Bytes: percentile(tree, 0.95),
    containerCurrentMinBytes: container.length > 0 ? container[0]! : null,
    containerCurrentPeakBytes: container.length > 0 ? container[container.length - 1]! : null,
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
  peakDeltaBytes: number;
  peakDeltaMiB: number;
  peakDeltaWithMarginMiB: number;
  calibratedReserveMiB: number;
  ceilingMiB: number;
  withinCeiling: boolean;
  notes: string[];
};

/**
 * 分项推导：同时覆盖静态最坏估算与实测增量峰值的 1.2 倍，向上取整到 MiB。
 * 超出档位候选上限 → withinCeiling=false（停该档，不压低预留凑通过）。
 */
export function deriveCalibratedReserveMiB(input: {
  tier: CalibrationTier;
  idle: CalibrationWindowSummary;
  coLoad: CalibrationWindowSummary;
}): CalibrationDerivation {
  const staticWorst = TIER_STATIC_WORST[input.tier];
  const notes: string[] = [];
  const treeDelta = Math.max(0, input.coLoad.treeRssPeakBytes - input.idle.treeRssMinBytes);
  let containerDelta = 0;
  if (
    input.coLoad.containerCurrentPeakBytes !== null &&
    input.idle.containerCurrentMinBytes !== null
  ) {
    containerDelta = Math.max(
      0,
      input.coLoad.containerCurrentPeakBytes - input.idle.containerCurrentMinBytes
    );
  } else {
    notes.push("container_current_missing_tree_delta_only");
  }
  const peakDeltaBytes = Math.max(treeDelta, containerDelta);
  // 向上取整到 MiB（避免浮点误差：乘 1.2 用 6/5 精确计算）
  const peakDeltaWithMarginBytes = Math.ceil((peakDeltaBytes * 6) / 5);
  const peakDeltaWithMarginMiB = Math.ceil(peakDeltaWithMarginBytes / CALIBRATION_MIB);
  const calibratedReserveMiB = Math.max(staticWorst.staticWorstMiB, peakDeltaWithMarginMiB);
  if (!Number.isFinite(calibratedReserveMiB) || calibratedReserveMiB <= 0) {
    notes.push("derivation_invalid");
  }
  const withinCeiling =
    calibratedReserveMiB > 0 && calibratedReserveMiB <= staticWorst.ceilingMiB;
  if (!withinCeiling) notes.push("exceeds_plan_ceiling_stop_tier");
  return {
    tier: input.tier,
    staticWorstMiB: staticWorst.staticWorstMiB,
    peakDeltaBytes,
    peakDeltaMiB: Math.round((peakDeltaBytes / CALIBRATION_MIB) * 100) / 100,
    peakDeltaWithMarginMiB,
    calibratedReserveMiB,
    ceilingMiB: staticWorst.ceilingMiB,
    withinCeiling,
    notes
  };
}

export type ReconciliationBudgetCalibrationReport = {
  schemaVersion: "req0289-budget-calibration/v1";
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
    schemaVersion: "req0289-budget-calibration/v1",
    tier: options.tier,
    generatedAt: new Date().toISOString(),
    idleWindowMs: options.idleMs,
    coLoadWindowMs: options.coLoadMs,
    idle,
    coLoad,
    derivation: deriveCalibratedReserveMiB({ tier: options.tier, idle, coLoad })
  };
}
