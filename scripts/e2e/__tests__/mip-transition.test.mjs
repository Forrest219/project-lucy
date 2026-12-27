/**
 * Month-sales "from A to B" comparison sentences: baseline and target months bind
 * to the two operands by their roles, order counts are ignored, and wrong
 * baseline/target values (including reversed operands) must be rejected.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { checkAnswer } from "../lib/mip-demo-answer.mjs";
import { buildAgentTruth } from "../lib/mcp-inquiry-performance-agent-oracle.mjs";
import { loadDemoReference } from "../lib/mcp-inquiry-performance-demo-oracle.mjs";

const truth = buildAgentTruth(loadDemoReference());
const nov = truth.months["2025-11"].total_sales;
const dec = truth.months["2025-12"].total_sales;
const amount = (v, decimals = 2) =>
  Number(v).toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
const raw = (v) => String(Number(v));
const expect = (turn, answer, expected, reason) => {
  const res = checkAnswer(turn, answer, "mom", truth);
  assert.equal(res.status, expected, `${JSON.stringify(answer)} -> ${JSON.stringify(res)}`);
  if (reason) assert.equal(res.reason, reason);
};

describe("month sales transition sentences", () => {
  test("baseline-to-target sentence after prior correct lines passes", () => {
    const answer = `2025 年 12 月订单销售额为 ${amount(dec)}（原始值 ${raw(dec)}），共 22 笔订单。与 11 月相比，销售额下降约 32%（从 ${amount(nov)} 降至 ${amount(dec)}），订单数从 27 降至 22。`;
    expect(1, answer, "ok");
  });

  test("comparison sentence can be the only line naming the baseline month", () => {
    expect(1, `与 11 月相比，销售额从 ${amount(nov)} 降至 ${amount(dec)}，订单数从 27 降至 22。`, "ok");
    expect(1, `2025 年 12 月销售额 ${amount(dec)}，较 2025 年 11 月下降约 32%，从 ${amount(nov)} 降至 ${amount(dec)}。`, "ok");
    expect(1, `12 月销售额从 11 月的 ${amount(nov)} 降至 ${amount(dec)}。`, "ok");
  });

  test("order counts are ignored regardless of their values", () => {
    expect(1, `与 11 月相比，销售额从 ${amount(nov)} 降至 ${amount(dec)}，订单数从 99 降至 88。`, "ok");
    expect(0, `2025 年 11 月销售额为 ${amount(nov)}，订单数 27。`, "ok");
  });

  test("wrong baseline value is rejected", () => {
    const answer = `2025 年 12 月订单销售额为 ${amount(dec)}。与 11 月相比，销售额从 ${amount(nov + 100)} 降至 ${amount(dec)}。`;
    expect(1, answer, "wrong", "answer_value_mismatch");
  });

  test("wrong target value is rejected", () => {
    const answer = `2025 年 12 月订单销售额为 ${amount(dec)}。与 11 月相比，销售额从 ${amount(nov)} 降至 ${amount(dec + 100)}。`;
    expect(1, answer, "wrong", "answer_value_mismatch");
  });

  test("reversed operands are rejected", () => {
    expect(1, `与 11 月相比，销售额从 ${amount(dec)} 降至 ${amount(nov)}。`, "wrong", "answer_value_mismatch");
    expect(1, `12 月销售额从 ${amount(dec)} 降至 ${amount(nov)}。`, "wrong", "answer_value_mismatch");
  });

  test("wrong baseline month is rejected", () => {
    expect(1, `2025 年 12 月销售额为 ${amount(dec)}。与 12 月相比，销售额从 ${amount(nov)} 降至 ${amount(dec)}。`, "wrong", "answer_value_mismatch");
    expect(1, `2025 年 12 月销售额为 ${amount(dec)}。与 10 月相比，销售额从 ${amount(nov)} 降至 ${amount(dec)}。`, "wrong", "answer_value_mismatch");
  });

  test("the November turn binds the reversed baseline/target the same way", () => {
    expect(0, `与 12 月相比，销售额从 ${amount(dec)} 降至 ${amount(nov)}。`, "ok");
    expect(0, `与 12 月相比，销售额从 ${amount(dec)} 降至 ${amount(dec + 100)}。`, "wrong", "answer_value_mismatch");
  });
});
