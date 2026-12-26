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

function summary(
  rss: number[],
  container: number[] | null,
  reserved: number[] | null = null
): CalibrationWindowSummary {
  const samples = rss.map((value, index) =>
    sample(value, container ? container[index]! : null, reserved ? reserved[index]! : 0, index)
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

  it("评审口径：按 reservedBytes 拆分页活跃/辅助基线，取 P50 基线与峰值增量", () => {
    const idle = summary([100, 100], [100, 100]);
    // 共载：off=[100,110]（基线 P50=100），on=[110,211]（峰值 211）→ 增量 111 MiB
    const coLoad = summary(
      [100, 110, 110, 211],
      [100, 110, 110, 211],
      [0, 0, 384, 384]
    );
    const result = deriveCalibratedReserveMiB({ tier: "S", idle, coLoad });
    expect(result.pageActiveSamples).toBe(2);
    expect(result.pageOffSamples).toBe(2);
    expect(result.baselineTreeP50Bytes).toBe(100 * CALIBRATION_MIB);
    expect(result.taskTreeDeltaBytes).toBe(111 * CALIBRATION_MIB);
    expect(result.taskContainerDeltaBytes).toBe(111 * CALIBRATION_MIB);
    expect(result.peakDeltaMiB).toBe(111);
    // 111 * 1.2 = 133.2 → 134 MiB；S 静态最坏 192 占优，容器门余量充足
    expect(result.peakDeltaWithMarginMiB).toBe(134);
    expect(result.calibratedReserveMiB).toBe(192);
    expect(result.withinCeiling).toBe(true);
    expect(result.containerGateOk).toBe(true);
  });

  it("页活跃/辅助基线样本缺失或容器门越线时判失败", () => {
    const idle = summary([100, 100], [100, 100]);
    const noPageOn = summary([100, 110], [100, 110], [0, 0]);
    const missingOn = deriveCalibratedReserveMiB({ tier: "L", idle, coLoad: noPageOn });
    expect(missingOn.withinCeiling).toBe(false);
    expect(missingOn.notes).toEqual(expect.arrayContaining(["page_active_samples_missing"]));

    const noBaseline = summary([110, 211], [110, 211], [384, 384]);
    const missingOff = deriveCalibratedReserveMiB({ tier: "L", idle, coLoad: noBaseline });
    expect(missingOff.withinCeiling).toBe(false);
    expect(missingOff.notes).toEqual(expect.arrayContaining(["helper_baseline_samples_missing"]));

    // 增量 180 MiB → 216 > S 上限 192
    const overS = deriveCalibratedReserveMiB({
      tier: "S",
      idle,
      coLoad: summary([100, 100, 100, 280], [100, 100, 100, 280], [0, 0, 384, 384])
    });
    expect(overS.peakDeltaWithMarginMiB).toBe(216);
    expect(overS.calibratedReserveMiB).toBe(216);
    expect(overS.withinCeiling).toBe(false);
    expect(overS.notes).toContain("exceeds_plan_ceiling_stop_tier");

    // 容器门：基线 P95 + R 超过 0.75M（4GiB 门限 3072MiB；3100+384>3072）
    const gateFail = deriveCalibratedReserveMiB({
      tier: "L",
      idle,
      coLoad: summary([100, 100, 120, 140], [3100, 3100, 3100, 3100], [0, 0, 384, 384])
    });
    expect(gateFail.containerGateOk).toBe(false);
    expect(gateFail.notes).toContain("container_gate_exceeded");
  });

  it("容器门使用辅助基线（pageOff）P95，不含对账页活跃（pageOn）的混合 P95", () => {
    const idle = summary([100, 100], [100, 100]);
    // pageOff 容器基线恒为 100 MiB（P95=100）；pageOn 高企使混合 P95 超过门限。
    const coLoad = summary(
      [
        ...Array.from({ length: 20 }, () => 100), // pageOff
        ...Array.from({ length: 20 }, () => 3000) // pageOn
      ],
      [
        ...Array.from({ length: 20 }, () => 100),
        ...Array.from({ length: 20 }, () => 3000)
      ],
      [
        ...Array.from({ length: 20 }, () => 0),
        ...Array.from({ length: 20 }, () => 384)
      ]
    );
    expect(coLoad.containerCurrentP95Bytes).toBe(3000 * CALIBRATION_MIB);
    const result = deriveCalibratedReserveMiB({ tier: "L", idle, coLoad });
    // 仅用 pageOff 基线 P95=100 + 384 = 484 ≤ 3072 门限；混合 P95 会误判越线。
    expect(result.containerGateOk).toBe(true);
    expect(result.containerGateHeadroomBytes).toBe((3072 - 484) * CALIBRATION_MIB);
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
    expect(report.schemaVersion).toBe("req0289-budget-calibration/v2");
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
