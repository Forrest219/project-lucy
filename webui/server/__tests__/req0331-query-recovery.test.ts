/**
 * REQ-0331 P1-C — deterministic failure and valid recovery coverage.
 */
import { describe, expect, it } from "vitest";
import {
  classifyUpstreamQueryFailure,
  planVerifiedDenialQueryExamples,
  sourceFactKey,
  verifyCandidateQueryArgs,
  type SourceFieldFacts
} from "../proxy/query-recovery.js";
import {
  buildCatalogQueryExample,
  catalogExampleToolNames,
  formatCatalogSafeGuide,
  formatReadSourceGuide
} from "../proxy/catalog-example-policy.js";
import { buildInquiryFeedback } from "../proxy/inquiry-feedback.js";

const orders = { connectionId: "conn-a", schema: "sales", sourceName: "orders" };
const customers = { connectionId: "conn-a", schema: "sales", sourceName: "customers" };
const other = { connectionId: "conn-b", schema: "fin", sourceName: "other" };

function fields(
  columns: string[],
  measures: string[],
  segments: string[] = [],
  numericColumns: string[] = []
): SourceFieldFacts {
  return { columns, measures, segments, numericColumns };
}

function mapFacts(entries: Array<[typeof orders, SourceFieldFacts]>) {
  return new Map(entries.map(([source, facts]) => [sourceFactKey(source), facts]));
}

function visibleExclusions(sources: Array<typeof orders>) {
  return new Map<string, ReadonlySet<string> | "unavailable">(
    sources.map((source) => [sourceFactKey(source), new Set<string>()])
  );
}

function failurePayload(text: string, status = 200) {
  return {
    jsonrpc: "2.0",
    id: 1,
    result: { isError: true, content: [{ type: "text", text }], status }
  };
}

