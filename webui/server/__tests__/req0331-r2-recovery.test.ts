/**
 * REQ-0331 R2-C — verified upstream recovery examples across visible sources.
 */
import { describe, expect, it } from "vitest";
import {
  classifyUpstreamQueryFailure,
  hasProvableRecoveryCompletion,
  isRecoveryExampleSafeForResponse,
  isSameVerifiedQuerySubmission,
  planVerifiedQueryRecoveryExamples,
  selectRecoverySourceCombination,
  sourceFactKey,
  verifyCandidateQueryArgs,
  type QuerySourceRef,
  type SourceFieldFacts
} from "../proxy/query-recovery.js";

const people: QuerySourceRef = {
  connectionId: "demo-mysql",
  schema: "dataforai",
  sourceName: "superstore_people"
};
const orders: QuerySourceRef = {
  connectionId: "demo-mysql",
  schema: "dataforai",
  sourceName: "superstore_orders"
};
const returns: QuerySourceRef = {
  connectionId: "demo-mysql",
  schema: "dataforai",
  sourceName: "superstore_returns"
};
const candidates = [people, orders, returns];

const peopleFacts: SourceFieldFacts = {
  columns: ["region", "regional_manager"],
  numericColumns: [],
  measures: [],
  segments: []
};
const ordersFacts: SourceFieldFacts = {
  columns: ["sales", "profit", "region", "order_id", "order_date", "is_deleted"],
  numericColumns: ["sales", "profit"],
  measures: ["total_sales", "order_count"],
  segments: ["active_rows", "high_discount"]
};
const returnsFacts: SourceFieldFacts = {
  columns: ["id", "order_id", "returned"],
  numericColumns: ["id"],
  measures: ["returned_orders"],
  segments: []
};

function factsMap() {
  return new Map<string, SourceFieldFacts>([
    [sourceFactKey(people), peopleFacts],
    [sourceFactKey(orders), ordersFacts],
    [sourceFactKey(returns), returnsFacts]
  ]);
}

function visibleExclusions(sources: QuerySourceRef[] = candidates) {
  return new Map<string, ReadonlySet<string> | "unavailable">(
    sources.map((source) => [sourceFactKey(source), new Set<string>()])
  );
}

function plan(args: Record<string, unknown>, overrides: {
  candidates?: QuerySourceRef[];
  factsBySource?: ReadonlyMap<string, SourceFieldFacts>;
  exclusionsBySource?: ReadonlyMap<string, ReadonlySet<string> | "unavailable">;
} = {}) {
  return planVerifiedQueryRecoveryExamples({
    originalArgs: args,
    candidates: overrides.candidates ?? candidates,
    factsBySource: overrides.factsBySource ?? factsMap(),
    exclusionsBySource: overrides.exclusionsBySource ?? visibleExclusions()
  });
}

function failurePayload(text: string, status = 200) {
  return {
    jsonrpc: "2.0",
    id: 1,
    result: { isError: true, content: [{ type: "text", text }], status }
  };
}

