import { describe, expect, it } from "vitest";
import {
  isValidMetricExpressionSql,
  MetricDomainFileSchema,
  MetricItemSchema,
  parseMetricId,
  suggestMetricName
} from "../../shared/metric-schema.js";

describe("metric-schema (REQ-0240)", () => {
  it("accepts minimal draft + unbound metric and derives id + deduplicated synonyms", () => {
    const parsed = MetricItemSchema.parse({
      name: "gmv",
      display_name: "成交总额",
      domain: "ecommerce",
      synonyms: ["GMV", " 成交额 ", "gmv", ""],
      description: "已支付订单的商品总金额，不含退款。",
      governance: { status: "draft", owner: "张敏" }
    });

    expect(parsed.id).toBe("ecommerce.gmv");
    expect(parsed.synonyms).toEqual(["GMV", "成交额"]);
    expect(parsed.binding).toEqual({ status: "unbound" });
    expect(parsed.governance.status).toBe("draft");
  });

  it("rejects mismatched id, invalid domain, or invalid name", () => {
    expect(
      MetricItemSchema.safeParse({
        id: "finance.gmv",
        name: "gmv",
        display_name: "成交总额",
        domain: "ecommerce",
        description: "desc",
        governance: { status: "draft", owner: "张敏" }
      }).success
    ).toBe(false);

    expect(
      MetricItemSchema.safeParse({
        name: "GMV-bad",
        display_name: "成交总额",
        domain: "ecommerce",
        description: "desc",
        governance: { status: "draft", owner: "张敏" }
      }).success
    ).toBe(false);

    expect(
      MetricItemSchema.safeParse({
        name: "gmv",
        display_name: "成交总额",
        domain: "../evil",
        description: "desc",
        governance: { status: "draft", owner: "张敏" }
      }).success
    ).toBe(false);
  });

  it("enforces partial and bound binding state machine", () => {
    // partial requires connection + source
    expect(
      MetricItemSchema.safeParse({
        name: "gmv",
        display_name: "成交总额",
        domain: "ecommerce",
        description: "desc",
        governance: { status: "draft", owner: "张敏" },
        binding: { status: "partial", connection: "prod_pg" }
      }).success
    ).toBe(false);

    expect(
      MetricItemSchema.safeParse({
        name: "gmv",
        display_name: "成交总额",
        domain: "ecommerce",
        description: "desc",
        governance: { status: "draft", owner: "张敏" },
        binding: { status: "partial", connection: "prod_pg", source: "public.orders" }
      }).success
    ).toBe(true);

    // bound requires measure_ref or expression.sql
    expect(
      MetricItemSchema.safeParse({
        name: "gmv",
        display_name: "成交总额",
        domain: "ecommerce",
        description: "desc",
        governance: { status: "certified", owner: "张敏" },
        binding: { status: "bound", connection: "prod_pg", source: "public.orders" }
      }).success
    ).toBe(false);

    expect(
      MetricItemSchema.safeParse({
        name: "gmv",
        display_name: "成交总额",
        domain: "ecommerce",
        description: "desc",
        governance: { status: "certified", owner: "张敏" },
        binding: {
          status: "bound",
          connection: "prod_pg",
          source: "public.orders",
          measure_ref: "total_gmv"
        }
      }).success
    ).toBe(true);

    expect(
      MetricItemSchema.safeParse({
        name: "net_gmv",
        display_name: "净成交额",
        domain: "ecommerce",
        description: "desc",
        governance: { status: "certified", owner: "张敏" },
        binding: {
          status: "bound",
          connection: "prod_pg",
          source: "public.orders",
          expression: { sql: "SUM(amount - refund_amount)" }
        }
      }).success
    ).toBe(true);
  });

  it("rejects multi-statement SQL expressions (Spec 01 O2 = A)", () => {
    expect(isValidMetricExpressionSql("SUM(amount)")).toBe(true);
    expect(isValidMetricExpressionSql("SUM(amount);")).toBe(true);
    expect(isValidMetricExpressionSql("SUM(amount); DROP TABLE orders")).toBe(false);
    expect(isValidMetricExpressionSql("   ")).toBe(false);

    expect(
      MetricItemSchema.safeParse({
        name: "net_gmv",
        display_name: "净成交额",
        domain: "ecommerce",
        description: "desc",
        governance: { status: "draft", owner: "张敏" },
        binding: {
          status: "bound",
          connection: "prod_pg",
          source: "public.orders",
          expression: { sql: "SUM(amount); SELECT 1" }
        }
      }).success
    ).toBe(false);
  });

  it("validates MetricDomainFileSchema and helper utilities", () => {
    const file = MetricDomainFileSchema.parse({
      schema_version: 1,
      domain: "ecommerce",
      display_name: "电商核心",
      metrics: []
    });
    expect(file.metrics).toEqual([]);
    expect(parseMetricId("ecommerce.gmv")).toEqual({ domain: "ecommerce", name: "gmv" });
    expect(parseMetricId("bad")).toBeNull();
    expect(suggestMetricName("Gross Merchandise Value (GMV)")).toBe("gross_merchandise_value_gmv");
    expect(suggestMetricName("成交总额", "metric_2")).toBe("metric_2");
  });
});
