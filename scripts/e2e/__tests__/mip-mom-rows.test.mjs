/**
 * Regression tests for mom month-first tables that report the period-over-period
 * change in dedicated rows (差额 / 环比) under the sales column.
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
const absDelta = Math.abs(delta);
const absPct = (Math.abs(delta / nov) * 100).toFixed(1);
const money = (v) => Math.abs(v).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const dirSign = delta < 0 ? "−" : "+";
const oppositeSign = delta < 0 ? "+" : "−";
const signedAmount = `${dirSign}${money(delta)}`;
const signedPct = `${dirSign}${absPct}%`;
const wrongAmount = `${dirSign}${money(absDelta + 1000)}`;
const wrongPct = `${dirSign}${(Number(absPct) + 5).toFixed(1)}%`;

const table = (changeRows) => [
  "| 月份 | 订单销售额（total_sales） |",
  "|---|---:|",
  `| 2025-11 | ${money(nov)} |`,
  `| 2025-12 | ${money(dec)} |`,
  ...changeRows
].join("\n");

const status = (answer, expected, reason) => {
  const res = checkAnswer(2, answer, "mom", truth);
  assert.equal(res.status, expected, `${JSON.stringify(answer)} -> ${JSON.stringify(res)}`);
  assert.match(res.reason, /^[a-z_]+$/);
  if (reason) assert.equal(res.reason, reason);
  return res;
};

describe("mom month-first change rows", () => {
  test("accepts 差额 and 环比 rows under the sales column", () => {
    const answer = table([
      `| **差额** | **${signedAmount}** |`,
      `| **环比** | **${signedPct}** |`
    ]);
    status(answer, "ok");
  });

  test("accepts a 差额 row alone with signed amount", () => {
    status(table([`| 差额 | ${signedAmount} |`]), "ok");
  });

  test("accepts a 环比 row alone with signed percentage", () => {
    status(table([`| 环比 | ${signedPct} |`]), "ok");
  });

  test("accepts a 变化 row that carries both amount and percentage", () => {
    status(table([`| 变化 | ${signedAmount}（${signedPct}） |`]), "ok");
  });

  test("rejects a wrong direction in 环比 or 差额", () => {
    status(table([`| 环比 | ${oppositeSign}${absPct}% |`]), "wrong", "mom_direction_mismatch");
    status(table([`| 差额 | ${oppositeSign}${money(delta)} |`]), "wrong", "mom_direction_mismatch");
  });

  test("rejects a 环比 without an explicit direction sign", () => {
    status(table([`| 环比 | ${absPct}% |`]), "wrong", "mom_direction_missing");
  });

  test("rejects a contradictory amount when 环比 is also present", () => {
    const answer = table([
      `| 差额 | ${wrongAmount} |`,
      `| 环比 | ${signedPct} |`
    ]);
    status(answer, "wrong", "mom_magnitude_mismatch");
  });

  test("rejects a contradictory percentage when 差额 is also present", () => {
    const answer = table([
      `| 差额 | ${signedAmount} |`,
      `| 环比 | ${wrongPct} |`
    ]);
    status(answer, "wrong", "mom_magnitude_mismatch");
  });

  test("rejects conflicting directions between 差额 and 环比 rows", () => {
    const answer = table([
      `| 差额 | ${signedAmount} |`,
      `| 环比 | ${oppositeSign}${absPct}% |`
    ]);
    status(answer, "wrong", "mom_direction_mismatch");
  });

  test("rejects change values placed in a non-sales column", () => {
    const answer = [
      "| 月份 | 订单销售额（total_sales） | 订单数 |",
      "|---|---:|---:|",
      `| 2025-11 | ${money(nov)} | 1200 |`,
      `| 2025-12 | ${money(dec)} | 1000 |`,
      `| 差额 |  | ${signedAmount} |`,
      `| 环比 |  | ${signedPct} |`
    ].join("\n");
    status(answer, "wrong", "mom_direction_missing");
  });

  test("rejects a table whose only numeric column is not sales", () => {
    const answer = [
      "| 月份 | 订单数 |",
      "|---|---:|",
      "| 2025-11 | 1200 |",
      "| 2025-12 | 1000 |",
      `| 差额 | ${signedAmount} |`,
      `| 环比 | ${signedPct} |`
    ].join("\n");
    status(answer, "wrong", "mom_direction_missing");
  });

  for (const label of ["均值", "订单数", "利润率", "日期"]) {
    test(`does not accept change rows labelled ${label}`, () => {
      const answer = table([`| ${label} | ${signedAmount}（${signedPct}） |`]);
      status(answer, "wrong", "mom_direction_missing");
    });
  }

  test("ignores change-like rows from a different table", () => {
    const answer = [
      table([]),
      "",
      "| 月份 | 订单数 |",
      "|---|---:|",
      `| 差额 | ${signedAmount} |`,
      `| 环比 | ${signedPct} |`
    ].join("\n");
    status(answer, "wrong", "mom_direction_missing");
  });
});
