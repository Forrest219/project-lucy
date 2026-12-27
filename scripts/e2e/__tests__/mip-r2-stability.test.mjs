import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { checkAnswer } from "../lib/mip-demo-answer.mjs";

const checkReturns = (answer, truth) => checkAnswer(1, answer, "path", truth);
const truth = {
  returns: [
    { returned: "是", total_sales: 200 },
    { returned: "否", total_sales: 800 }
  ]
};

describe("mip returns checker r2 stability", () => {
  it("ignores percentage and other derived-metric rows in a mapped table", () => {
    const answer = [
      "| 指标 | 销售额 | 订单数 |",
      "| 已退货订单 | 200 | 10 |",
      "| 未退货订单 | 800 | 40 |",
      "| 退货订单占比 | 25% | 10 |"
    ].join("\n");
    assert.equal(checkReturns(answer, truth).status, "ok");
  });

  it("does not treat 同比/利润 rows as conflicting returned amounts", () => {
    const answer = [
      "| 指标 | 退货销售额 |",
      "| 已退货订单 | 200 |",
      "| 退货销售额同比 | 12 |",
      "| 退货利润 | -50 |"
    ].join("\n");
    assert.equal(checkReturns(answer, truth).status, "ok");
  });

  it("only lets real amount values prove returns in a vertical table", () => {
    const answer = [
      "| 项目 | 数值 |",
      "| 退货销售额 | 200 |",
      "| 退货订单占比 | 25% |",
      "| 退货记录数 | 12 |",
      "| 退货日志 | 30 条 |",
      "| 退货利润 | -50 |",
      "| 退货销售额同比 | 12% |"
    ].join("\n");
    assert.equal(checkReturns(answer, truth).status, "ok");
  });

  it("never treats a 退货订单占比 row as returned sales via rowStatus fallback", () => {
    const mapped = [
      "| 指标 | 销售额 | 订单数 |",
      "| 退货订单占比 | 25% | 10 |"
    ].join("\n");
    assert.notEqual(checkReturns(mapped, truth).status, "ok");
    const vertical = ["| 项目 | 数值 |", "| 退货订单占比 | 25% |"].join("\n");
    assert.notEqual(checkReturns(vertical, truth).status, "ok");
  });

  it("accepts 其中：已退货订单 / 其中：未退货订单 rows in a 分类 table", () => {
    const answer = [
      "| 分类 | 销售额 | 订单数 |",
      "| 合计 | 1000 | 50 |",
      "| 其中：已退货订单 | 200 | 10 |",
      "| 其中：未退货订单 | 800 | 40 |",
      "| A类 | 300 | 15 |"
    ].join("\n");
    assert.equal(checkReturns(answer, truth).status, "ok");
  });

  it("rejects an explicit main-table amount that contradicts the truth", () => {
    const answer = [
      "| 分类 | 销售额 | 订单数 |",
      "| 合计 | 1000 | 50 |",
      "| 其中：已退货订单 | 260 | 10 |",
      "| 其中：未退货订单 | 740 | 40 |"
    ].join("\n");
    const result = checkReturns(answer, truth);
    assert.equal(result.status, "wrong");
    assert.equal(result.reason, "answer_value_mismatch");
  });

  it("accepts 是（退货订单）/ 否（未退货） under a returned dimension column", () => {
    const answer = [
      "| 维度（superstore_returns.returned） | 销售额 |",
      "| 是（退货订单） | 200 |",
      "| 否（未退货） | 800 |"
    ].join("\n");
    assert.equal(checkReturns(answer, truth).status, "ok");
  });

  it("keeps per-column amount units for the returned dimension table", () => {
    const okAnswer = [
      "| 维度（superstore_returns.returned） | 销售额（万元） |",
      "| 是（退货订单） | 0.02 |",
      "| 否（未退货） | 0.08 |"
    ].join("\n");
    assert.equal(checkReturns(okAnswer, truth).status, "ok");
    const badAnswer = [
      "| 维度（superstore_returns.returned） | 销售额（万元） |",
      "| 是（退货订单） | 0.03 |",
      "| 否（未退货） | 0.07 |"
    ].join("\n");
    assert.equal(checkReturns(badAnswer, truth).status, "wrong");
  });

  it("keeps non-return columns excluded and scales the returned column", () => {
    const answer = [
      "| 指标 | 未退货销售额 | 退货销售额（万元） |",
      "| 合计 | 800 | 0.02 |"
    ].join("\n");
    assert.equal(checkReturns(answer, truth).status, "ok");
  });

  it("does not infer the full return total from detail-only auxiliary tables", () => {
    const productDetail = [
      "| 产品分类 | 销售额 |",
      "| A | 300 |",
      "| B | 700 |"
    ].join("\n");
    assert.notEqual(checkReturns(productDetail, truth).status, "ok");
    const customerDetail = [
      "| 客户 | 销售额 | 订单数 |",
      "| 其中：已退货订单 | 200 | 10 |",
      "| 其中：未退货订单 | 800 | 40 |"
    ].join("\n");
    assert.notEqual(checkReturns(customerDetail, truth).status, "ok");
  });

  it("ignores auxiliary detail tables when an explicit main table exists", () => {
    const answer = [
      "| 分类 | 销售额 | 订单数 |",
      "| 合计 | 1000 | 50 |",
      "| 其中：已退货订单 | 200 | 10 |",
      "| 其中：未退货订单 | 800 | 40 |",
      "",
      "| 产品分类 | 销售额 |",
      "| A | 300 |"
    ].join("\n");
    assert.equal(checkReturns(answer, truth).status, "ok");
  });

  it("still rejects conflicting explicit same-metric amounts", () => {
    const sameTable = [
      "| 指标 | 退货销售额 |",
      "| 已退货订单 | 200 |",
      "| 退货订单 | 260 |",
      "| 退货订单占比 | 20% |"
    ].join("\n");
    assert.equal(checkReturns(sameTable, truth).status, "wrong");
    const twoTables = [
      "| 分类 | 销售额 | 订单数 |",
      "| 其中：已退货订单 | 200 | 10 |",
      "| 其中：未退货订单 | 800 | 40 |",
      "",
      "| 指标 | 退货销售额 |",
      "| 已退货订单 | 260 |"
    ].join("\n");
    assert.equal(checkReturns(twoTables, truth).status, "wrong");
  });
});
