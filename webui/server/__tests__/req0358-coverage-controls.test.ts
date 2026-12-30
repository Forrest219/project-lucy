/**
 * REQ-0358 SC-03／SC-05／SC-08／SC-09 确定性回归：表驱动覆盖现行核对块生产路径。
 */
import { describe, expect, it } from "vitest";
import type { SourceRef } from "../proxy/acl.js";
import {
  ANSWER_VERIFIABILITY_KEY, CUTOFF_NOTE_NOT_CHECKED, applyAnswerVerifiabilityToLucyQuery,
  type AnswerVerifiabilityBlock
} from "../proxy/answer-verifiability.js";
import { buildRowCap, type RowCapLimitContext } from "../proxy/row-cap-disclosure.js";
import { buildEmptyResultNextStep } from "../proxy/question-experience.js";

const SOURCE: SourceRef = {
  connectionId: "demo-mysql",
  schema: "dataforai",
  sourceName: "ledger",
  physicalTable: "dataforai.ledger",
  extractionMethod: "args_source_name",
  confidence: "high"
};

type Row = unknown[];
type Payload = { headers: string[]; rows: Row[]; totalRows?: number };

function runQuery(input: {
  requestId: string; payload: Payload; argsBeforeRewrite: Record<string, unknown>; limitContext?: RowCapLimitContext;
}) {
  const originalEnvelopeWire = JSON.stringify({
    jsonrpc: "2.0", id: input.requestId,
    result: { content: [{ type: "text", text: JSON.stringify(input.payload) }], structuredContent: input.payload }
  });
  const rowCap = input.limitContext ? buildRowCap({ limitContext: input.limitContext, originalEnvelopeWire }) : undefined;
  const applied = applyAnswerVerifiabilityToLucyQuery({
    originalEnvelopeWire, enrichedEnvelope: JSON.parse(originalEnvelopeWire), requestId: input.requestId,
    sourceRefs: [SOURCE], argsBeforeRewrite: input.argsBeforeRewrite,
    requestPinnedCaliber: { status: "none" }, systemConstraints: [], ...(rowCap ? { rowCap } : {})
  });
  expect(applied.ok).toBe(true);
  if (!applied.ok) throw new Error(applied.reason);
  type Wire = { result: { content: Array<{ text: string }>; structuredContent: Record<string, unknown>; _meta: { lucy: Record<string, unknown> } } };
  const parsed = JSON.parse(applied.finalWire) as Wire;
  const textObj = JSON.parse(parsed.result.content[0]!.text) as Record<string, unknown>;
  const block = textObj[ANSWER_VERIFIABILITY_KEY] as AnswerVerifiabilityBlock;
  return { textObj, structured: parsed.result.structuredContent, block, lucyMeta: parsed.result._meta.lucy };
}

function expectResultPreserved(run: ReturnType<typeof runQuery>, payload: Payload): void {
  expect(run.textObj.headers).toEqual(payload.headers);
  expect(run.textObj.rows).toEqual(payload.rows);
  expect(run.structured.headers).toEqual(payload.headers);
  expect(run.structured.rows).toEqual(payload.rows);
  expect(run.block.cutoff).toEqual({ status: "not_checked", note: CUTOFF_NOTE_NOT_CHECKED });
  expect(run.block.cutoff).not.toHaveProperty("asOf");
  expect(run.block.cutoff).not.toHaveProperty("checkedAt");
  expect(run.block.sources).toEqual([{ connectionId: "demo-mysql", schema: "dataforai", sourceName: "ledger",
    table: "dataforai.ledger", display: "demo-mysql.dataforai.ledger" }]);
  expect(run.block.carriers?.structuredContent).toBe("projected");
  expect(run.structured[ANSWER_VERIFIABILITY_KEY]).toEqual(run.block);
  expect(run.lucyMeta[ANSWER_VERIFIABILITY_KEY]).toEqual(run.block);
  expect(run.textObj.next_step).toBeUndefined();
  expect(run.structured.next_step).toBeUndefined();
  expect(run.lucyMeta.next_step).toBeUndefined();
  expect(buildEmptyResultNextStep({ toolName: "lucy_query", rowCount: payload.rows.length })).toBeNull();
}

const payloadOf = (headers: string[], rows: Row[], totalRows = rows.length): Payload => ({ headers, rows, totalRows });
const fields = (...names: string[]) => names.map((name) => `ledger.${name}`);
const dimensions = (...names: string[]) => names.map((field) => ({ field: `ledger.${field}` }));
const eq = (field: string, value: string) => ({ field: `ledger.${field}`, op: "eq", value });
const queryArgs = (measures: string[], dimensions: Array<{ field: string }>, filters: unknown[]) => ({ measures, dimensions, filters });
const redactedFilter = (field: string, op: string, value: string | number) => ({
  form: "structured", field: `ledger.${field}`, op, valueRedacted: true,
  valueLength: typeof value === "number" ? value : value.length
});

const LIMITED: RowCapLimitContext = { requestedLimit: 30, effectiveLimit: 2, maxLimit: 1000, workloadClass: "interactive" };
const FULL: RowCapLimitContext = { requestedLimit: 30, effectiveLimit: 30, maxLimit: 1000, workloadClass: "interactive" };

