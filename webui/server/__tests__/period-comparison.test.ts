import { splitInquiryCaptureArgs } from "../proxy/inquiry-capture.js";
import { describe, expect, it } from "vitest";
import { projectToolsListForProfile, translateIncomingToolCall } from "../mcp/tool-profile.js";
import { applyAnswerVerifiabilityToLucyQuery } from "../proxy/answer-verifiability.js";
import { buildRowCap } from "../proxy/row-cap-disclosure.js";
import { canonicalizeLucyQueryArgs } from "../proxy/lucy-query-normalization.js";
import { planMonthComparison, projectMonthComparison, qualifyReferencedComparisonArgs } from "../proxy/period-comparison.js";

const dimension = { field: "usage.day", granularity: "month" };
const start = { field: dimension.field, op: "gte", value: "2023-12-01" };
const end = { field: dimension.field, op: "lt", value: "2024-02-01" };
const args = { connectionId: "warehouse", measures: ["usage.volume"], dimensions: [dimension],
  filters: [start, end], periodComparison: "previous_month" };
const plan = planMonthComparison(args)!;
const first = "2023-12-01T00:00:00.000Z";
const second = "2024-01-01T00:00:00.000Z";
const rows = [[second, "2.000"], [first, "3.0"]];

function projected(overrides: Record<string, unknown> = {}, limit = 50, structured = true) {
  const data = { connectionId: args.connectionId, headers: ["day_month", "volume"], rows, totalRows: 2, ...overrides };
  const result = {
    content: [{ type: "text", text: JSON.stringify(data) }],
    ...(structured ? { structuredContent: data } : {})
  };
  const originalEnvelopeWire = JSON.stringify({ jsonrpc: "2.0", id: 3, result });
  const rowCap = buildRowCap({ limitContext: { effectiveLimit: limit }, originalEnvelopeWire });
  const verified = applyAnswerVerifiabilityToLucyQuery({
    originalEnvelopeWire,
    enrichedEnvelope: { result: { _meta: { lucy: { tool: "lucy_query", result: { truncated: false, rowCount: 2 } } } } },
    requestId: 3,
    sourceRefs: [{ connectionId: args.connectionId, sourceName: "usage", physicalTable: "raw_data",
      confidence: "high", extractionMethod: "field_ref" }],
    argsBeforeRewrite: args, requestPinnedCaliber: { status: "none" }, rowCap
  });
  if (!verified.ok) throw new Error(verified.reason);
  return verified.finalWire;
}

function calculate(wire: string) {
  const { result } = JSON.parse(projectMonthComparison(wire, plan));
  const text = JSON.parse(result.content[0].text);
  if (result.structuredContent) expect(result.structuredContent).toEqual(text);
  expect(result._meta.lucy.periodComparison).toEqual(text.periodComparison);
  return text.periodComparison;
}

