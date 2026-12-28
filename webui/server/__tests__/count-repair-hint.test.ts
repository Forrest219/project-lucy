/**
 * REQ-0232 B — the `count(*)` / `count(1)` repair must be executable.
 * Real-client evidence (ksxc on a Hive partition table, no declared measure):
 * the old hint `row_count(source)` names a measure that does not exist, and the
 * Agent burned 5–6 failed calls guessing `row_count(detail_dt)`, `count(source)`,
 * `count(detail_dt.*)`.
 */
import { describe, expect, it } from "vitest";
import { countWithoutSourceBeforeAcl } from "../proxy/query-guardrails";
import { qualifiedReferenceTip, ROW_COUNT_MEASURE_HINT } from "../proxy/question-experience";

function repairFor(args: unknown): string {
  const stop = countWithoutSourceBeforeAcl("lucy_query", args);
  expect(stop?.reason).toBe("count_without_source");
  return stop?.repair ?? "";
}

describe("REQ-0232 B: count_without_source repair is executable", () => {
  it("never recommends the non-existent literal row_count(source)", () => {
    expect(ROW_COUNT_MEASURE_HINT).not.toContain("row_count(source)");
    expect(repairFor({ measures: ["count(*)"] })).not.toContain("row_count(source)");
  });

  it("names the two forms that work: count(来源.列) and a declared 来源.row_count", () => {
    const repair = repairFor({ measures: ["count(*)"] });
    expect(repair).toContain("count(<来源>.<列>)");
    expect(repair).toContain("<来源>.row_count");
  });

  it("fills the example when the request qualifies exactly one source", () => {
    const repair = repairFor({
      measures: [{ expr: "count(*)", name: "n" }],
      filters: [{ field: "detail_dt.dt", op: "=", value: "2026-12-06" }]
    });
    expect(repair).toContain("count(detail_dt.");
    expect(repair).toContain("detail_dt.row_count");
    expect(repair).not.toContain("<来源>");
  });

  it("also infers the source from dimensions and order_by", () => {
    const repair = repairFor({
      measures: ["count(1)"],
      dimensions: [{ field: "orders.region" }],
      order_by: [{ field: "orders.region" }]
    });
    expect(repair).toContain("orders.row_count");
  });

  it.each(["count(*) ", "COUNT(1)"])("requires a source for %s even beside a qualified distinct count", expr => {
    const args = {
      dimensions: [{ field: "returns.returned" }],
      filters: [{ field: "returns.is_deleted", op: "eq", value: 0 }],
      measures: [
        { expr: "count(distinct returns.order_id)", name: "order_cnt" },
        { expr, name: "row_cnt" }
      ]
    };
    expect(repairFor(args)).toContain("count(returns.");
    args.measures[1].expr = "count(returns.id)";
    expect(countWithoutSourceBeforeAcl("lucy_query", args)).toBeNull();
  });

  it("stays generic when two different sources are qualified", () => {
    const repair = repairFor({
      measures: ["count(*)"],
      filters: [{ field: "a.x", op: "=", value: 1 }, { field: "b.y", op: "=", value: 1 }]
    });
    expect(repair).toContain("<来源>");
  });
});

describe("REQ-0232 B: unqualified field/measure denial says to write 来源.名称", () => {
  it("adds the tip only for the empty-source denial", () => {
    expect(qualifiedReferenceTip("explicit_table_required:orders", ["orders"])).toBe("");
    expect(qualifiedReferenceTip("permission_denied", ["orders"])).toBe("");
    expect(qualifiedReferenceTip("explicit_table_required:<empty>", ["orders"])).toContain("来源.名称");
  });

  it("makes the example concrete with the first usable source and stays generic with none", () => {
    expect(qualifiedReferenceTip("explicit_table_required:<empty>", ["detail_dt", "other"]))
      .toContain("detail_dt.<列>");
    expect(qualifiedReferenceTip("explicit_table_required:<empty>", []))
      .toContain("<来源>.<列>");
  });
});
