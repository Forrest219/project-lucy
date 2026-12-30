import { describe, expect, it } from "vitest";
import {
  collectOrderByDeclarations,
  decideOrderByBindings,
  hasUnprovenAggregateOrder,
  orderByExposureArgs,
  orderedSourceIdentity,
  replanFromResolvedPlan,
  revalidateBoundOrderBy,
  summarizeOrderByAudit
} from "../proxy/order-by-alias.js";
import { normalizeSchemaPrefixedFieldRefs } from "../proxy/schema-prefixed-field-reference.js";
import { inferSingleSourceQueryArgs } from "../proxy/mcp-proxy.js";
import type { EffectivePermissions } from "../proxy/acl.js";
import { classifyErrorCategory } from "../proxy/audit-classification.js";
import { mapReasonCode } from "../proxy/audit-trace-span.js";
import { buildInquiryFeedback } from "../proxy/inquiry-feedback.js";

function singleSourcePerms(sourceName = "orders"): EffectivePermissions {
  return {
    sources: [{ connectionId: "conn_1", schema: "sales", sourceName, physicalTable: `sales.${sourceName}` }]
  } as unknown as EffectivePermissions;
}

describe("REQ-0284 order_by alias decision table (E1-E12)", () => {
  it("E1: binds unique non-granularity dimension alias to canonical field", () => {
    const args = {
      dimensions: [{ field: "orders.flow_type", name: "流程类型" }],
      order_by: [{ field: "流程类型", direction: "desc" }]
    };
    const decls = collectOrderByDeclarations(args);
    const res = decideOrderByBindings(args, decls);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.changedCount).toBe(1);
    expect(res.boundUserArgs.order_by).toEqual([{ field: "orders.flow_type", direction: "desc" }]);
    expect(res.bindingPlan.entries[0]?.boundFromAlias).toBe(true);
    expect(revalidateBoundOrderBy(res.boundUserArgs)).toBeUndefined();
  });

  it("Row 1: rejects when both dimension and measure declare the same alias", () => {
    const args = {
      dimensions: [{ field: "orders.region", name: "指标名" }],
      measures: [{ expr: "count(*)", name: "指标名" }],
      order_by: [{ field: "指标名" }]
    };
    const res = decideOrderByBindings(args, collectOrderByDeclarations(args));
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toBe("ambiguous_order_by_alias");
    expect(res.decisionRow).toBe(1);
  });

  it("E2 / Row 2: rejects dotted declaration name collision without mis-rejecting normal canonical fields (E11)", () => {
    const argsE2 = {
      dimensions: [{ field: "orders.region", name: "orders.amount" }],
      order_by: [{ field: "orders.amount" }]
    };
    const resE2 = decideOrderByBindings(argsE2, collectOrderByDeclarations(argsE2));
    expect(resE2.ok).toBe(false);
    if (!resE2.ok) {
      expect(resE2.reason).toBe("ambiguous_order_by_alias");
      expect(resE2.decisionRow).toBe(2);
    }

    // E11: normal canonical field when no dotted alias is declared succeeds via Row 8.
    const argsE11 = {
      dimensions: [{ field: "orders.region", name: "区域" }],
      order_by: [{ field: "orders.region" }]
    };
    const resE11 = decideOrderByBindings(argsE11, collectOrderByDeclarations(argsE11));
    expect(resE11.ok).toBe(true);
    if (resE11.ok) {
      expect(resE11.bindingPlan.entries[0]?.decisionRow).toBe(8);
    }
  });

  it("Row 4: rejects dimension alias with granularity", () => {
    const args = {
      dimensions: [{ field: "orders.created_at", granularity: "month", name: "月份" }],
      order_by: [{ field: "月份", direction: "asc" }]
    };
    const res = decideOrderByBindings(args, collectOrderByDeclarations(args));
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe("unsupported_order_by_alias_granularity");
      expect(res.decisionRow).toBe(4);
    }
  });

  it("E3 / Row 5: rejects duplicate dimension alias pointing to different target or granularity", () => {
    const args = {
      dimensions: [
        { field: "orders.region", name: "区域" },
        { field: "orders.region", granularity: "month", name: "区域" }
      ],
      order_by: [{ field: "区域" }]
    };
    const res = decideOrderByBindings(args, collectOrderByDeclarations(args));
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe("ambiguous_order_by_alias");
      expect(res.decisionRow).toBe(5);
    }
  });

  it("E4 / E7: duplicate identical dimension declarations bind cleanly regardless of order", () => {
    const args = {
      dimensions: [
        { field: "orders.region", name: "地区" },
        { field: "orders.region", name: "地区" }
      ],
      order_by: [{ field: "地区" }]
    };
    const res = decideOrderByBindings(args, collectOrderByDeclarations(args));
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.boundUserArgs.order_by).toEqual([{ field: "orders.region" }]);
    }
  });

  it("E5 / E6a / E10: measure alias pass-through (Row 6), string semantic measure (Row 8), conflicting expr (Row 7)", () => {
    const argsE5 = {
      measures: [{ expr: "count(distinct orders.doc_key)", name: "单据数" }],
      order_by: [{ field: "单据数", direction: "desc" }]
    };
    const resE5 = decideOrderByBindings(argsE5, collectOrderByDeclarations(argsE5));
    expect(resE5.ok).toBe(true);
    if (resE5.ok) {
      expect(resE5.changedCount).toBe(0);
      expect(resE5.bindingPlan.entries[0]?.kind).toBe("measure_result_alias");
    }

    const argsE6a = {
      measures: ["orders.doc_count"],
      order_by: [{ field: "orders.doc_count" }]
    };
    const resE6a = decideOrderByBindings(argsE6a, collectOrderByDeclarations(argsE6a));
    expect(resE6a.ok).toBe(true);
    if (resE6a.ok) {
      expect(resE6a.bindingPlan.entries[0]?.decisionRow).toBe(8);
    }

    const argsE10 = {
      measures: [
        { expr: "count(*)", name: "单据数" },
        { expr: "sum(orders.amount)", name: "单据数" }
      ],
      order_by: [{ field: "单据数" }]
    };
    const resE10 = decideOrderByBindings(argsE10, collectOrderByDeclarations(argsE10));
    expect(resE10.ok).toBe(false);
    if (!resE10.ok) {
      expect(resE10.reason).toBe("ambiguous_order_by_alias");
      expect(resE10.decisionRow).toBe(7);
    }
  });

  it("E8: Stage 5.5 rejects unsafe bound target field", () => {
    const args = {
      dimensions: [{ field: "orders.bad field", name: "坏目标" }],
      order_by: [{ field: "坏目标" }]
    };
    const res = decideOrderByBindings(args, collectOrderByDeclarations(args));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(revalidateBoundOrderBy(res.boundUserArgs, "lucy_query")).toBe("invalid_arguments:lucy_query:order_by_field_unsafe");
  });

  it("E9: fixed-point replanFromResolvedPlan preserves boundFromAlias without hitting dotted declaration row", () => {
    const args = {
      dimensions: [
        { field: "orders.region", name: "区域" },
        { field: "orders.amount", name: "orders.region" }
      ],
      order_by: [{ field: "区域" }]
    };
    const decls = collectOrderByDeclarations(args);
    const first = decideOrderByBindings(args, decls);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.boundUserArgs.order_by).toEqual([{ field: "orders.region" }]);

    // Internal fixed-point replanning preserves `orders.region` (boundFromAlias: true).
    const replanned = replanFromResolvedPlan(first.boundUserArgs, first.bindingPlan);
    expect(replanned.ok).toBe(true);
    if (replanned.ok) {
      expect(replanned.boundUserArgs.order_by).toEqual([{ field: "orders.region" }]);
    }

    // Direct request using dotted name `orders.region` still hits Row 2 rejection.
    const direct = decideOrderByBindings({ ...args, order_by: [{ field: "orders.region" }] }, decls);
    expect(direct.ok).toBe(false);
    if (!direct.ok) {
      expect(direct.reason).toBe("ambiguous_order_by_alias");
      expect(direct.decisionRow).toBe(2);
    }
  });

  it("E12 + Stage 4 synergy: single-source inference qualifies bare dimension field while keeping order_by alias intact for Stage 5", () => {
    const canonicalArgs = {
      dimensions: [
        { field: "region", name: "地区" },
        { field: "orders.region", name: "地区" }
      ],
      order_by: [{ field: "地区", direction: "asc" }]
    };
    const decls = collectOrderByDeclarations(canonicalArgs);
    const inferred = inferSingleSourceQueryArgs(singleSourcePerms("orders"), canonicalArgs);
    // Stage 4 must NOT turn order_by[0].field into "orders.地区"
    expect((inferred.args.order_by as Array<{ field: string }>)[0]?.field).toBe("地区");
    // Stage 5 sees both dimension declarations normalized to "orders.region" -> Row 3 succeeds!
    const bound = decideOrderByBindings(inferred.args, decls);
    expect(bound.ok).toBe(true);
    if (bound.ok) {
      expect(bound.boundUserArgs.order_by).toEqual([{ field: "orders.region", direction: "asc" }]);
    }
  });

  it("summarizeOrderByAudit records unavailable:<stage> when args are missing", () => {
    expect(summarizeOrderByAudit(null, null, "stage2")).toEqual({
      originalOrderBy: "unavailable:stage2",
      canonicalOrderBy: "unavailable:stage2"
    });
  });
});

