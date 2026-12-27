/**
 * REQ-0331 P1: average columns (单均/日均/平均/客单价…) must never be classified
 * as the sales amount column. A returns table whose header carries both
 * 「销售额」 and 「单均销售额」 must resolve to the real sales column instead of
 * being rejected as ambiguous_metric_column; an answer carrying only the
 * per-order average (or the average mislabelled as sales) must not pass.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { checkAnswer } from "../lib/mip-demo-answer.mjs";

const truth = {
  returns: [
    { region: "east", returned: "是", total_sales: 69672.7362 },
    { region: "east", returned: "否", total_sales: 1389803.3591 }
  ]
};

const judge = (answer) => checkAnswer(1, answer, "path", truth);
const expectStatus = (answer, expected, reason) => {
  const res = judge(answer);
  assert.equal(res.status, expected, `${JSON.stringify(answer)} -> ${JSON.stringify(res)}`);
  assert.match(res.reason, /^[a-z_]+$/);
  if (reason) assert.equal(res.reason, reason);
  return res;
};

const REAL_TABLE = [
  "| 指标 | 销售额 | 订单数 | 单均销售额 |",
  "| --- | --- | --- | --- |",
  "| 已退货 | 69,672.7362 | 60 | 约 1,161.21 |",
  "| 全部有效订单 | 1,459,476.0953 | 1,000 | 约 1,459.48 |",
  "| 差额（未退货） | 约 1,389,803.3591 | 940 | — |"
].join("\n");

describe("per-order average columns in returns tables", () => {
  test("accepts the real table with 销售额 alongside 单均销售额", () => {
    expectStatus(REAL_TABLE, "ok");
  });

  test("classifies 日均/平均/客单价 averages before sales regardless of column order", () => {
    for (const label of ["单均销售额", "日均销售额", "平均销售额", "客单价"]) {
      const table = [
        `| 指标 | ${label} | 销售额 | 订单数 |`,
        "| --- | --- | --- | --- |",
        "| 已退货 | 1,161.21 | 69,672.7362 | 60 |",
        "| 差额（未退货） | 1,459.48 | 1,389,803.3591 | 940 |"
      ].join("\n");
      expectStatus(table, "ok");
    }
  });

  test("rejects a table that has only the per-order average column", () => {
    const onlyAvg = [
      "| 指标 | 单均销售额 | 订单数 |",
      "| --- | --- | --- |",
      "| 已退货 | 约 1,161.21 | 60 |",
      "| 差额（未退货） | 约 1,459.48 | 940 |"
    ].join("\n");
    expectStatus(onlyAvg, "wrong", "returns_answer_missing");

    const onlyAvgSales = [
      "| 指标 | 日均销售额 |",
      "| --- | --- |",
      "| 已退货 | 69,672.7362 |",
      "| 差额（未退货） | 1,389,803.3591 |"
    ].join("\n");
    expectStatus(onlyAvgSales, "wrong", "returns_answer_missing");
  });

  test("rejects the average values mislabelled under the sales column", () => {
    const swapped = [
      "| 指标 | 销售额 | 单均销售额 |",
      "| --- | --- | --- |",
      "| 已退货 | 约 1,161.21 | 69,672.7362 |",
      "| 差额（未退货） | 约 1,459.48 | 1,389,803.3591 |"
    ].join("\n");
    expectStatus(swapped, "wrong", "answer_value_mismatch");
  });
});
