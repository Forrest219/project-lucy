/**
 * Regression tests for the mom (month-over-month) sales checker.
 * Expected values come from the independent truth fixture, never from
 * hard-coded fixture numbers.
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
const absPct = (Math.abs(delta / nov) * 100).toFixed(1);
const money = (v) => Math.abs(v).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const signed = (v) => `${v < 0 ? "−" : "+"}${money(v)}`;
const signedPct = delta < 0 ? `−${absPct}%` : `+${absPct}%`;
const dirWord = delta < 0 ? "下降" : delta > 0 ? "上升" : "持平";
const oppositeWord = delta < 0 ? "上升" : "下降";

const status = (answer, expected, reason) => {
  const res = checkAnswer(2, answer, "mom", truth);
  assert.equal(res.status, expected, `${JSON.stringify(answer)} -> ${JSON.stringify(res)}`);
  assert.match(res.reason, /^[a-z_]+$/);
  if (reason) assert.equal(res.reason, reason);
  return res;
};

const money4 = (v) => Math.abs(v).toFixed(4).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const signed4 = (v) => `${v < 0 ? "−" : "+"}${money4(v)}`;
const salesRow = `| 销售额（折扣后实收） | ${money(nov)} | ${money(dec)} | **${signed(delta)}（${signedPct}）** |`;
const header = [
  "| 指标 | 2025 年 11 月 | 2025 年 12 月 | 环比变化 |",
  "| --- | --- | --- | --- |"
];
const otherMetrics = [
  "| 利润率 | 12.10% | 15.37% | +3.27 个百分点 |",
  "| 单均销售额 | 100.00 | 83.30 | −16.7% |"
];

describe("mom table path", () => {
  test("binds the sales row and ignores margin, avg order and 口径 notes", () => {
    const answer = [
      ...header,
      salesRow,
      ...otherMetrics,
      "",
      "利润率上升 +3.27 个百分点，单均销售额 −16.7%，口径与上月相同。"
    ].join("\n");
    status(answer, "ok");
  });

  test("uses only the bound sales row, not an unrelated metric row", () => {
    const answer = [
      ...header,
      `| 订单数 | 120 | 100 | −20（−16.7%） |`,
      ...otherMetrics,
      "",
      "口径与上月相同。"
    ].join("\n");
    status(answer, "wrong", "mom_metric_row_missing");
  });

  test("rejects a sales row with wrong direction or wrong magnitude", () => {
    const wrongDir = [
      ...header,
      `| 销售额（折扣后实收） | ${money(nov)} | ${money(dec)} | ${signed(-delta)}（${delta < 0 ? "+" : "−"}${absPct}%） |`
    ].join("\n");
    status(wrongDir, "wrong", "mom_direction_mismatch");
    const wrongMag = [
      ...header,
      `| 销售额（折扣后实收） | ${money(nov)} | ${money(dec)} | ${signed(delta)}（${delta < 0 ? "−" : "+"}${(Number(absPct) + 5).toFixed(1)}%） |`
    ].join("\n");
    status(wrongMag, "wrong", "mom_magnitude_mismatch");
  });

  test("accepts the 销售总额 synonym title with four-decimal delta", () => {
    const answer = [
      ...header,
      `| 销售总额（折后实收） | ${money4(nov)} | ${money4(dec)} | ${signed4(delta)}（${signedPct}） |`,
      ...otherMetrics
    ].join("\n");
    status(answer, "ok");
  });

  test("rejects a wrong 销售总额 row", () => {
    const answer = [
      ...header,
      `| 销售总额（折后实收） | ${money4(nov)} | ${money4(dec)} | ${signed4(delta)}（${delta < 0 ? "−" : "+"}${(Number(absPct) + 5).toFixed(1)}%） |`
    ].join("\n");
    status(answer, "wrong", "mom_magnitude_mismatch");
  });
});

describe("mom month-first table path", () => {
  const monthFirstHeader = ["| 月份 | 销售额 | 环比变化 |", "| --- | --- | --- |"];
  const monthFirstRows = [
    `| 2025-11 | ${money(nov)} | — |`,
    `| 2025-12 | ${money(dec)} | ${signed(delta)}（${signedPct}） |`
  ];

  test("accepts month labels in the first column and change in the last column", () => {
    const answer = [...monthFirstHeader, ...monthFirstRows].join("\n");
    status(answer, "ok");
  });

  test("does not treat the 2025-11 date hyphen as a direction", () => {
    const answer = [
      ...monthFirstHeader,
      `| 2025-11 | ${money(nov)} | — |`,
      `| 2025-12 | ${money(dec)} | +${money(delta)}（${delta < 0 ? "+" : "−"}${absPct}%） |`
    ].join("\n");
    status(answer, "wrong", "mom_direction_mismatch");
  });

  test("rejects a month-first table with wrong magnitude", () => {
    const answer = [
      ...monthFirstHeader,
      `| 2025-11 | ${money(nov)} | — |`,
      `| 2025-12 | ${money(dec)} | ${signed(delta)}（${delta < 0 ? "−" : "+"}${(Number(absPct) + 5).toFixed(1)}%） |`
    ].join("\n");
    status(answer, "wrong", "mom_magnitude_mismatch");
  });

  test("accepts valid prose alongside a month/sales table", () => {
    const answer = [
      `12 月销售额较 11 月${dirWord} ${money(delta)} 元，${delta < 0 ? "降幅" : "增幅"} ${absPct}%。`,
      "| 月份 | 销售额 |",
      "| --- | --- |",
      `| 2025-11 | ${money(nov)} |`,
      `| 2025-12 | ${money(dec)} |`
    ].join("\n");
    status(answer, "ok");
  });

  test("rejects wrong prose direction alongside a month/sales table", () => {
    const answer = [
      `12 月销售额较 11 月${oppositeWord} ${money(delta)} 元，${delta < 0 ? "降幅" : "增幅"} ${absPct}%。`,
      "| 月份 | 销售额 |",
      "| --- | --- |",
      `| 2025-11 | ${money(nov)} |`,
      `| 2025-12 | ${money(dec)} |`
    ].join("\n");
    status(answer, "wrong", "mom_direction_mismatch");
  });
});

describe("mom prose path", () => {
  test("accepts direction plus percentage while excluding 口径 and other metrics", () => {
    const answer = `12 月订单销售额（折扣后实收）环比${dirWord} ${absPct}%。利润率上升 3.27 个百分点，单均销售额下降 16.7%，口径与上月相同。`;
    status(answer, "ok");
  });

  test("accepts the correct amount delta in prose", () => {
    const answer = `12 月订单销售额较 11 月${dirWord} ${money(delta)} 元。口径与上月相同。`;
    status(answer, "ok");
  });

  test("requires magnitude, not just direction", () => {
    status(`12 月订单销售额环比${dirWord}。`, "wrong", "mom_magnitude_missing");
  });

  test("rejects wrong direction and wrong magnitude in prose", () => {
    status(`12 月订单销售额环比${oppositeWord} ${absPct}%。`, "wrong", "mom_direction_mismatch");
    status(`12 月订单销售额环比${dirWord} ${(Number(absPct) + 5).toFixed(1)}%。`, "wrong", "mom_magnitude_mismatch");
  });

  test("口径与上月相同 alone must not turn a decline into flat", () => {
    const answer = `12 月订单销售额环比${dirWord} ${absPct}%，口径与上月相同。`;
    status(answer, "ok");
  });
});
