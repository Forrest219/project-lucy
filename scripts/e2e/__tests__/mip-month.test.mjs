/**
 * Month-sales answer checks: month labels must bind to the sales amount they
 * actually describe. Percentages, deltas, order counts, SQL dates and notes
 * must never be mistaken for another month's sales total.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { checkAnswer } from "../lib/mip-demo-answer.mjs";
import { buildAgentTruth } from "../lib/mcp-inquiry-performance-agent-oracle.mjs";
import { loadDemoReference } from "../lib/mcp-inquiry-performance-demo-oracle.mjs";

const truth = buildAgentTruth(loadDemoReference());
const nov = truth.months["2025-11"].total_sales;
const dec = truth.months["2025-12"].total_sales;
const delta = dec - nov;
const pct = Math.abs((delta / nov) * 100).toFixed(1);
const cmpWord = delta < 0 ? "下降" : "增长";
const sign = delta < 0 ? "−" : "";
const amount = (v, decimals = 2) =>
  Number(v).toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
const raw = (v) => String(Number(v));
const expect = (turn, answer, expected, reason) => {
  const res = checkAnswer(turn, answer, "mom", truth);
  assert.equal(res.status, expected, `${JSON.stringify(answer)} -> ${JSON.stringify(res)}`);
  if (reason) assert.equal(res.reason, reason);
};

describe("month binding regressions", () => {
  const prose = `2025 年 12 月订单销售额为 ${amount(dec)}（原始值 ${raw(dec)}），共22笔订单。把2025年12月与2025年11月对比，销售额环比${cmpWord}${pct}%（${sign}${amount(Math.abs(delta))}），订单数由27笔变22笔。`;

  test("prose comparison does not use delta or order counts as the other month's sales", () => {
    expect(1, prose, "ok");
    expect(0, prose, "wrong");
  });

  const header = ["| 指标 | 2025-11 | 2025-12 | 环比 |", "|---|---|---|---|"];
  const salesRow = (novCell, decCell) =>
    `| 销售总额 | ${novCell} | ${decCell} | ${sign}${pct}%（${sign}${amount(Math.abs(delta))}） |`;
  const countRow = "| 订单数 | 27 | 22 | −18.5% |";
  const table = (novCell, decCell) => [...header, salesRow(novCell, decCell), countRow].join("\n");

  test("table header binds sales cells to their month columns", () => {
    const good = table(amount(nov), amount(dec));
    expect(0, good, "ok");
    expect(1, good, "ok");
    const swapped = table(amount(dec), amount(nov));
    expect(0, swapped, "wrong", "answer_value_mismatch");
    expect(1, swapped, "wrong", "answer_value_mismatch");
    const wrongDec = table(amount(nov), amount(dec + 1000));
    expect(1, wrongDec, "wrong", "answer_value_mismatch");
  });

  test("explicit wrong other-month sales is still rejected", () => {
    const badOther = `2025 年 12 月销售额为 ${amount(dec)}，2025年11月销售额为 ${amount(nov + 1000)}。`;
    expect(1, badOther, "wrong", "answer_value_mismatch");
  });

  test("order counts, SQL dates and notes are not treated as other-month sales", () => {
    const withCount = `2025 年 12 月销售额为 ${amount(dec)}。\n2025 年 11 月订单数 27。`;
    expect(1, withCount, "ok");
    const withSql = `2025 年 12 月销售额为 ${amount(dec)}。\n\`\`\`sql\nselect sum(total_sales) from orders where sale_date between '2025-11-01' and '2025-11-30' limit 100;\n\`\`\``;
    expect(1, withSql, "ok");
    const withNote = `2025 年 12 月销售额为 ${amount(dec)}。\n数据来源：2025-11-01 至 2025-11-30，共 100 条明细。`;
    expect(1, withNote, "ok");
  });

  test("filter clauses, is_deleted = 0 and cutoff lines are not sales evidence", () => {
    const exampleDec = `2025 年 12 月订单销售额为 24,344.77（原始值 24344.7728），共 22 笔订单。把 2025 年 12 月与 2025 年 11 月对比：销售额环比下降 32.1%（−11,505.42），订单数由 27 笔变为 22 笔。\n- 过滤条件：order_date >= '2025-12-01' AND order_date < '2026-01-01'，沿用 11 月的口径\n- 数据截止期：未校验。`;
    expect(1, exampleDec, "ok");
    const exampleNov = `2025 年 11 月的销售额为 35,850.19（折扣后实收金额，共 27 笔订单）。\n- 筛选条件：订单日期（order_date）从 2025-11-01 起，到 2025-12-01 前（不含 12 月 1 日），只统计未标记为逻辑删除的记录（is_deleted = 0）`;
    expect(0, exampleNov, "ok");
    const embeddedFilter = `2025 年 12 月销售额为 ${amount(dec)}，筛选条件：is_deleted = 0，数据截止期：未校验。`;
    expect(1, embeddedFilter, "ok");
    const cutoffMonth = `2025 年 11 月销售额为 ${amount(nov)}。\n数据截止期：不含 12 月 1 日，is_deleted = 0。`;
    expect(0, cutoffMonth, "ok");
  });

  test("row-count diagnostics are not treated as the other month's sales", () => {
    const withRowCount = `12 月订单销售额为 24,344.77。把 12 月与 11 月对比：销售额环比下降 32.1%。\n- 行数：月度明细返回 26 行，rowCap.mayHaveMore = false，结果完整。`;
    expect(1, withRowCount, "ok");
  });

  test("swapped month values are still rejected outside tables", () => {
    expect(0, `2025 年 11 月销售额为 ${amount(dec)}。`, "wrong", "answer_value_mismatch");
    expect(1, `2025 年 12 月销售额为 ${amount(nov)}。`, "wrong", "answer_value_mismatch");
  });
});