describe("REQ-0284 §2.5.3 six-way audit & feedback registration", () => {
  it("maps new validation and upstream codes consistently across audit-classification, audit-trace-span, and inquiry-feedback", () => {
    for (const reason of [
      "ambiguous_order_by_alias",
      "unsupported_order_by_alias_granularity",
      "invalid_order_by_field"
    ]) {
      const classified = classifyErrorCategory({ outcome: "denied", decisionReason: reason });
      expect(classified.category).toBe("validation_failed");
      expect(classified.failureDimension).toBe("用法与语义");

      const span = mapReasonCode({ decisionReason: reason, outcome: "denied" });
      expect(span.code).toBe("validation_failed");

      const feedback = buildInquiryFeedback({ origin: "local", reason });
      expect(feedback.category).toBe("input");
    }

    const upstreamSpan = mapReasonCode({ decisionReason: "upstream_query_error", outcome: "error" });
    expect(upstreamSpan.code).toBe("upstream_error");
    expect(upstreamSpan.errorCategory).toBe("upstream_failed");

    const upstreamFeedback = buildInquiryFeedback({ origin: "upstream", reason: "upstream_query_error" });
    expect(upstreamFeedback.category).toBe("unknown");
  });
});

describe("REQ-0284 aggregate sort keys at the authorized grain", () => {
  const base = {
    dimensions: [{ field: "orders.project" }, { field: "orders.code" }],
    measures: ["orders.revenue", { expr: "MIN(orders.position)", name: "rank" }],
    order_by: [{ field: "rank", direction: "desc" }, { field: "orders.code", direction: "asc" }],
    limit: 3
  };

  it("allows selected semantic measures, expression aliases and grouped fields without changing the keys", () => {
    const original = structuredClone(base);
    expect(hasUnprovenAggregateOrder(base)).toBe(false);
    expect(orderByExposureArgs(base)).toMatchObject({
      order_by: [{ field: "orders.position" }, { field: "orders.code" }]
    });
    expect(base).toEqual(original);
    for (const field of ["orders.project", "orders.revenue", " rank "]) {
      expect(hasUnprovenAggregateOrder({ ...base, order_by: [{ field }] })).toBe(false);
    }
    expect(hasUnprovenAggregateOrder({ ...base, measures: ["min(orders.position) AS rank"] })).toBe(false);
  });

  it("recognizes equivalent two- and three-part fields only after authority-backed schema binding", async () => {
    const source = { connectionId: "demo", schema: "sales", sourceName: "orders", physicalTable: "sales.orders" };
    const sourceMap = {
      forward: new Map([["demo\0orders", source]]), reverse: new Map(), version: "test", loadedAt: 0
    };
    for (const [group, order] of [["sales.orders.project", "orders.project"], ["orders.project", "sales.orders.project"]]) {
      const normalized = await normalizeSchemaPrefixedFieldRefs({
        ...base, dimensions: [{ field: group }], order_by: [{ field: order }]
      }, "demo", { sourceMap });
      expect(normalized.normalizedCount).toBe(1);
      expect(hasUnprovenAggregateOrder(normalized.args)).toBe(false);
    }
  });

  it("rejects raw ungrouped columns, including aggregate dependencies and scalar aggregates, never detail", () => {
    for (const field of ["orders.position", "other.project", "Rank", "project"]) {
      const order_by = [{ field: "orders.code" }, { field }];
      expect(hasUnprovenAggregateOrder({ ...base, order_by })).toBe(true);
      expect(hasUnprovenAggregateOrder({ ...base, dimensions: [], order_by: [{ field }] })).toBe(true);
      expect(hasUnprovenAggregateOrder({ ...base, measures: [], order_by })).toBe(false);
    }
    expect(hasUnprovenAggregateOrder({ ...base, order_by: [] })).toBe(false);
  });

  it("does not exempt dotted, ambiguous or unprovable expressions from exposure checks", () => {
    const rank = base.measures[1];
    for (const measures of [
      [rank, rank],
      [{ name: "rank", expr: "min(orders.position + orders.secret)" }],
      [{ name: "rank", expr: "min(position)" }],
      [{ name: "orders.rank", expr: "min(orders.position)" }]
    ]) {
      const args = { ...base, measures };
      expect(orderByExposureArgs(args)).toEqual(args);
    }
  });

  it("revalidation compares canonical source identities independent of order and multiplicity", () => {
    const a = { sourceKey: "demo|sales|orders|sales.orders" };
    const b = { sourceKey: "demo|sales|people|sales.people" };
    expect(orderedSourceIdentity([a, b])).toBe(orderedSourceIdentity([b, a, a]));
    expect(orderedSourceIdentity([a])).not.toBe(orderedSourceIdentity([{ sourceKey: "demo|sales|orders|sales.replacement" }]));
  });
});
