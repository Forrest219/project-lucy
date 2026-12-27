/**
 * REQ-0331 r3: date-coverage notes such as "12月有订单日覆盖至12-31" must not
 * be read as a negative amount (-31), while genuine negatives, invalid
 * month-days and extra contradictions must still fail.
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
const dirWord = delta < 0 ? "下降" : delta > 0 ? "上升" : "持平";
const oppositeWord = delta < 0 ? "上升" : "下降";
const changeWord = delta < 0 ? "降幅" : "增幅";

const status = (answer, expected, reason) => {
  const res = checkAnswer(2, answer, "mom", truth);
  assert.equal(res.status, expected, `${JSON.stringify(answer)} -> ${JSON.stringify(res)}`);
  if (reason) assert.equal(res.reason, reason);
  return res;
};

describe("mom date-coverage notes", () => {
  test("accepts correct MoM with an unlabeled coverage note", () => {
    status(`12 月订单销售额较 11 月${dirWord} ${money(delta)} 元（${changeWord} ${absPct}%）。12月有订单日覆盖至12-31。`, "ok");
  });

  test("accepts correct MoM with a coverage note in the same sentence", () => {
    status(`12 月订单销售额较 11 月${dirWord} ${money(delta)} 元，其中12月有订单日覆盖至12-31。`, "ok");
  });

  test("accepts correct MoM with a parenthetical coverage note", () => {
    status(`12 月订单销售额较 11 月${dirWord} ${money(delta)} 元（12月有订单日覆盖至12-31）。`, "ok");
  });

  test("coverage note alone is not valid MoM evidence", () => {
    status("12月有订单日覆盖至12-31。", "wrong", "mom_direction_missing");
  });

  test("keeps a genuine negative amount alongside a coverage note", () => {
    const answer = `12 月订单销售额较 11 月${dirWord} ${money(delta)} 元，12月有订单日覆盖至12-31，但差额为 -31 元。`;
    status(answer, "wrong", "mom_magnitude_mismatch");
  });

  test("does not mask an invalid month-day in a coverage note", () => {
    const answer = `12 月订单销售额较 11 月${dirWord} ${money(delta)} 元。12月有订单日覆盖至12-32。`;
    status(answer, "wrong", "mom_magnitude_mismatch");
  });

  test("does not mask a hyphenated pair outside coverage-note context", () => {
    const answer = `12 月订单销售额较 11 月${dirWord} ${money(delta)} 元，差额 11-31 元。`;
    status(answer, "wrong", "mom_magnitude_mismatch");
  });

  test("still rejects an extra contradiction next to a coverage note", () => {
    const answer = `12 月订单销售额较 11 月${dirWord} ${money(delta)} 元。12月有订单日覆盖至12-31，同时较上月${oppositeWord} ${money(delta)} 元。`;
    status(answer, "wrong", "mom_direction_mismatch");
  });
});