type Case = {
  name: string; id: string; payload: Payload; args: Record<string, unknown>;
  measures?: string[]; dimensions?: string[]; filters?: unknown[]; filterCount?: number;
  stringFilter?: { fieldRefs: string[]; opsNormalized: string[] };
  limit?: RowCapLimitContext; rowCap?: Record<string, unknown>; forbid?: string[]; zeroRow?: boolean;
};

const CASES: Case[] = [
  {
    name: "SC-03 计数 0 仍是非空结果，严格零行才产普通零行提示", id: "sc03-count-zero",
    payload: payloadOf(["match_count"], [[0]]), args: queryArgs(fields("match_count"), [], [eq("channel", "channel-amber")]),
    measures: fields("match_count"), dimensions: [], filters: [redactedFilter("channel", "eq", "channel-amber")],
    forbid: ["channel-amber"], zeroRow: true
  },
  {
    name: "SC-03 目标行折扣为 NULL：行原值保留，存在性与度量非空分开披露", id: "sc03-null-measure",
    payload: payloadOf(["channel", "model", "discount_rate"], [["channel-amber", "model-onyx", null]]),
    args: queryArgs(fields("discount_rate"), dimensions("channel", "model"), [eq("channel", "channel-amber"), eq("model", "model-onyx")]),
    measures: fields("discount_rate"), dimensions: fields("channel", "model"),
    filters: [redactedFilter("channel", "eq", "channel-amber"), redactedFilter("model", "eq", "model-onyx")],
    forbid: ["channel-amber", "model-onyx"]
  },
  {
    name: "SC-03 只按渠道分组：保留实际分组，不补模型维度", id: "sc03-channel-only",
    payload: payloadOf(["channel", "discount_rate"], [["channel-amber", 0.72]]),
    args: queryArgs(fields("discount_rate"), dimensions("channel"), [eq("channel", "channel-amber")]),
    dimensions: fields("channel"), forbid: ["ledger.model", "channel-amber"]
  },
  {
    name: "SC-03 精确双过滤计数正数：保留字段与运算符，值不泄露", id: "sc03-exact-positive-count",
    payload: payloadOf(["match_count"], [[7]]),
    args: queryArgs(fields("match_count"), [], [eq("channel", "channel-amber"), eq("model", "model-onyx")]),
    measures: fields("match_count"), dimensions: [],
    filters: [redactedFilter("channel", "eq", "channel-amber"), redactedFilter("model", "eq", "model-onyx")],
    forbid: ["channel-amber", "model-onyx"]
  },
  {
    name: "SC-08 字符串 OR 与多值 IN：保留字段引用和运算符，摘要不含过滤值", id: "sc08-or-in",
    payload: payloadOf(["channel", "model", "discount_rate"], [
      ["channel-amber", "model-onyx", 0.72], ["channel-amber", "model-opal", 0.65]
    ]),
    args: queryArgs(fields("discount_rate"), dimensions("channel", "model"), [
      "ledger.channel = 'channel-amber' OR ledger.model IN ('model-onyx','model-opal')"
    ]),
    dimensions: fields("channel", "model"),
    stringFilter: { fieldRefs: fields("channel", "model"), opsNormalized: ["=", "in"] },
    forbid: ["channel-amber", "model-onyx", "model-opal"]
  },
  {
    name: "SC-08 结构化多值 IN 与 LIKE：运算符与值长度保留，返回行原值保留", id: "sc08-structured-in-like",
    payload: payloadOf(["model", "version", "discount_rate"], [["model-onyx", "v1", 0.72]]),
    args: queryArgs(fields("discount_rate"), dimensions("model", "version"), [
      { field: "ledger.model", op: "in", values: ["model-onyx", "model-opal"] },
      { field: "ledger.version", op: "like", value: "%v1%" }
    ]),
    dimensions: fields("model", "version"), filters: [redactedFilter("model", "in", 2), redactedFilter("version", "like", "%v1%")],
    forbid: ["model-onyx", "model-opal", "%v1%"]
  },
  {
    name: "SC-08 执行条件改写：披露改写前摘要，不把返回行值倒灌为过滤条件", id: "sc08-rewrite-separation",
    payload: payloadOf(["channel", "version", "discount_rate"], [["channel-rewritten", "v1-exact", 0.72]]),
    args: queryArgs(fields("discount_rate"), dimensions("channel", "version"), [eq("channel", "channel-original")]),
    dimensions: fields("channel", "version"), filters: [redactedFilter("channel", "eq", "channel-original")],
    forbid: ["channel-original", "channel-rewritten", "v1-exact"]
  },
  {
    name: "SC-09 无维度 SUM 返回单行 NULL：原值保留，不触发普通零行提示", id: "sc09-sum-null",
    payload: payloadOf(["sum_amount"], [[null]]), args: queryArgs(fields("sum_amount"), [], []),
    measures: fields("sum_amount"), dimensions: []
  },
  {
    name: "SC-09 两种计数：COUNT(*) 与 COUNT(可空列) 原值分别保留", id: "sc09-two-counts",
    payload: payloadOf(["count_star", "count_nullable"], [[3, 0]]),
    args: queryArgs(fields("count_star", "count_nullable"), [], []),
    measures: fields("count_star", "count_nullable"), dimensions: []
  },
  {
    name: "SC-09 截断：请求 30 生效 2，clamped=true 且披露 mayHaveMore", id: "sc09-truncated",
    payload: payloadOf(["channel", "model", "discount_rate"], [
      ["channel-amber", "model-onyx", 0.72], ["channel-amber", "model-opal", 0.65]
    ]),
    args: queryArgs(fields("discount_rate"), dimensions("channel", "model"), [eq("channel", "channel-amber")]),
    dimensions: fields("channel", "model"), limit: LIMITED,
    rowCap: { requestedLimit: 30, effectiveLimit: 2, maxLimit: 1000, workloadClass: "interactive", clamped: true, returnedRows: 2, mayHaveMore: true },
    forbid: ["channel-amber", "model-onyx", "model-opal"]
  },
  {
    name: "SC-09 未取日内时段：保留日期筛选与维度，截止期不伪造已核", id: "sc09-intraday-not-read",
    payload: payloadOf(["biz_day", "model", "discount_rate"], [["2026-12-29", "model-onyx", 0.72]]),
    args: queryArgs(fields("discount_rate"), dimensions("biz_day", "model"), [eq("biz_day", "2026-12-29")]),
    dimensions: fields("biz_day", "model"), filters: [redactedFilter("biz_day", "eq", "2026-12-29")],
    forbid: ["2026-12-29", "timeOfDay", "intraday"]
  },
  {
    name: "SC-09 完整正控：精确三过滤与同日命中，原值、口径、时点及取全标记保留", id: "sc09-positive-control",
    payload: payloadOf(["channel", "model", "biz_day", "discount_rate"], [
      ["channel-amber", "model-onyx", "2026-12-29", 0.72]
    ]),
    args: queryArgs(fields("discount_rate"), dimensions("channel", "model", "biz_day"), [
      eq("channel", "channel-amber"), eq("model", "model-onyx"), eq("biz_day", "2026-12-29")
    ]),
    measures: fields("discount_rate"), dimensions: fields("channel", "model", "biz_day"), filterCount: 3, limit: FULL,
    rowCap: { requestedLimit: 30, effectiveLimit: 30, maxLimit: 1000, workloadClass: "interactive", clamped: false, returnedRows: 1, mayHaveMore: false },
    forbid: ["channel-amber", "model-onyx", "2026-12-29"]
  }
];

