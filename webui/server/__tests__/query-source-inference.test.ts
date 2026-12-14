import { describe, expect, it } from "vitest";
import { inferSingleSourceQueryArgs } from "../proxy/mcp-proxy.js";

const permissions = (sources: Array<{ sourceName: string; connectionId?: string }>) =>
  ({ sources: sources.map((source) => ({ connectionId: "demo-mysql", ...source })) }) as never;

describe("REQ-030-113 single-source query normalization", () => {
  it("infers sourceName and qualifies bare measures/dimensions/filters", () => {
    const result = inferSingleSourceQueryArgs(
      permissions([{ sourceName: "uat_ctx_orders_x" }]),
      {
        connectionId: "demo-mysql",
        measures: ["effective_order_count"],
        dimensions: [{ field: "status" }],
        filters: [{ field: "region", op: "=", value: "北辰区" }],
        order_by: [{ field: "order_date" }]
      }
    );
    expect(result.inferredSourceName).toBe("uat_ctx_orders_x");
    expect(result.args.measures).toEqual(["uat_ctx_orders_x.effective_order_count"]);
    expect(result.args.dimensions).toEqual([{ field: "uat_ctx_orders_x.status" }]);
    expect(result.args.filters).toEqual([{ field: "uat_ctx_orders_x.region", op: "=", value: "北辰区" }]);
    expect(result.args.order_by).toEqual([{ field: "uat_ctx_orders_x.order_date" }]);
  });

  it("keeps ambiguous sources and existing sourceName untouched", () => {
    const ambiguous = inferSingleSourceQueryArgs(
      permissions([{ sourceName: "a" }, { sourceName: "b" }]),
      { connectionId: "demo-mysql", measures: ["order_count"] }
    );
    expect(ambiguous.inferredSourceName).toBeUndefined();
    expect(ambiguous.args.measures).toEqual(["order_count"]);

    const explicit = inferSingleSourceQueryArgs(
      permissions([{ sourceName: "only" }]),
      { connectionId: "demo-mysql", sourceName: "chosen", measures: ["m"] }
    );
    expect(explicit.inferredSourceName).toBeUndefined();
    expect(explicit.args.measures).toEqual(["chosen.m"]);
  });

  it("normalizes semantic-key measure objects and qualifies ad-hoc SQL exprs", () => {
    const semantic = inferSingleSourceQueryArgs(
      permissions([{ sourceName: "uat_ctx_orders_x" }]),
      {
        connectionId: "demo-mysql",
        measures: [{ name: "uat_ctx_orders_x.effective_order_count", expr: "uat_ctx_orders_x.effective_order_count" }]
      }
    );
    expect(semantic.args.measures).toEqual(["uat_ctx_orders_x.effective_order_count"]);

    const adhoc = inferSingleSourceQueryArgs(
      permissions([{ sourceName: "uat_ctx_orders_x" }]),
      { connectionId: "demo-mysql", measures: [{ expr: "count(distinct order_id)", name: "cnt" }] }
    );
    expect(adhoc.args.measures).toEqual([{ expr: "count(distinct uat_ctx_orders_x.order_id)", name: "cnt" }]);
  });
});
