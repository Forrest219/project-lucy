import { describe, expect, it } from "vitest";
import { aggregateFailureReason, aggregateHints } from "../proxy/aggregate-recovery.js";
import { stringifyInquiryResponse } from "../proxy/inquiry-feedback.js";

const query = (expr: string, name = "amount") => ({ measures: [{ expr, name }] });
const error = (text: string, isError = true) => ({
  jsonrpc: "2.0", id: 1, result: { isError, content: [{ type: "text", text }] }
});
const cycle = "Circular dependency detected: amount";
const column = "Column '金额' does not exist in source 'orders'. Available: private_column";
const count = "Measure expr 'COUNT(*)' does not reference any source";

describe("REQ-0329 aggregate error feedback", () => {
  it.each([
    [cycle, "sum(amount)", "aggregate_self_reference"],
    ["Measure expr 'SUM(qty)' does not reference any source", "SUM(qty)", "aggregate_missing_source"],
    [count, "COUNT(*)", "aggregate_missing_source"],
    [column, "SUM(orders.金额)", "aggregate_missing_column"]
  ] as const)("pairs %s with the submitted measure and only emits a fixed remedy", (text, expr, reason) => {
    const payload = error(text);
    expect(aggregateFailureReason(payload, query(expr))).toBe(reason);
    const traceId = "trace-0329";
    const clean = stringifyInquiryResponse(payload, { origin: "upstream", traceId });
    expect(clean).not.toContain(text);
    const local = stringifyInquiryResponse(JSON.parse(clean), {
      origin: "local", category: "input", reason, traceId,
      recovery: { action: "fix_input", executionStatus: "failed" }
    });
    expect(local).toContain(aggregateHints[reason].action);
    expect(local).toContain(traceId);
    expect(local).not.toContain("private_column");
  });

  it.each(["avg", "min", "max", "count"])("retains the requested %s operation", fn => {
    const reason = aggregateFailureReason(error(cycle), query(fn + "(amount)"));
    expect(reason).toBe("aggregate_self_reference");
    expect(aggregateHints[reason!].action).toContain("保留原聚合函数");
    expect(aggregateHints[reason!].action).not.toContain("sum(");
  });

  it("classifies string aggregate measures without inferring an alias", () => {
    expect(aggregateFailureReason(error(count), { measures: ["COUNT(*)"] })).toBe("aggregate_missing_source");
    expect(aggregateFailureReason(
      error("Measure 'COUNT(*)' does not reference any source"),
      { measures: ["COUNT(*)"] }
    )).toBe("aggregate_missing_source");
    expect(aggregateFailureReason(
      error("Measure expr 'SUM(qty)' does not reference any source"),
      { measures: ["SUM(qty)"] }
    )).toBe("aggregate_missing_source");
    expect(aggregateFailureReason(error(column), { measures: ["SUM(orders.金额)"] })).toBe("aggregate_missing_column");
    expect(aggregateFailureReason(error(cycle), { measures: ["sum(amount)"] })).toBeUndefined();
  });

  it("classifies a declared measure key placed inside an ad hoc expr", () => {
    const payload = error("Circular dependency detected: total_sales");
    const args = query("superstore_orders.total_sales", "total_sales");
    expect(aggregateFailureReason(payload, args)).toBe("aggregate_measure_in_expr");
    const clean = stringifyInquiryResponse(payload, { origin: "upstream", traceId: "trace-0329b" });
    const local = stringifyInquiryResponse(JSON.parse(clean), {
      origin: "local", category: "input", reason: "aggregate_measure_in_expr", traceId: "trace-0329b",
      recovery: { action: "fix_input", executionStatus: "failed" }
    });
    expect(local).toContain(aggregateHints.aggregate_measure_in_expr.action);
    expect(local).not.toContain("Circular dependency");
  });

  it.each([
    [error(cycle, false), query("sum(amount)")],
    [error(column, false), query("sum(orders.金额)")],
    [error(cycle), query("sum(orders.amount)")],
    [error(cycle), query("sum(amount)", "amount_sum")],
    [error(cycle), query("sum('amount')")],
    [error(cycle), query("sum(amount_other)")],
    [error(count), query("count(orders.id)")],
    [error(column), query("sum(other.金额)")],
    [error(column), query("sum(orders.other)")],
    [error("unknown failure"), query("sum(amount)")],
    [error("permission denied " + cycle), query("sum(amount)")],
    [error(cycle + " authorization denied"), query("sum(amount)")],
    [{ ...error(cycle), error: { code: 401 } }, query("sum(amount)")],
    [{ result: { ...error(cycle).result, data: { reason: "acl_denied" } } }, query("sum(amount)")],
    [{ result: { ...error(cycle).result, content: [{ type: "image", text: cycle }] } }, query("sum(amount)")]
  ])("does not infer a correction from unrelated or ambiguous evidence %#", (payload, args) => {
    expect(aggregateFailureReason(payload, args)).toBeUndefined();
  });
});

describe("REQ-0207 one-to-many filter", () => {
  const message = "Filter on 'orders' requires a one_to_many join from measure source 'returns', which would cause incorrect aggregation (fanout). Consider rewriting the filter as a subquery or adding the filter source as a dimension source.";
  const args = { ...query("count(distinct returns.order_id)"), filters: [{ field: "orders.date" }] };
  it("binds both sources and gives only a fixed, non-retry instruction", () => {
    const reason = aggregateFailureReason(error(message), args);
    expect(reason).toBe("aggregate_join_fanout");
    const scrubbed = stringifyInquiryResponse(error(message), { origin: "upstream", traceId: "trace-f" });
    const safe = stringifyInquiryResponse(JSON.parse(scrubbed), {
      origin: "local", category: "input", reason, retryable: false, traceId: "trace-f",
      recovery: { action: "fix_input", executionStatus: "failed" }
    });
    expect(safe).toContain("不要原样重试");
    expect(safe).not.toContain("one_to_many");
    expect(safe).not.toContain("orders");
  });
  it("does not reinterpret a success, foreign source, unrelated error or untrusted suffix", () => {
    expect(aggregateFailureReason(error(message, false), args)).toBeUndefined();
    for (const text of [message + " extra", message.replace("orders", "order"), message.replace("returns", "other"),
      message.replace("one_to_many", "many_to_one"), "fanout"]) {
      expect(aggregateFailureReason(error(text), args)).toBeUndefined();
    }
    expect(aggregateFailureReason(error(message), query("sum(returns.amount)"))).toBeUndefined();
    expect(aggregateFailureReason(error(message), { ...args, measures: ["other.amount"] })).toBeUndefined();
  });
});
