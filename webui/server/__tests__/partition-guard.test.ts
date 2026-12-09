/**
 * REQ-0222 Task 3 — partition_guard 模式解析与 partitionScan 判定（SC-05／SC-06／SC-07 单测）。
 */
import { describe, expect, it } from "vitest";
import {
  buildPartitionScanDisclosure,
  judgePartitionFilters,
  parsePartitionGuardMode
} from "../proxy/partition-guard.js";
import type { HivePartitionKey } from "../hive/partition-profile.js";

const DT: HivePartitionKey[] = [{ name: "dt", position: 0, type: "string" }];
const MULTI: HivePartitionKey[] = [
  { name: "dt", position: 0, type: "string" },
  { name: "hh", position: 1, type: "string" }
];

describe("parsePartitionGuardMode", () => {
  it("缺省／非法 → off；仅 warn 生效", () => {
    expect(parsePartitionGuardMode(undefined)).toBe("off");
    expect(parsePartitionGuardMode(null)).toBe("off");
    expect(parsePartitionGuardMode("require")).toBe("off");
    expect(parsePartitionGuardMode("WARN")).toBe("warn");
    expect(parsePartitionGuardMode(" warn ")).toBe("warn");
  });
});

describe("judgePartitionFilters（SC-07 保守）", () => {
  it("无 filters → unfiltered", () => {
    expect(judgePartitionFilters(undefined, DT)).toBe("unfiltered");
    expect(judgePartitionFilters([], DT)).toBe("unfiltered");
  });

  it("结构化合取命中分区键 → filtered", () => {
    expect(
      judgePartitionFilters([{ field: "orders.dt", op: "=", value: "2024-01-01" }], DT)
    ).toBe("filtered");
    expect(
      judgePartitionFilters([{ field: "dt", op: "in", values: ["a", "b"] }], DT)
    ).toBe("filtered");
  });

  it("结构化合取但无分区键 → unfiltered", () => {
    expect(
      judgePartitionFilters([{ field: "orders.region", op: "=", value: "east" }], DT)
    ).toBe("unfiltered");
  });

  it("字符串 filter／空 IN／不支持 op／segments → unknown", () => {
    expect(judgePartitionFilters("dt = 'x'", DT)).toBe("unknown");
    expect(judgePartitionFilters([{ field: "dt", op: "in", values: [] }], DT)).toBe("unknown");
    expect(judgePartitionFilters([{ field: "dt", op: "contains", value: "x" }], DT)).toBe("unknown");
    expect(judgePartitionFilters([{ field: "dt", op: "=", value: "x" }], DT, { hasSegments: true })).toBe(
      "unknown"
    );
  });

  it("多级分区一期一律 unknown", () => {
    expect(
      judgePartitionFilters([{ field: "dt", op: "=", value: "x" }], MULTI)
    ).toBe("unknown");
  });
});

describe("buildPartitionScanDisclosure", () => {
  it("off 不加块", () => {
    expect(
      buildPartitionScanDisclosure({
        mode: "off",
        filters: undefined,
        sources: [{ profile: { status: "partitioned", keys: DT } }]
      })
    ).toBeNull();
  });

  it("unpartitioned 不参与；无参与来源 → null", () => {
    expect(
      buildPartitionScanDisclosure({
        mode: "warn",
        filters: undefined,
        sources: [{ profile: { status: "unpartitioned", keys: [] } }]
      })
    ).toBeNull();
  });

  it("warn + partitioned + 无谓词 → unfiltered 并回显可见键", () => {
    expect(
      buildPartitionScanDisclosure({
        mode: "warn",
        filters: undefined,
        sources: [{
          profile: { status: "partitioned", keys: DT },
          visibleKeyNames: ["dt"]
        }]
      })
    ).toEqual({ status: "unfiltered", keys: ["dt"] });
  });

  it("profile unknown → status unknown", () => {
    expect(
      buildPartitionScanDisclosure({
        mode: "warn",
        filters: [{ field: "dt", op: "=", value: "x" }],
        sources: [{ profile: { status: "unknown", keys: [] }, visibleKeyNames: [] }]
      })
    ).toEqual({ status: "unknown" });
  });

  it("限权：visibleKeyNames=null 时只给 status", () => {
    expect(
      buildPartitionScanDisclosure({
        mode: "warn",
        filters: undefined,
        sources: [{
          profile: { status: "partitioned", keys: DT },
          visibleKeyNames: null
        }]
      })
    ).toEqual({ status: "unfiltered" });
  });

  it("计算异常降级为 {status:unknown}", () => {
    const bad = {
      get status(): never {
        throw new Error("boom");
      },
      keys: DT
    };
    expect(
      buildPartitionScanDisclosure({
        mode: "warn",
        filters: undefined,
        sources: [{ profile: bad as never }]
      })
    ).toEqual({ status: "unknown" });
  });
});
