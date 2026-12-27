import { describe, expect, it } from "vitest";
import { inferSingleSourceQueryArgs } from "../proxy/mcp-proxy.js";

const permissions = (sources: Array<{ sourceName: string; connectionId?: string; schema?: string }>) =>
  ({ sources: sources.map((source) => ({ connectionId: "demo-mysql", schema: "demo", ...source })) }) as never;

describe("REQ-030-113 single-source query normalization", () => {
  it("keeps single-source segments usable and never picks an owner from multiple sources", () => {
    const args = { segments: ["approved"], measures: ["invoices.total"], filters: [{ field: "invoices.id", op: ">", value: 0 }] };
    const one = inferSingleSourceQueryArgs(permissions([{ sourceName: "invoices" }]), args);
    expect(one.args.segments).toEqual(["invoices.approved"]);
    expect(one.args.filters).toEqual(args.filters);
    const two = permissions([{ sourceName: "invoices" }, { sourceName: "vendors" }]);
    expect(inferSingleSourceQueryArgs(two, args).args).toEqual(args);
    const explicit = { ...args, segments: ["invoices.approved"] };
    expect(inferSingleSourceQueryArgs(two, explicit).args).toEqual(explicit);
  });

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

  it("injects sourceName even when no field changes (zero-field rewrite)", () => {
    const result = inferSingleSourceQueryArgs(
      permissions([{ sourceName: "orders_a" }]),
      { connectionId: "demo-mysql", measures: ["orders_a.effective_order_count"] }
    );
    expect(result.inferredSourceName).toBe("orders_a");
    expect(result.normalizedCount).toBe(0);
    expect(result.args.sourceName).toBe("orders_a");
    expect(result.args.measures).toEqual(["orders_a.effective_order_count"]);
  });

  it("keeps cross-connection same-name sources as two candidates", () => {
    const result = inferSingleSourceQueryArgs(
      permissions([
        { sourceName: "orders", connectionId: "conn-1" },
        { sourceName: "orders", connectionId: "conn-2" }
      ]),
      { measures: ["order_count"] }
    );
    expect(result.inferredSourceName).toBeUndefined();
    expect(result.normalizedCount).toBe(0);
    expect(result.args.measures).toEqual(["order_count"]);
  });

  it("still infers within an explicitly scoped connection", () => {
    const result = inferSingleSourceQueryArgs(
      permissions([
        { sourceName: "orders", connectionId: "conn-1" },
        { sourceName: "orders", connectionId: "conn-2" }
      ]),
      { connectionId: "conn-1", measures: ["order_count"] }
    );
    expect(result.inferredSourceName).toBe("orders");
    expect(result.args.sourceName).toBe("orders");
    expect(result.args.measures).toEqual(["orders.order_count"]);
  });

  it("keeps same-name same-connection different-schema sources distinct", () => {
    const result = inferSingleSourceQueryArgs(
      permissions([
        { sourceName: "orders", schema: "s1" },
        { sourceName: "orders", schema: "s2" }
      ]),
      { connectionId: "demo-mysql", measures: ["order_count"] }
    );
    expect(result.inferredSourceName).toBeUndefined();
    expect(result.args.measures).toEqual(["order_count"]);
  });

  it("preserves inline expression aliases and ordering by them", () => {
    const result = inferSingleSourceQueryArgs(
      permissions([{ sourceName: "orders_a" }]),
      {
        connectionId: "demo-mysql",
        measures: [{ expr: "count(distinct order_id) as cnt" }],
        order_by: [{ field: "cnt" }]
      }
    );
    expect(result.args.measures).toEqual([{ expr: "count(distinct orders_a.order_id) as cnt" }]);
    expect(result.args.order_by).toEqual([{ field: "cnt" }]);
  });

  it("preserves measure-name aliases used for ordering", () => {
    const result = inferSingleSourceQueryArgs(
      permissions([{ sourceName: "orders_a" }]),
      {
        connectionId: "demo-mysql",
        measures: [{ expr: "count(distinct order_id)", name: "cnt" }],
        order_by: [{ field: "cnt", direction: "desc" }]
      }
    );
    expect(result.args.measures).toEqual([{ expr: "count(distinct orders_a.order_id)", name: "cnt" }]);
    expect(result.args.order_by).toEqual([{ field: "cnt", direction: "desc" }]);
  });

  it("is idempotent: re-normalizing normalized args changes nothing", () => {
    const first = inferSingleSourceQueryArgs(
      permissions([{ sourceName: "orders_a" }]),
      {
        connectionId: "demo-mysql",
        measures: ["effective_order_count"],
        dimensions: [{ field: "status" }],
        filters: [{ field: "region", op: "=", value: "北辰区" }],
        order_by: [{ field: "order_date" }]
      }
    );
    const second = inferSingleSourceQueryArgs(permissions([{ sourceName: "orders_a" }]), first.args);
    expect(second.args).toEqual(first.args);
    expect(second.normalizedCount).toBe(0);
  });

  it("leaves unknown function expressions to the original validation path", () => {
    const result = inferSingleSourceQueryArgs(
      permissions([{ sourceName: "orders_a" }]),
      { connectionId: "demo-mysql", measures: [{ expr: "my_func(order_id)" }] }
    );
    expect(result.args.measures).toEqual([{ expr: "my_func(order_id)" }]);
  });

  it('tokenizes ad-hoc string measures: qualify columns, keep alias, unknown fn untouched', () => {
    const alias = inferSingleSourceQueryArgs(
      permissions([{ sourceName: 'orders_a' }]),
      { connectionId: 'demo-mysql', measures: ['count(distinct order_id) as cnt'] }
    );
    expect(alias.args.measures).toEqual(['count(distinct orders_a.order_id) as cnt']);
    const unknownFn = inferSingleSourceQueryArgs(
      permissions([{ sourceName: 'orders_a' }]),
      { connectionId: 'demo-mysql', measures: ['my_func(order_id)'] }
    );
    expect(unknownFn.args.measures).toEqual(['my_func(order_id)']);
    const orderByAlias = inferSingleSourceQueryArgs(
      permissions([{ sourceName: 'orders_a' }]),
      { connectionId: 'demo-mysql', measures: ['count(distinct order_id) as cnt'], order_by: [{ field: 'cnt' }] }
    );
    expect(orderByAlias.args.order_by).toEqual([{ field: 'cnt' }]);
  });

  it("preserves already-qualified multi-segment and hyphenated connectionId measure keys", () => {
    const connQualified = inferSingleSourceQueryArgs(
      permissions([{ sourceName: "superstore_orders", connectionId: "mysql-aliyun" }]),
      { connectionId: "mysql-aliyun", measures: ["mysql-aliyun.superstore_orders.count"] }
    );
    expect(connQualified.args.measures).toEqual(["mysql-aliyun.superstore_orders.count"]);
    expect(connQualified.normalizedCount).toBe(0);

    const schemaQualified = inferSingleSourceQueryArgs(
      permissions([{ sourceName: "superstore_orders", connectionId: "mysql-aliyun", schema: "app" }]),
      { connectionId: "mysql-aliyun", measures: ["app.superstore_orders.count"] }
    );
    expect(schemaQualified.args.measures).toEqual(["app.superstore_orders.count"]);
    expect(schemaQualified.normalizedCount).toBe(0);
  });

  it("does not guess a bare segment when permissions expose several sources", () => {
    const result = inferSingleSourceQueryArgs(
      permissions([{ sourceName: "superstore_orders" }, { sourceName: "superstore_returns" }, { sourceName: "superstore_people" }]),
      {
        connectionId: "demo-mysql",
        measures: ["superstore_orders.total_sales", "superstore_orders.order_count"],
        segments: ["active_rows"]
      }
    );
    expect(result.inferredSourceName).toBeUndefined();
    expect(result.args.sourceName).toBeUndefined();
    expect(result.args.measures).toEqual(["superstore_orders.total_sales", "superstore_orders.order_count"]);
    expect(result.args.segments).toEqual(["active_rows"]);
  });

  it("does not guess a bare segment when a join names another source", () => {
    const result = inferSingleSourceQueryArgs(
      permissions([{ sourceName: "superstore_orders" }, { sourceName: "superstore_people" }]),
      {
        connectionId: "demo-mysql",
        measures: ["superstore_orders.total_sales"],
        dimensions: [{ field: "superstore_orders.region" }, { field: "superstore_people.regional_manager" }],
        segments: ["active_rows"]
      }
    );
    expect(result.args.sourceName).toBeUndefined();
    expect(result.args.dimensions).toEqual([
      { field: "superstore_orders.region" },
      { field: "superstore_people.regional_manager" }
    ]);
    expect(result.args.segments).toEqual(["active_rows"]);
  });

  it("does not guess a source for a bare measure when permissions expose several sources", () => {
    const result = inferSingleSourceQueryArgs(
      permissions([{ sourceName: "superstore_orders" }, { sourceName: "superstore_returns" }]),
      { connectionId: "demo-mysql", measures: ["total_sales"], segments: ["active_rows"] }
    );
    expect(result.inferredSourceName).toBeUndefined();
    expect(result.args.measures).toEqual(["total_sales"]);
    expect(result.args.segments).toEqual(["active_rows"]);
  });

  it("does not qualify a bare segment when measures already name two sources", () => {
    const result = inferSingleSourceQueryArgs(
      permissions([{ sourceName: "superstore_orders" }, { sourceName: "superstore_returns" }]),
      {
        connectionId: "demo-mysql",
        measures: ["superstore_orders.total_sales", "superstore_returns.returned"],
        segments: ["active_rows"]
      }
    );
    expect(result.args.segments).toEqual(["active_rows"]);
  });
});
