/** REQ-0289 Plan §2.1 分档校准采样与分项推导测试。 */
import { describe, expect, it } from "vitest";
import {
  CALIBRATION_MIB,
  TIER_STATIC_WORST,
  collectCalibrationWindow,
  deriveCalibratedReserveMiB,
  runReconciliationBudgetCalibration,
  summarizeCalibrationWindow,
  type CalibrationSample,
  type CalibrationWindowSummary
} from "../admin/reconciliation-budget-calibration.js";

function sample(rssMiB: number, containerMiB: number | null, reservedMiB = 0, tMs = 1): CalibrationSample {
  return {
    tMs,
    treeRssBytes: rssMiB * CALIBRATION_MIB,
    containerCurrentBytes: containerMiB === null ? null : containerMiB * CALIBRATION_MIB,
    containerLimitBytes: 4096 * CALIBRATION_MIB,
    reservedBytes: reservedMiB * CALIBRATION_MIB
  };
}

function summary(rss: number[], container: number[] | null): CalibrationWindowSummary {
  const samples = rss.map((value, index) =>
    sample(value, container ? container[index]! : null, 0, index)
  );
  return summarizeCalibrationWindow(samples, 1000, 100);
}

describe("分档预算校准", () => {
  it("静态最坏向量与 Plan §2.1 候选表一致", () => {
    expect(TIER_STATIC_WORST.L.staticWorstMiB).toBe(384);
    expect(TIER_STATIC_WORST.S.staticWorstMiB).toBe(192);
    expect(Object.values(TIER_STATIC_WORST.L.itemsMiB).reduce((a, b) => a + b, 0)).toBe(384);
    expect(Object.values(TIER_STATIC_WORST.S.itemsMiB).reduce((a, b) => a + b, 0)).toBe(192);
  });

  it("P95 排序索引与汇总峰值", () => {
    const result = summary([100, 200, 300, 400, 500], [90, 190, 290, 390, 490]);
    expect(result.treeRssMinBytes).toBe(100 * CALIBRATION_MIB);
    expect(result.treeRssPeakBytes).toBe(500 * CALIBRATION_MIB);
    expect(result.treeRssP95Bytes).toBe(500 * CALIBRATION_MIB);
    expect(result.containerCurrentMinBytes).toBe(90 * CALIBRATION_MIB);
    expect(result.containerCurrentPeakBytes).toBe(490 * CALIBRATION_MIB);
  });

  it("静态最坏占优时取档位上限向量；增量×1.2 向上取整到 MiB", () => {
    const idle = summary([100, 110], [100, 110]);
    const low = deriveCalibratedReserveMiB({
      tier: "L",
      idle,
      coLoad: summary([120, 150], [120, 150])
    });
    expect(low.calibratedReserveMiB).toBe(384);
    expect(low.withinCeiling).toBe(true);

    // tree 增量 111 MiB：111 * 1.2 = 133.2 → 134 MiB
    const idle2 = summary([100, 100], [100, 100]);
    const withDelta = deriveCalibratedReserveMiB({
      tier: "S",
      idle: idle2,
      coLoad: summary([100, 211], [100, 211])
    });
    expect(withDelta.peakDeltaMiB).toBe(111);
    expect(withDelta.peakDeltaWithMarginMiB).toBe(134);
    expect(withDelta.calibratedReserveMiB).toBe(192);
    expect(withDelta.withinCeiling).toBe(true);
  });

  it("增量 1.2 倍超过档位候选上限时判该档失败（不压低预留）", () => {
    const idle = summary([100, 100], null);
    const result = deriveCalibratedReserveMiB({
      tier: "S",
      idle,
      coLoad: summary([100, 280], null)
    });
    expect(result.peakDeltaWithMarginMiB).toBe(216); // 180 * 1.2
    expect(result.calibratedReserveMiB).toBe(216);
    expect(result.withinCeiling).toBe(false);
    expect(result.notes).toEqual(
      expect.arrayContaining(["container_current_missing_tree_delta_only", "exceeds_plan_ceiling_stop_tier"])
    );
  });

  it("采样窗口产出逐样本并可回调共载启停", async () => {
    let phase = "idle";
    const seen: string[] = [];
    let ticks = 0;
    const report = await runReconciliationBudgetCalibration({
      tier: "L",
      idleMs: 8,
      coLoadMs: 8,
      intervalMs: 4,
      sampler: async () => {
        ticks += 1;
        return sample(100 + ticks, 100 + ticks, 0, ticks);
      },
      startCoLoad: () => {
        phase = "coLoad";
        seen.push("start");
      },
      stopCoLoad: () => {
        seen.push("stop");
      },
      onSample: (currentPhase) => {
        expect(currentPhase).toBe(phase);
      }
    });
    expect(seen).toEqual(["start", "stop"]);
    expect(report.schemaVersion).toBe("req0289-budget-calibration/v1");
    expect(report.idle.sampleCount).toBeGreaterThanOrEqual(1);
    expect(report.coLoad.sampleCount).toBeGreaterThanOrEqual(1);
    expect(report.derivation.tier).toBe("L");
  });

  it("空窗口拒绝生成结论", async () => {
    expect(() => summarizeCalibrationWindow([], 1000, 100)).toThrow(/no samples/);
    let calls = 0;
    const windowResult = await collectCalibrationWindow({
      durationMs: 1,
      intervalMs: 10,
      sampler: () => {
        calls += 1;
        return sample(100, 100);
      }
    });
    expect(calls).toBeGreaterThanOrEqual(1);
    expect(windowResult.sampleCount).toBe(calls);
  });
});