describe("REQ-0331 P1-C denial examples verify declared fields before suggesting args", () => {
  it("returns no examples when a multi-source request references a field missing everywhere", () => {
    const plan = planVerifiedDenialQueryExamples({
      originalArgs: { connectionId: "conn-a", measures: ["sales"] },
      candidates: [orders, customers],
      factsBySource: mapFacts([
        [orders, fields(["region", "amount"], ["revenue", "order_count"], ["valid_rows"], ["amount"])],
        [customers, fields(["region"], ["customer_count"])]
      ]),
      exclusionsBySource: visibleExclusions([orders, customers])
    });
    expect(plan.examples).toEqual([]);
    expect(plan.failedCandidates).toBe(2);
    expect(plan.complex).toBe(false);
  });

  it("lists only candidates that actually declare the requested field (valid recovery)", () => {
    const plan = planVerifiedDenialQueryExamples({
      originalArgs: { connectionId: "conn-a", measures: ["revenue"] },
      candidates: [orders, customers],
      factsBySource: mapFacts([
        [orders, fields(["region", "amount"], ["revenue", "order_count"], [], ["amount"])],
        [customers, fields(["region"], ["customer_count"])]
      ]),
      exclusionsBySource: visibleExclusions([orders, customers])
    });
    expect(plan.examples).toHaveLength(1);
    expect(plan.examples[0]).toMatchObject({
      source: "orders",
      args: {
        connectionId: "conn-a",
        sourceName: "orders",
        measures: ["orders.revenue"]
      }
    });
    expect(plan.failedCandidates).toBe(1);
  });

  it("preserves filters, dimensions, sorting and pagination while qualifying references", () => {
    const result = verifyCandidateQueryArgs({
      originalArgs: {
        connectionId: "conn-a",
        measures: ["revenue"],
        dimensions: [{ field: "region" }],
        filters: [{ field: "region", op: "=", value: "East" }],
        order_by: [{ field: "region", direction: "desc" }],
        limit: 10
      },
      candidate: orders,
      facts: fields(["region", "amount"], ["revenue"], [], ["amount"]),
      excluded: new Set()
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.args).toMatchObject({
      connectionId: "conn-a",
      sourceName: "orders",
      measures: ["orders.revenue"],
      dimensions: [{ field: "orders.region" }],
      filters: [{ field: "orders.region", op: "=", value: "East" }],
      order_by: [{ field: "orders.region", direction: "desc" }],
      limit: 10
    });
  });

  it("corrects spelling only on a unique case-insensitive match and records the correction", () => {
    const plan = planVerifiedDenialQueryExamples({
      originalArgs: { connectionId: "conn-a", measures: ["Revenue"] },
      candidates: [orders],
      factsBySource: mapFacts([
        [orders, fields(["amount"], ["revenue"], [], ["amount"])]
      ]),
      exclusionsBySource: visibleExclusions([orders])
    });
    expect(plan.examples).toHaveLength(1);
    expect(plan.examples[0]?.args.measures).toEqual(["orders.revenue"]);
    expect(plan.examples[0]?.corrections).toEqual([{ from: "Revenue", to: "revenue" }]);
    expect(plan.notes.join(" ")).toContain("revenue");
  });

  it("does not guess when case-insensitive matching is ambiguous", () => {
    const plan = planVerifiedDenialQueryExamples({
      originalArgs: { connectionId: "conn-a", measures: ["REVENUE"] },
      candidates: [orders],
      factsBySource: mapFacts([
        [orders, fields(["amount"], ["revenue", "Revenue"], [], ["amount"])]
      ]),
      exclusionsBySource: visibleExclusions([orders])
    });
    expect(plan.examples).toEqual([]);
    expect(plan.failedCandidates).toBe(1);
  });

  it("supports SUM over a declared numeric column as a simple verified measure", () => {
    const plan = planVerifiedDenialQueryExamples({
      originalArgs: { connectionId: "conn-a", measures: ["sum(amount)"] },
      candidates: [orders],
      factsBySource: mapFacts([[orders, fields(["amount"], ["revenue"], [], ["amount"])]]),
      exclusionsBySource: visibleExclusions([orders])
    });
    expect(plan.examples).toHaveLength(1);
    expect(plan.examples[0]?.args.measures).toEqual(["SUM(orders.amount)"]);
    expect(plan.complex).toBe(false);
  });

  it("stays conservative for complex expressions and free-form string filters", () => {
    const measurePlan = planVerifiedDenialQueryExamples({
      originalArgs: { connectionId: "conn-a", measures: ["sum(amount) / count(*)"] },
      candidates: [orders],
      factsBySource: mapFacts([[orders, fields(["amount"], ["revenue"], [], ["amount"])]]),
      exclusionsBySource: visibleExclusions([orders])
    });
    expect(measurePlan.examples).toEqual([]);
    expect(measurePlan.complex).toBe(true);

    const filterPlan = planVerifiedDenialQueryExamples({
      originalArgs: {
        connectionId: "conn-a",
        measures: ["revenue"],
        filters: ["region = 'East'"]
      },
      candidates: [orders],
      factsBySource: mapFacts([[orders, fields(["region", "amount"], ["revenue"], [], ["amount"])]]),
      exclusionsBySource: visibleExclusions([orders])
    });
    expect(filterPlan.examples).toEqual([]);
    expect(filterPlan.complex).toBe(true);
  });

  it("never recommends a field hidden by the field-exposure policy", () => {
    const plan = planVerifiedDenialQueryExamples({
      originalArgs: { connectionId: "conn-a", measures: ["revenue"] },
      candidates: [orders],
      factsBySource: mapFacts([[orders, fields(["amount"], ["revenue"], [], ["amount"])]]),
      exclusionsBySource: new Map([[sourceFactKey(orders), new Set(["revenue"])]])
    });
    expect(plan.examples).toEqual([]);
    expect(plan.failedCandidates).toBe(1);

    const unavailable = verifyCandidateQueryArgs({
      originalArgs: { connectionId: "conn-a", measures: ["revenue"] },
      candidate: orders,
      facts: fields(["amount"], ["revenue"], [], ["amount"]),
      excluded: "unavailable"
    });
    expect(unavailable).toEqual({ ok: false, reason: "exposure" });
  });

  it("fails closed when the exposure snapshot is missing", () => {
    const missingPlan = planVerifiedDenialQueryExamples({
      originalArgs: { connectionId: "conn-a", measures: ["revenue"] },
      candidates: [orders],
      factsBySource: mapFacts([[orders, fields(["amount"], ["revenue"], [], ["amount"])]])
    });
    expect(missingPlan.examples).toEqual([]);
    expect(missingPlan.failedCandidates).toBe(1);

    const omittedExcluded = verifyCandidateQueryArgs({
      originalArgs: { connectionId: "conn-a", measures: ["revenue"] },
      candidate: orders,
      facts: fields(["amount"], ["revenue"], [], ["amount"])
    });
    expect(omittedExcluded).toEqual({ ok: false, reason: "exposure" });
  });

  it("does not rebind a qualified field from another source onto the candidate", () => {
    const plan = planVerifiedDenialQueryExamples({
      originalArgs: { connectionId: "conn-a", measures: ["other.revenue"] },
      candidates: [orders],
      factsBySource: mapFacts([[orders, fields(["amount"], ["revenue"], [], ["amount"])]]),
      exclusionsBySource: visibleExclusions([orders])
    });
    expect(plan.examples).toEqual([]);
    expect(plan.failedCandidates).toBe(1);
    expect(other.sourceName).toBe("other");
  });
});

describe("REQ-0331 P1-C catalog examples follow real grants and session profile", () => {
  it("omits read-field tool hints when the identity only has query, catalog and session tools", () => {
    const restricted = catalogExampleToolNames(
      ["data_query_run", "data_catalog_list", "lucy_begin_question"],
      "canonical"
    );
    expect(restricted.readToolName).toBeUndefined();
    expect(restricted.queryToolName).toBe("data_query_run");
    expect(restricted.catalogToolName).toBe("data_catalog_list");
    const guide = formatCatalogSafeGuide(restricted);
    expect(guide).toContain("data_catalog_list");
    expect(guide).not.toContain("data_schema_get");
    expect(guide).not.toContain("lucy_read_source");
  });

  it("keeps sibling schema and catalog handlers distinct", () => {
    for (const profile of ["canonical", "legacy"] as const) {
      expect(catalogExampleToolNames(["entity_details", "connection_list", "dictionary_search"], profile)).toEqual({});
    }
    expect(catalogExampleToolNames(["kx_catalog"], "legacy")).toEqual({ catalogToolName: "kx_catalog" });
  });

  it("does not convert freshness-only grants into definition reads during initialize", () => {
    for (const profile of ["legacy", "canonical"] as const) {
      const names = catalogExampleToolNames(["lucy_freshness", "lucy_catalog", "lucy_query"], profile);
      expect(names.readToolName).toBeUndefined();
      expect(names.queryToolName).toBe(profile === "legacy" ? "lucy_query" : "data_query_run");
      expect(formatCatalogSafeGuide(names)).not.toMatch(/lucy_read_source|data_schema_get/);
    }
  });

  it("uses data_schema_get on canonical sessions and lucy_read_source on legacy sessions", () => {
    const canonical = catalogExampleToolNames(
      ["data_schema_get", "data_query_run", "data_catalog_list"],
      "canonical"
    );
    expect(canonical).toEqual({
      readToolName: "data_schema_get",
      queryToolName: "data_query_run",
      catalogToolName: "data_catalog_list"
    });
    expect(formatReadSourceGuide({ connectionId: "conn-a", sourceName: "orders" }, canonical.readToolName!))
      .toContain("Call data_schema_get with");

    const legacy = catalogExampleToolNames(
      ["lucy_read_source", "lucy_query", "lucy_catalog"],
      "legacy"
    );
    expect(legacy).toEqual({
      readToolName: "lucy_read_source",
      queryToolName: "lucy_query",
      catalogToolName: "lucy_catalog"
    });
    const legacyGuide = formatReadSourceGuide(
      { connectionId: "conn-a", sourceName: "orders" },
      legacy.readToolName!
    );
    expect(legacyGuide).toContain("Call lucy_read_source with");
    expect(legacyGuide).not.toContain("data_schema_get");
  });

  it("builds query examples with the profile tool name and preserves dimensions", () => {
    const canonicalLines = buildCatalogQueryExample({
      connectionId: "conn-a",
      sourceName: "orders",
      measure: "revenue",
      dimension: "region",
      queryToolName: "data_query_run"
    }).join("\n");
    expect(canonicalLines).toContain("data_query_run");
    expect(canonicalLines).toContain("orders.revenue");
    expect(canonicalLines).toContain("orders.region");
    expect(canonicalLines).not.toContain("lucy_query");

    const legacyLines = buildCatalogQueryExample({
      connectionId: "conn-a",
      sourceName: "orders",
      measure: "revenue",
      queryToolName: "lucy_query"
    }).join("\n");
    expect(legacyLines).toContain("lucy_query");
    expect(legacyLines).not.toContain("data_query_run");
  });
});

describe("REQ-0331 P1-C upstream errors stop unchanged replay without losing transient recovery", () => {
  it("classifies deterministic field, case and aggregate errors as input", () => {
    for (const text of [
      "Unknown column 'Sales' in 'field list'",
      "ER_BAD_FIELD_ERROR: Unknown column 'revenue'",
      "Invalid use of group function",
      "aggregate function calls cannot be nested",
      "字段 Sales 不存在"
    ]) {
      expect(classifyUpstreamQueryFailure({ payload: failurePayload(text) }), text).toBe("input");
    }
  });

  it("keeps truly transient failures retryable and denials safe", () => {
    for (const text of [
      "Lock wait timeout exceeded",
      "Connection refused",
      "Service temporarily unavailable, try again later",
      "deadlock found when trying to get lock"
    ]) {
      expect(classifyUpstreamQueryFailure({ payload: failurePayload(text) }), text).toBe("transient");
    }
    for (const text of ["field_not_exposed", "Access denied for user", "row_policy_required"]) {
      expect(classifyUpstreamQueryFailure({ payload: failurePayload(text) }), text).toBe("authorization");
    }
  });

  it("treats opaque errors as unknown instead of guessing retry, while parsed success is not a failure", () => {
    expect(classifyUpstreamQueryFailure({
      payload: failurePayload("upstream internal failure with no known shape")
    })).toBe("unknown");
    expect(classifyUpstreamQueryFailure({
      payload: { jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "ok" }] } }
    })).toBeUndefined();
    expect(classifyUpstreamQueryFailure({ payload: undefined, upstreamStatus: 200 })).toBe("transient");
    expect(classifyUpstreamQueryFailure({
      payload: { jsonrpc: "2.0", id: 1, error: { message: "boom" } },
      upstreamStatus: 500
    })).toBe("transient");
  });

  it("feeds input errors with corrective guidance, not unchanged retry copy", () => {
    const inputFeedback = buildInquiryFeedback({
      origin: "local",
      reason: "upstream_query_input_error"
    });
    expect(inputFeedback.category).toBe("input");
    expect(inputFeedback.userMessage).toContain("字段");
    expect(inputFeedback.userAction).toContain("不要原样重复提交");
    expect(inputFeedback.userAction).not.toContain("重试同一请求");

    const unknownUpstream = buildInquiryFeedback({
      origin: "upstream",
      reason: "upstream_query_error"
    });
    expect(unknownUpstream.category).toBe("unknown");
    expect(unknownUpstream.userAction).not.toContain("重试同一请求");
  });

  it("retains real transient recovery copy only when recovery explicitly allows retry", () => {
    const withoutRecovery = buildInquiryFeedback({ origin: "local", reason: "response_timeout" });
    expect(withoutRecovery.category).toBe("availability");
    expect(withoutRecovery.userAction).not.toContain("重试同一请求");
    expect(withoutRecovery.userAction).toContain("确认服务状态和本次问询的执行结果");

    const transient = buildInquiryFeedback({
      origin: "local",
      reason: "response_timeout",
      recovery: { action: "retry_same_request" }
    });
    expect(transient.category).toBe("availability");
    expect(transient.userAction).toContain("重试同一请求");

    const unknownExecution = buildInquiryFeedback({
      origin: "local",
      reason: "response_timeout",
      recovery: { action: "retry_same_request", executionStatus: "unknown" }
    });
    expect(unknownExecution.category).toBe("availability");
    expect(unknownExecution.userAction).toContain("本次问询的执行结果尚未确认");
    expect(unknownExecution.userAction).toContain("可重试同一请求");
    expect(unknownExecution.impact).toContain("执行结果尚未确认");
  });
});