describe("explicit previous-month query", () => {
  it("separates both follow-up spellings before planning and rejects conflicting capture", () => {
    for (const capture of [{ follow_up: true }, { followUp: true }, { followUp: true, follow_up: true }]) {
      const split = splitInquiryCaptureArgs({ ...args, ...capture, question: "comparison" }, true);
      expect(split).toEqual({ execArgs: args, capture: { text: "comparison", followUp: true } });
      const translated = translateIncomingToolCall("data_query_run", split.execArgs);
      expect(translated.ok && planMonthComparison(translated.executionArgs)).toEqual(plan);
    }
    expect(splitInquiryCaptureArgs({ ...args, follow_up: true, followUp: false }, true))
      .toEqual({ execArgs: args, followUpConflict: true });
    expect(splitInquiryCaptureArgs({ follow_up: true })).toEqual({ execArgs: { follow_up: true } });
  });

  it("withholds rates if private and public verification disagree", () => {
    const input = JSON.parse(projected());
    input.result._meta.lucy.answer_verifiability.sources = [];
    expect(calculate(JSON.stringify(input))).toEqual({ status: "unavailable", reason: "carrier_mismatch" });
  });

  it("only advertises the optional parameter on an authorized canonical query", () => {
    const schema = { type: "object", properties: { connectionId: { type: "string" } }, required: ["connectionId"] };
    const tools = [{ name: "lucy_query", inputSchema: schema }, { name: "lucy_read_source", inputSchema: schema }];
    const wire = projectToolsListForProfile(tools, "canonical");
    expect(wire.find(t => t.name === "data_query_run")?.inputSchema).toMatchObject({
      required: ["connectionId"], properties: { ...schema.properties, periodComparison: { enum: ["previous_month"] } }
    });
    expect(wire.find(t => t.name === "data_schema_get")?.inputSchema).toEqual(schema);
    expect(projectToolsListForProfile(tools, "legacy")).toEqual(tools);
    expect(schema.properties).not.toHaveProperty("periodComparison");
    expect(projectToolsListForProfile([], "canonical")).toEqual([]);
    const translated = translateIncomingToolCall("data_query_run", args);
    expect(translated.ok && planMonthComparison(translated.executionArgs)).toEqual(plan);
    expect(plan).toEqual({ measure: "usage.volume", dimension: "usage.day", previousPeriod: "2023-12", currentPeriod: "2024-01" });
    expect(planMonthComparison({ ...args, segments: [] })).toEqual(plan);
    expect(planMonthComparison({ ...args, segments: ["usage.active"] })).toEqual(plan);
    expect(planMonthComparison({ ...args, dimensions: [{ ...dimension, name: "alias" }] })).toEqual(plan);
    expect(planMonthComparison({
      ...args, segments: ["usage.active"], dimensions: [{ ...dimension, name: "month" }]
    })).toEqual(plan);
    expect(planMonthComparison({ ...args, filters: [{ ...end, op: "<" }, { ...start, op: ">=" }] })).toEqual(plan);
  });

  it("qualifies bare measures from the unique source already named in the comparison request", () => {
    const bare = {
      ...args, measures: ["volume"], segments: ["active"],
      dimensions: [{ field: "usage.day", granularity: "month" }]
    };
    expect(planMonthComparison(bare)).toBeUndefined();
    const qualified = qualifyReferencedComparisonArgs(bare);
    expect(qualified.measures).toEqual(["usage.volume"]);
    expect(qualified.segments).toEqual(["usage.active"]);
    expect(planMonthComparison(qualified)).toEqual(plan);
    expect(qualifyReferencedComparisonArgs({
      ...bare, dimensions: [{ field: "usage.day", granularity: "month" }, { field: "other.day", granularity: "month" }]
    }).measures).toEqual(["volume"]);
  });

  it("plans a comparison after unwrapping XML item-wrapped filters", () => {
    const wrapped = { ...args, filters: { item: [start, end] } };
    expect(planMonthComparison(wrapped)).toBeUndefined();
    const canonical = canonicalizeLucyQueryArgs(wrapped);
    expect(canonical.ok).toBe(true);
    if (!canonical.ok) return;
    expect(planMonthComparison(canonical.args as Record<string, unknown>)).toEqual(plan);
    const nested = canonicalizeLucyQueryArgs({ ...args, filters: [{ item: { item: [start, end] } }] });
    expect(nested.ok).toBe(true);
    if (!nested.ok) return;
    expect(planMonthComparison(nested.args as Record<string, unknown>)).toEqual(plan);
  });

  it.each([
    { periodComparison: undefined }, { periodComparison: "custom" }, { limit: 2 }, { segments: "usage.active" },
    { segments: [1] }, { dimensions: [{ ...dimension, name: "alias", extra: true }] }, { dimensions: [dimension, dimension] },
    { dimensions: [{ ...dimension, granularity: "day" }] }, { measures: ["other.volume"] },
    { measures: ["usage.volume", "usage.other"] }, { measures: [{ expr: "usage.volume" }] },
    { filters: [start, end, start] }, { filters: [start, start] }, { where: [start, end] },
    { filters: [start, { ...end, op: "lte" }] }, { filters: [start, { ...end, value: "2024-03-01" }] },
    { filters: [start, { ...end, field: "usage.another_date" }] },
    { filters: [start, { ...end, value: "2024-02-02" }] }, { filters: [start, { ...end, values: [] }] }
  ])("refuses non-comparable shapes %#", change => {
    expect(planMonthComparison({ ...args, ...change })).toBeUndefined();
  });

  it("matches reversed rows by month and carries the same result without replacing any amounts", () => {
    const input = projected();
    const output = JSON.parse(projectMonthComparison(input, plan));
    expect(output.result.structuredContent.rows).toEqual(rows);
    expect(output.result.structuredContent.answer_verifiability).toEqual(JSON.parse(input).result.structuredContent.answer_verifiability);
    expect(calculate(input)).toEqual({ status: "ok", ...plan, previous: "3.000", current: "2.000",
      delta: "-1.000", percentChange: "-33.333333%" });
    expect(calculate(projected({}, 50, false)).percentChange).toBe("-33.333333%");
  });

  it("keeps the original numeric tokens and rounds only the final percentage", () => {
    const wire = projected({ rows: [[first, 765431], [second, 765432]] })
      .replaceAll("765431", "9007199254740993.00001").replaceAll("765432", "9007199254740993.00002");
    expect(projectMonthComparison(wire, plan)).toContain("9007199254740993.00001");
    expect(calculate(wire).delta).toBe("0.00001");
    expect(calculate(projected({ rows: [[first, "-2e1"], [second, "-2.5"]] })).percentChange).toBe("-87.500000%");
    expect(calculate(projected({ rows: [[first, 200000000], [second, 199999999]] })).percentChange).toBe("-0.000001%");
  });

  it("returns a difference but no percentage for a zero baseline", () => {
    expect(calculate(projected({ rows: [[first, 0], [second, "1"]] }))).toMatchObject({
      status: "unavailable", reason: "zero_baseline", delta: "1", percentChange: null
    });
  });

  it.each([
    { rows: [rows[0]] }, { rows: [rows[0], rows[0]] }, { rows: [[first, 1], ["2024-02-01", 2]] },
    { rows: [[first, null], [second, "2"]] }, { rows: [[first, "3%"], [second, "2"]] },
    { rows: [[first, "5e99999"], [second, "3"]] }, { headers: ["day_month", "another"] },
    { connectionId: "another" }, { truncated: true }, { totalRows: 3 }
  ])("withholds comparisons on partial, missing or ambiguous data %#", change => {
    const comparison = calculate(projected(change));
    expect(comparison.status).toBe("unavailable");
    expect(comparison).not.toHaveProperty("percentChange");
  });

  it("suppresses capped results and mismatched carriers", () => {
    expect(calculate(projected({}, 2)).reason).toBe("possibly_truncated");
    const input = JSON.parse(projected());
    input.result.structuredContent.rows[0][1] = 7;
    const result = JSON.parse(projectMonthComparison(JSON.stringify(input), plan)).result;
    expect(result._meta.lucy.periodComparison).toEqual({ status: "unavailable", reason: "carrier_mismatch" });
  });

  it("does not calculate for failures, missing verifiability, or unrelated tools", () => {
    const wire = projected();
    for (const input of ["invalid", '{"error":{}}', wire.replace('"result":{', '"result":{"isError":true,'),
      wire.replaceAll("answer_verifiability", "missing"), wire.replace("lucy_query", "lucy_read_source")]) {
      expect(projectMonthComparison(input, plan)).toBe(input);
    }
  });
});
