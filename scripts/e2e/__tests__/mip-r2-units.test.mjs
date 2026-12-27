import test from "node:test";
import assert from "node:assert/strict";
import { checkAnswer } from "../lib/mip-demo-answer.mjs";

const returnsTruth = (value) => ({ returns: [{ returned: "是", total_sales: value }] });
const returns = (answer, value) => checkAnswer(1, answer, "path", returnsTruth(value));
const managerTruth = (value) => ({
  managers: [{ returned: "是", total_sales: value, regional_manager: "张三", region: "华东" }],
  managerByRegion: new Map([["华东", "张三"]]),
});
const managerReturns = (answer, value) => checkAnswer(2, answer, "path", managerTruth(value));

test("verticalReturnRow keeps unitless item/value positive", () => {
  assert.equal(returns("| 项目 | 数值 |\n| 涉退销售额 | 12000 |", 12000).status, "ok");
});

test("verticalReturnRow rejects full-sales, non-return and net-sales headers", () => {
  for (const header of ["全量销售额", "非退货销售额", "净销售额"]) {
    const res = returns(`| 项目 | ${header} |\n| 退货销售额 | 12000 |`, 12000);
    assert.equal(res.status, "wrong", header);
  }
});

test("vertical header 万元/亿元 scales once with column precision", () => {
  assert.equal(returns("| 项目 | 数值（万元） |\n| 涉退销售额 | 1.2 |", 12000).status, "ok");
  assert.equal(returns("| 项目 | 数值（万元） |\n| 涉退销售额 | 1.2万元 |", 12000).status, "ok");
  assert.equal(returns("| 项目 | 数值（万元） |\n| 涉退销售额 | 12000 |", 12000).status, "wrong");
  assert.equal(returns("| 项目 | 数值（万元） |\n| 涉退销售额 | 1.23 |", 12300).status, "ok");
  assert.equal(returns("| 项目 | 数值（万元） |\n| 涉退销售额 | 1.23 |", 12400).status, "wrong");
  assert.equal(returns("| 项目 | 数值（亿元） |\n| 涉退销售额 | 0.00012 |", 12000).status, "ok");
});

test("returns table header 万元 scales without double scaling", () => {
  const header = "| 区域 | 已退货销售额（万元） | 未退货销售额（万元） |";
  assert.equal(returns(`${header}\n| 华东 | 1.2 | 0 |`, 12000).status, "ok");
  assert.equal(returns(`${header}\n| 华东 | 1.2万元 | 0 |`, 12000).status, "ok");
  assert.equal(returns(`${header}\n| 华东 | 12000 | 0 |`, 12000).status, "wrong");
});

test("manager returned header 万元/亿元 scales per column", () => {
  assert.equal(managerReturns("| 负责人 | 退货金额（万元） |\n| 张三 | 1.2 |", 12000).status, "ok");
  assert.equal(managerReturns("| 负责人 | 退货金额（万元） |\n| 张三 | 1.2万元 |", 12000).status, "ok");
  assert.equal(managerReturns("| 负责人 | 退货金额（万元） |\n| 张三 | 12000 |", 12000).status, "wrong");
  assert.equal(managerReturns("| 负责人 | 退货金额（亿元） |\n| 张三 | 0.00012 |", 12000).status, "ok");
});

test("count and per-order average units are excluded from amount tokens", () => {
  for (const cell of ["1200笔", "1200单", "1200 单", "1200元/单", "1200元 / 笔"]) {
    assert.equal(returns(`| 项目 | 数值 |\n| 涉退销售额 | ${cell} |`, 1200).status, "wrong", cell);
  }
  assert.equal(returns("| 项目 | 数值 |\n| 涉退销售额 | 1200元 |", 1200).status, "ok");
});
