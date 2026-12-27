import test from "node:test";
import assert from "node:assert/strict";
import { checkAnswer } from "../lib/mip-demo-answer.mjs";

const returnsTruth = (value) => ({ returns: [{ returned: "是", total_sales: value }] });
const returns = (answer, value) => checkAnswer(1, answer, "path", returnsTruth(value));

test("neutral 销售总额 column carries returned sales in explicit split rows", () => {
  const split = (value) => `| 类别 | 销售总额 |\n| 退货订单（returned = 是） | ${value} |\n| 非退货订单 | 0 |`;
  assert.equal(returns(split(12000), 12000).status, "ok");
  assert.equal(returns(split(13000), 12000).status, "wrong");
});

test("return-record and 涉退 split labels are recognized under category headers", () => {
  assert.equal(returns("| 分类 | 销售总额 |\n| 有退货记录 | 12000 |\n| 无退货记录 | 0 |", 12000).status, "ok");
  assert.equal(returns("| 类别 | 销售总额 |\n| 涉退 | 12000 |\n| 未涉退 | 0 |", 12000).status, "ok");
  assert.equal(returns("| 分类 | 销售总额 |\n| 有退货记录 | 13000 |\n| 无退货记录 | 0 |", 12000).status, "wrong");
});

test("vertical neutral 销售总额 column accepts returned sales and conflicts fail", () => {
  assert.equal(returns("| 项目 | 销售总额 |\n| 退货销售额 | 12000 |", 12000).status, "ok");
  assert.equal(returns("| 项目 | 销售总额 |\n| 退货销售额 | 13000 |", 12000).status, "wrong");
});

test("full-sales, all-order and net-sales columns remain excluded", () => {
  for (const header of ["全量销售额", "全部订单销售额", "净销售额"]) {
    assert.equal(returns(`| 项目 | ${header} |\n| 退货销售额 | 12000 |`, 12000).status, "wrong", header);
  }
});

test("记录数 and 合计 rows stay isolated from the return split", () => {
  assert.equal(returns("| 类别 | 销售总额 | 记录数 |\n| 退货订单（returned = 是） | 12000 | 3 |\n| 非退货订单 | 0 | 0 |", 12000).status, "ok");
  assert.equal(returns("| 类别 | 销售总额 |\n| 退货订单（returned = 是） | 12000 |\n| 合计 | 12000 |", 12000).status, "ok");
  assert.notEqual(returns("| 类别 | 销售总额 |\n| 退货合计 | 12000 |", 12000).status, "ok");
  assert.notEqual(returns("| 类别 | 销售总额 |\n| 合计 | 12000 |", 12000).status, "ok");
});