describe("REQ-0331 R2-C multi-source upstream recovery examples", () => {
  it("qualifies bare aggregates/segments while preserving multi-source dimensions, alias sort and limit", () => {
    const originalArgs = {
      connectionId: "demo-mysql",
      dimensions: [
        { field: "superstore_people.regional_manager", name: "regional_manager" },
        { field: "superstore_orders.region", name: "region" }
      ],
      measures: [
        { name: "total_sales", expr: "sum(sales)" },
        { name: "order_count", expr: "count(distinct order_id)" }
      ],
      segments: ["active_rows"],
      order_by: [{ field: "total_sales", direction: "desc" }],
      limit: 100
    };
    const result = plan(originalArgs);
    expect(result.examples).toHaveLength(1);
    expect(result.examples[0]).toMatchObject({
      source: "superstore_people+superstore_orders",
      sources: ["superstore_people", "superstore_orders"],
      args: {
        connectionId: "demo-mysql",
        dimensions: [
          { field: "superstore_people.regional_manager", name: "regional_manager" },
          { field: "superstore_orders.region", name: "region" }
        ],
        measures: [
          { expr: "SUM(superstore_orders.sales)", name: "total_sales" },
          { expr: "COUNT(DISTINCT superstore_orders.order_id)", name: "order_count" }
        ],
        segments: ["superstore_orders.active_rows"],
        order_by: [{ field: "total_sales", direction: "desc" }],
        limit: 100
      }
    });
    expect(result.examples[0]!.args).not.toHaveProperty("sourceName");
    expect(JSON.stringify(result.examples[0]!.args)).not.toContain("superstore_returns");
    expect(result.complex).toBe(false);
  });

  it("binds a single-table request and qualifies bare measures, segments, filters and paging", () => {
    const result = plan({
      connectionId: "demo-mysql",
      dimensions: [{ field: "superstore_orders.region", name: "region" }],
      measures: ["total_sales", "order_count"],
      segments: ["active_rows"],
      filters: [{ field: "region", op: "eq", value: "East" }],
      order_by: [{ field: "region", direction: "asc" }],
      limit: 50,
      include_empty: false
    });
    expect(result.examples).toHaveLength(1);
    expect(result.examples[0]!.sources).toEqual(["superstore_orders"]);
    expect(result.examples[0]!.args).toEqual({
      connectionId: "demo-mysql",
      sourceName: "superstore_orders",
      limit: 50,
      include_empty: false,
      measures: ["superstore_orders.total_sales", "superstore_orders.order_count"],
      dimensions: [{ field: "superstore_orders.region", name: "region" }],
      segments: ["superstore_orders.active_rows"],
      filters: [{ field: "superstore_orders.region", op: "eq", value: "East" }],
      order_by: [{ field: "region", direction: "asc" }]
    });
  });

  it("preserves dimension aliases, granularity, sorting directions, nested filters and paging aliases", () => {
    const result = plan({
      dimensions: [{ field: "order_date", name: "月份", granularity: "month" }],
      measures: [{ expr: "count(distinct order_id)", name: "订单数" }],
      filters: [{
        and: [
          { field: "region", op: "eq", value: "East" },
          { or: [{ field: "profit", op: "gte", value: 0 }] }
        ]
      }],
      order_by: [{ field: "订单数", direction: "desc" }],
      orderBy: [{ field: "订单数", direction: "desc" }],
      limit: 20
    }, { candidates: [orders] });
    expect(result.examples).toHaveLength(1);
    expect(result.examples[0]!.args).toMatchObject({
      connectionId: "demo-mysql",
      sourceName: "superstore_orders",
      dimensions: [{ field: "superstore_orders.order_date", granularity: "month", name: "月份" }],
      measures: [{ expr: "COUNT(DISTINCT superstore_orders.order_id)", name: "订单数" }],
      filters: [{
        and: [
          { field: "superstore_orders.region", op: "eq", value: "East" },
          { or: [{ field: "superstore_orders.profit", op: "gte", value: 0 }] }
        ]
      }],
      order_by: [{ field: "订单数", direction: "desc" }],
      orderBy: [{ field: "订单数", direction: "desc" }],
      limit: 20
    });
  });

  it("accepts COUNT over a declared non-numeric column and still rejects unknown aggregates", () => {
    const count = verifyCandidateQueryArgs({
      originalArgs: { measures: ["count(order_id)"] },
      candidate: orders,
      facts: ordersFacts,
      excluded: new Set()
    });
    expect(count.ok).toBe(true);
    if (count.ok) expect(count.args.measures).toEqual(["COUNT(superstore_orders.order_id)"]);

    for (const expr of ["COUNT(*)", "SUM(DISTINCT sales)", "AVG(sales)", "sum(sales) / count(order_id)"]) {
      const rejected = verifyCandidateQueryArgs({
        originalArgs: { measures: [expr] },
        candidate: orders,
        facts: ordersFacts,
        excluded: new Set()
      });
      expect(rejected, expr).toEqual({ ok: false, reason: "complex_expression" });
    }
  });

  it("never guesses an ambiguous bare field, segment or source name", () => {
    const ambiguousField = plan({
      dimensions: [{ field: "superstore_orders.region", name: "region" }],
      filters: [{ field: "region", op: "eq", value: "East" }],
      measures: ["total_sales"]
    }, {
      factsBySource: new Map([
        [sourceFactKey(people), peopleFacts],
        [sourceFactKey(orders), ordersFacts],
        [sourceFactKey(returns), returnsFacts]
      ])
    });
    // Qualified dimension fixes the combination to orders only; people is not
    // pulled in by the bare field, so the unique match stays on orders.
    expect(ambiguousField.examples).toHaveLength(1);
    expect(ambiguousField.examples[0]!.sources).toEqual(["superstore_orders"]);

    const bothSources = plan({
      dimensions: [
        { field: "superstore_people.regional_manager", name: "regional_manager" },
        { field: "superstore_orders.region", name: "region" }
      ],
      filters: [{ field: "region", op: "eq", value: "East" }],
      measures: ["total_sales"]
    });
    expect(bothSources.examples).toEqual([]);

    const ambiguousSegmentFacts = new Map(factsMap());
    ambiguousSegmentFacts.set(sourceFactKey(people), {
      ...peopleFacts,
      segments: ["active_rows"]
    });
    const ambiguousSegment = plan({
      dimensions: [
        { field: "superstore_people.regional_manager", name: "regional_manager" },
        { field: "superstore_orders.region", name: "region" }
      ],
      segments: ["active_rows"],
      measures: ["total_sales"]
    }, { factsBySource: ambiguousSegmentFacts });
    expect(ambiguousSegment.examples).toEqual([]);

    const duplicateNameCandidates: QuerySourceRef[] = [
      { connectionId: "conn-a", schema: "s", sourceName: "orders" },
      { connectionId: "conn-b", schema: "s", sourceName: "orders" }
    ];
    const duplicateFacts = new Map<string, SourceFieldFacts>(
      duplicateNameCandidates.map((source) => [
        sourceFactKey(source),
        { columns: ["region"], numericColumns: [], measures: ["total_sales"], segments: [] }
      ])
    );
    const duplicatePlan = planVerifiedQueryRecoveryExamples({
      originalArgs: { dimensions: [{ field: "orders.region" }], measures: ["total_sales"] },
      candidates: duplicateNameCandidates,
      factsBySource: duplicateFacts,
      exclusionsBySource: new Map(
        duplicateNameCandidates.map((source) => [sourceFactKey(source), new Set<string>()])
      )
    });
    expect(duplicatePlan.examples).toEqual([]);
  });

  it("does not fabricate examples for other visible sources when the requested combination cannot verify", () => {
    const result = plan({
      dimensions: [{ field: "superstore_people.regional_manager", name: "regional_manager" }],
      measures: ["total_sales"],
      segments: ["active_rows"]
    });
    // superstore_orders declares total_sales/active_rows, but the request only
    // qualified superstore_people; expanding to a different source would guess.
    expect(result.examples).toEqual([]);
    expect(result.complex).toBe(false);

    const unknownQualified = plan({
      dimensions: [{ field: "not_visible_source.region" }],
      measures: ["total_sales"]
    });
    expect(unknownQualified.examples).toEqual([]);
  });

  it("fails closed on missing facts, unavailable exposure or excluded fields/segments", () => {
    const args = {
      connectionId: "demo-mysql",
      dimensions: [{ field: "superstore_orders.region", name: "region" }],
      measures: [{ name: "total_sales", expr: "sum(sales)" }],
      segments: ["active_rows"],
      limit: 10
    };
    const unavailableExposure = new Map<string, ReadonlySet<string> | "unavailable">(
      [people, orders, returns].map((source) => [
        sourceFactKey(source),
        source === orders ? "unavailable" as const : new Set<string>()
      ])
    );
    expect(plan(args, { exclusionsBySource: unavailableExposure }).examples).toEqual([]);

    const excludedSegment = new Map<string, ReadonlySet<string> | "unavailable">(
      [people, orders, returns].map((source) => [
        sourceFactKey(source),
        source === orders ? new Set(["active_rows"]) : new Set<string>()
      ])
    );
    expect(plan(args, { exclusionsBySource: excludedSegment }).examples).toEqual([]);

    const excludedColumn = new Map<string, ReadonlySet<string> | "unavailable">(
      [people, orders, returns].map((source) => [
        sourceFactKey(source),
        source === orders ? new Set(["sales"]) : new Set<string>()
      ])
    );
    expect(plan(args, { exclusionsBySource: excludedColumn }).examples).toEqual([]);

    const excludedMeasure = new Map<string, ReadonlySet<string> | "unavailable">(
      [people, orders, returns].map((source) => [
        sourceFactKey(source),
        source === orders ? new Set(["total_sales"]) : new Set<string>()
      ])
    );
    expect(plan({
      connectionId: "demo-mysql",
      dimensions: [{ field: "superstore_orders.region" }],
      measures: ["total_sales"]
    }, { exclusionsBySource: excludedMeasure }).examples).toEqual([]);

    const missingFacts = factsMap();
    missingFacts.delete(sourceFactKey(orders));
    expect(plan(args, { factsBySource: missingFacts }).examples).toEqual([]);
  });

  it("rejects complex expressions, unknown arguments and unverifiable shapes", () => {
    for (const args of [
      { connectionId: "demo-mysql", measures: [{ expr: "avg(sales)", name: "x" }] },
      { connectionId: "demo-mysql", measures: [{ expr: "sum(sales) + 1", name: "x" }] },
      { connectionId: "demo-mysql", measures: [{ expr: "sum(sales)", name: "x", agg: "sum" }] },
      { connectionId: "demo-mysql", measures: ["total_sales"], where: "region = 'East'" },
      { connectionId: "demo-mysql", measures: ["total_sales"], joins: [{ to: "superstore_people" }] },
      { connectionId: "demo-mysql", measures: ["total_sales"], filters: ["region = 'East'"] },
      { connectionId: "demo-mysql", measures: ["total_sales"], options: { timezone: "UTC" } },
      { connectionId: "demo-mysql", measures: ["total_sales"], limit: "10" },
      { connectionId: "demo-mysql", measures: ["total_sales"], include_empty: "yes" }
    ]) {
      const result = plan(args, { candidates: [orders] });
      expect(result.examples, JSON.stringify(args)).toEqual([]);
      expect(result.complex, JSON.stringify(args)).toBe(true);
    }

    const conflictingSort = plan({
      connectionId: "demo-mysql",
      measures: ["total_sales"],
      order_by: [{ field: "region" }],
      orderBy: [{ field: "profit" }]
    }, { candidates: [orders] });
    expect(conflictingSort.examples).toEqual([]);
    expect(conflictingSort.complex).toBe(true);
  });

  it("records only unique case corrections and preserves names", () => {
    const result = plan({
      connectionId: "demo-mysql",
      dimensions: [{ field: "Region" }],
      measures: [{ expr: "sum(Sales)", name: "销售额" }]
    }, { candidates: [orders] });
    expect(result.examples).toHaveLength(1);
    expect(result.examples[0]!.args).toMatchObject({
      dimensions: [{ field: "superstore_orders.region" }],
      measures: [{ expr: "SUM(superstore_orders.sales)", name: "销售额" }]
    });
    expect(result.examples[0]!.corrections).toEqual([
      { from: "Sales", to: "sales" },
      { from: "Region", to: "region" }
    ]);
    expect(result.notes.join(" ")).toContain("region");
  });

  it("selects combinations from explicit constraints or qualified refs only", () => {
    expect(selectRecoverySourceCombination({
      originalArgs: { connectionId: "demo-mysql", source: "dataforai.superstore_orders", measures: ["total_sales"] },
      candidates
    })).toEqual([orders]);
    expect(selectRecoverySourceCombination({
      originalArgs: { connectionId: "other-connection", measures: ["total_sales"] },
      candidates
    })).toBeUndefined();
    expect(selectRecoverySourceCombination({
      originalArgs: { measures: ["total_sales"] },
      candidates
    })).toBeUndefined();
    expect(selectRecoverySourceCombination({
      originalArgs: { measures: ["total_sales"] },
      candidates: [orders]
    })).toEqual([orders]);
  });
});