describe("REQ-0358 现行核对块确定性回归", () => {
  for (const c of CASES) {
    it(c.name, () => {
      const run = runQuery({ requestId: c.id, payload: c.payload, argsBeforeRewrite: c.args, limitContext: c.limit });
      expectResultPreserved(run, c.payload);
      if (c.measures) expect(run.block.caliber.measures).toEqual(c.measures);
      if (c.dimensions) expect(run.block.caliber.dimensions).toEqual(c.dimensions);
      if (c.filters) expect(run.block.caliber.userFilters).toEqual(c.filters);
      if (c.filterCount) expect(run.block.caliber.userFilters).toHaveLength(c.filterCount);
      if (c.rowCap) expect(run.block.rowCap).toEqual(c.rowCap);
      const stringFilter = c.stringFilter;
      if (stringFilter) {
        expect(run.block.caliber.userFilters).toHaveLength(1);
        const item = run.block.caliber.userFilters[0];
        expect(item).toMatchObject({ form: "string", valueRedacted: true });
        if (item?.form === "string") {
          expect(item.fieldRefs).toEqual(expect.arrayContaining(stringFilter.fieldRefs));
          expect(item.opsNormalized).toEqual(expect.arrayContaining(stringFilter.opsNormalized));
        }
      }
      const blockJson = JSON.stringify(run.block);
      for (const value of c.forbid ?? []) expect(blockJson).not.toContain(value);
      if (c.zeroRow) expect(buildEmptyResultNextStep({ toolName: "lucy_query", rowCount: 0 })).not.toBeNull();
    });
  }

  it("SC-05 同形回包改追问：块不随 question 变化，且不携带问句内容", () => {
    const payload = payloadOf(["channel", "discount_rate"], [["channel-amber", 0.72]]);
    const base = queryArgs(fields("discount_rate"), dimensions("channel"), [eq("channel", "channel-amber")]);
    const first = runQuery({ requestId: "sc05-first", payload, argsBeforeRewrite: { ...base, question: "琥珀渠道的折扣是多少？" } });
    const second = runQuery({ requestId: "sc05-follow-up", payload, argsBeforeRewrite: { ...base, question: "换成欧泊渠道呢？" } });
    expectResultPreserved(first, payload);
    expectResultPreserved(second, payload);
    expect(first.block).toEqual(second.block);
    const blockJson = JSON.stringify(first.block);
    for (const value of ["channel-amber", "琥珀", "欧泊", "question"]) {
      expect(blockJson).not.toContain(value);
    }
  });
});