describe("REQ-0331 R2-C failure classification keeps governance/denials/transient safe", () => {
  it("classifies governance failures separately from input and unknown", () => {
    for (const text of [
      "field_exposure_unavailable",
      "semantic_execution_stale",
      "ops_evidence_governance_unready",
      "governance_snapshot_unready",
      "治理快照未就绪"
    ]) {
      expect(classifyUpstreamQueryFailure({ payload: failurePayload(text) }), text).toBe("governance");
    }
    expect(classifyUpstreamQueryFailure({
      payload: failurePayload("Unknown column 'Sales' in 'field list'")
    })).toBe("input");
    expect(classifyUpstreamQueryFailure({
      payload: failurePayload("Lock wait timeout exceeded")
    })).toBe("transient");
    expect(classifyUpstreamQueryFailure({
      payload: failurePayload("row_policy_required")
    })).toBe("authorization");
    expect(classifyUpstreamQueryFailure({
      payload: failurePayload("opaque upstream failure with no known shape")
    })).toBe("unknown");
  });

  it("gives explicit status denials, governance and transient priority over input text", () => {
    for (const [status, expected] of [
      [401, "authorization"],
      [403, "authorization"],
      [429, "transient"],
      [500, "transient"],
      [502, "transient"],
      [503, "transient"]
    ] as const) {
      expect(classifyUpstreamQueryFailure({
        payload: failurePayload("Unknown column 'Sales' in 'field list'"),
        upstreamStatus: status
      }), String(status)).toBe(expected);
    }
    expect(classifyUpstreamQueryFailure({
      payload: failurePayload("Lock wait timeout exceeded; Unknown column 'Sales'")
    })).toBe("transient");
    expect(classifyUpstreamQueryFailure({
      payload: failurePayload("governance_snapshot_unready; Unknown column 'Sales'")
    })).toBe("governance");
    expect(classifyUpstreamQueryFailure({
      payload: failurePayload("Doris error")
    })).toBe("unknown");
  });
});

describe("REQ-0331 R2-C recovery gating keeps unknown/input and privacy fail-safe", () => {
  it("only treats bare segments and fixed aggregate bare fields as provable completion", () => {
    const segmentOnly = plan({ segments: ["active_rows"] }, { candidates: [orders] });
    expect(segmentOnly.examples).toHaveLength(1);
    expect(hasProvableRecoveryCompletion(
      { segments: ["active_rows"] },
      segmentOnly.examples[0]!.args
    )).toBe(true);
    expect(hasProvableRecoveryCompletion({ segments: ["active_rows"] })).toBe(true);

    const aggregateOnly = plan({ measures: ["SUM(sales)"] }, { candidates: [orders] });
    expect(aggregateOnly.examples).toHaveLength(1);
    expect(hasProvableRecoveryCompletion(
      { measures: ["SUM(sales)"] },
      aggregateOnly.examples[0]!.args
    )).toBe(true);

    const countDistinct = plan({ measures: [{ expr: "count(distinct order_id)" }] }, { candidates: [orders] });
    expect(countDistinct.examples).toHaveLength(1);
    expect(hasProvableRecoveryCompletion(
      { measures: [{ expr: "count(distinct order_id)" }] },
      countDistinct.examples[0]!.args
    )).toBe(true);

    // Source-name fill, formatting, case-only corrections and bare dimensions
    // are not proof that an opaque/unknown error is an input error.
    for (const original of [
      { connectionId: "demo-mysql", dimensions: [{ field: "superstore_orders.region" }], limit: 10 },
      { connectionId: "demo-mysql", dimensions: [{ field: "region" }] },
      { connectionId: "demo-mysql", measures: ["SUM(superstore_orders.sales)"] },
      { connectionId: "demo-mysql", measures: ["sum(superstore_orders.sales)"] },
      { connectionId: "demo-mysql", measures: ["total_sales"] },
      { connectionId: "demo-mysql", measures: ["SUM(sales) / 1"] }
    ]) {
      expect(hasProvableRecoveryCompletion(original), JSON.stringify(original)).toBe(false);
    }
    const formattingOnly = plan({ measures: ["sum(superstore_orders.sales)"] }, { candidates: [orders] });
    expect(formattingOnly.examples).toHaveLength(1);
    expect(hasProvableRecoveryCompletion(
      { measures: ["sum(superstore_orders.sales)"] },
      formattingOnly.examples[0]!.args
    )).toBe(false);
  });

  it("detects identical submitted queries across binding aliases and key order", () => {
    expect(isSameVerifiedQuerySubmission(
      { connectionId: "demo-mysql", sourceName: "superstore_orders", measures: ["superstore_orders.total_sales"] },
      { connectionId: "demo-mysql", sourceName: "superstore_orders", measures: ["superstore_orders.total_sales"] }
    )).toBe(true);
    expect(isSameVerifiedQuerySubmission(
      { measures: ["superstore_orders.total_sales"], source: "dataforai.superstore_orders", connectionId: "demo-mysql" },
      { connectionId: "demo-mysql", sourceName: "superstore_orders", measures: ["superstore_orders.total_sales"] }
    )).toBe(true);
    expect(isSameVerifiedQuerySubmission(
      { connectionId: "demo-mysql", sourceName: "superstore_orders", measures: ["sales"] },
      { connectionId: "demo-mysql", sourceName: "superstore_orders", measures: ["superstore_orders.sales"] }
    )).toBe(false);
    expect(isSameVerifiedQuerySubmission(
      { connectionId: "demo-mysql", measures: ["superstore_orders.total_sales"] },
      { connectionId: "demo-mysql", sourceName: "superstore_orders", measures: ["superstore_orders.total_sales"] }
    )).toBe(false);
  });

  it("rejects unsafe aliases, non-integer limits and unsafe emitted examples", () => {
    for (const badLimit of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "10"]) {
      const result = plan({
        connectionId: "demo-mysql",
        measures: ["total_sales"],
        limit: badLimit
      }, { candidates: [orders] });
      expect(result.examples, String(badLimit)).toEqual([]);
      expect(result.complex, String(badLimit)).toBe(true);
    }

    for (const badAlias of ["bad alias", "x'); DROP TABLE", "a.b", "订单 数", ""]) {
      const result = plan({
        connectionId: "demo-mysql",
        dimensions: [{ field: "region", name: badAlias }],
        measures: [{ expr: "sum(sales)", name: badAlias }]
      }, { candidates: [orders] });
      expect(result.examples, badAlias).toEqual([]);
      expect(result.complex, badAlias).toBe(true);
    }

    const safeArgs = plan({
      connectionId: "demo-mysql",
      dimensions: [{ field: "region", name: "地区" }],
      measures: [{ expr: "sum(sales)", name: "销售额" }],
      segments: ["active_rows"],
      order_by: [{ field: "地区", direction: "asc" }],
      limit: 10
    }, { candidates: [orders] }).examples[0]!.args;
    expect(isRecoveryExampleSafeForResponse(safeArgs)).toBe(true);

    // Legitimate filter-op aliases and refs remain valid in the pure function,
    // but literal filter values and dangerous identity hints are never echoed.
    const filterAliasPlan = verifyCandidateQueryArgs({
      originalArgs: {
        connectionId: "demo-mysql",
        measures: ["total_sales"],
        filters: [{ field: "region", op: "equals", value: "East" }]
      },
      candidate: orders,
      facts: ordersFacts,
      excluded: new Set()
    });
    expect(filterAliasPlan.ok).toBe(true);
    if (filterAliasPlan.ok) {
      expect(isRecoveryExampleSafeForResponse(filterAliasPlan.args)).toBe(false);
      expect(filterAliasPlan.args.filters).toEqual([
        { field: "superstore_orders.region", op: "equals", value: "East" }
      ]);
    }
    expect(isRecoveryExampleSafeForResponse({ ...safeArgs, limit: 1.5 })).toBe(false);
    expect(isRecoveryExampleSafeForResponse({ ...safeArgs, limit: "10" })).toBe(false);
    expect(isRecoveryExampleSafeForResponse({
      ...safeArgs,
      filters: [{ field: "superstore_orders.region", op: "is_null" }]
    })).toBe(true);
    expect(isRecoveryExampleSafeForResponse({
      ...safeArgs,
      filters: [{ field: "superstore_orders.region", op: "eq", value: "East" }]
    })).toBe(false);
    expect(isRecoveryExampleSafeForResponse({
      ...safeArgs,
      dimensions: [{ field: "superstore_orders.region", name: "bad alias" }]
    })).toBe(false);
  });
});
