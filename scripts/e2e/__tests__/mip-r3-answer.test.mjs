/**
 * REQ-0331 round-3 checker regressions (fixed fixture truth, no hard-coded values):
 * - multi-month tables/prose: only the target Dec-vs-Nov period is judged while
 *   other months' own changes are not mistaken for target evidence/conflicts;
 * - amounts stated in the same sentence as a 口径 explanation are still extracted
 *   while note numbers never rescue a wrong amount;
 * - joined total / 关联到退货 / 未关联退货 rows with order counts and ratios.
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
const expectedPct = Math.abs((delta / nov) * 100);
const dirWord = delta < 0 ? "下降" : "增长";
const oppositeWord = delta < 0 ? "增长" : "下降";
const oppositeUpDown = delta < 0 ? "上升" : "下降";
const sign = delta < 0 ? "−" : "+";
const oppositeSign = delta < 0 ? "+" : "−";
const money = (v) => Number(v).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const pctText = (v) => `${Number(v).toFixed(1)}%`;
const table = (headers, rows) =>
  [`| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
const mom = (answer) => checkAnswer(2, answer, "mom", truth);

describe("mom adjacent months", () => {
  const oppositeChange = `${oppositeSign}17.3%`;
  const targetChange = `${sign}${pctText(expectedPct)}`;

  test("month-first table judges only the target December row", () => {
    const answer = table(
      ["月份", "销售额", "环比变化"],
      [
        ["2025-10", money(nov * 0.85), "—"],
        ["2025-11", money(nov), oppositeChange],
        ["2025-12", money(dec), targetChange]
      ]
    );
    assert.equal(mom(answer).status, "ok");
  });

  test("separate direction and percentage columns bind to the target row", () => {
    const answer = table(
      ["月份", "销售额", "环比方向", "环比幅度"],
      [
        ["2025-11", money(nov), oppositeUpDown, "17.3%"],
        ["2025-12", money(dec), dirWord, pctText(expectedPct)]
      ]
    );
    assert.equal(mom(answer).status, "ok");
  });

  test("other-month prose change is not a target-period conflict", () => {
    const answer = `12 月销售额环比${dirWord} ${pctText(expectedPct)}%，11 月相对 10 月${oppositeUpDown} 17.3%。`;
    assert.equal(mom(answer).status, "ok");
    const parenthetical = `12 月销售额环比${dirWord} ${pctText(expectedPct)}%（11 月相对 10 月${oppositeUpDown} 17.3%）。`;
    assert.equal(mom(parenthetical).status, "ok");
  });

  test("wrong target row is still rejected even when the other month looks plausible", () => {
    const wrongDir = table(
      ["月份", "销售额", "环比变化"],
      [
        ["2025-11", money(nov), oppositeChange],
        ["2025-12", money(dec), `${oppositeSign}${pctText(expectedPct)}`]
      ]
    );
    const resDir = mom(wrongDir);
    assert.equal(resDir.status, "wrong");
    assert.equal(resDir.reason, "mom_direction_mismatch");
    const wrongMag = table(
      ["月份", "销售额", "环比变化"],
      [
        ["2025-11", money(nov), oppositeChange],
        ["2025-12", money(dec), `${sign}${pctText(expectedPct + 5)}`]
      ]
    );
    const resMag = mom(wrongMag);
    assert.equal(resMag.status, "wrong");
    assert.equal(resMag.reason, "mom_magnitude_mismatch");
  });

  test("explicit contradictions of the target period are never ignored", () => {
    const tablePlusProse = [
      table(
        ["月份", "销售额", "环比变化"],
        [
          ["2025-11", money(nov), oppositeChange],
          ["2025-12", money(dec), targetChange]
        ]
      ),
      `12 月销售额环比${oppositeWord} ${pctText(expectedPct)}%。`
    ].join("\n");
    assert.equal(mom(tablePlusProse).status, "wrong");

    const conflictingProse = `12 月销售额环比${dirWord} ${pctText(expectedPct)}%，12 月较 11 月${oppositeWord} ${pctText(expectedPct)}%。`;
    assert.equal(mom(conflictingProse).status, "wrong");
  });

  test("another month alone cannot answer the target comparison", () => {
    const otherOnly = table(
      ["月份", "销售额", "环比变化"],
      [["2025-11", money(nov), oppositeChange]]
    );
    assert.equal(mom(otherOnly).status, "wrong");
    assert.equal(mom(`11 月相对 10 月${oppositeUpDown} 17.3%。`).status, "wrong");
  });
});

describe("口径 explanation in the same sentence", () => {
  test("keeps a correct November amount that shares its sentence with a 口径 note", () => {
    const answer = `2025 年 11 月销售额为 ${money(nov)} 元（统计口径：折扣后实收，仅统计未删除订单）。`;
    assert.equal(checkAnswer(0, answer, "mom", truth).status, "ok");
    const noteFirst = `（口径：折扣后实收金额）2025 年 11 月订单销售额为 ${money(nov)} 元。`;
    assert.equal(checkAnswer(0, noteFirst, "mom", truth).status, "ok");
    const tableAnswer = table(["月份", "销售额"], [["2025-11", `${money(nov)}（统计口径：折扣后实收）`]]);
    assert.equal(checkAnswer(0, tableAnswer, "mom", truth).status, "ok");
  });

  test("does not let a number inside the 口径 note rescue a wrong amount", () => {
    const wrong = `2025 年 11 月销售额为 ${money(nov + 100)} 元（统计口径：参考口径金额 ${money(nov)} 元）。`;
    const res = checkAnswer(0, wrong, "mom", truth);
    assert.equal(res.status, "wrong");
    assert.equal(res.reason, "answer_value_mismatch");
  });

  test("region prose keeps amounts alongside a same-sentence 口径 note", () => {
    const rows = truth.regions.filter((r) => r.month === "2025-11");
    const display = { east: "East", "central south": "Central South", northeast: "Northeast", southwest: "Southwest" };
    const prose = rows
      .map((r) => `${display[r.region] ?? r.region} 11 月销售额为 ${money(r.total_sales)} 元（统计口径：折扣后实收）`)
      .join("；");
    assert.equal(checkAnswer(1, prose, "region", truth).status, "ok");
    const wrong = rows
      .map((r, i) => `${display[r.region] ?? r.region} 11 月销售额为 ${money(i === 0 ? r.total_sales + 100 : r.total_sales)} 元（统计口径：折扣后实收）`)
      .join("；");
    const res = checkAnswer(1, wrong, "region", truth);
    assert.equal(res.status, "wrong");
    assert.equal(res.reason, "answer_value_mismatch");
  });
});

describe("joined returns table rows with counts and ratios", () => {
  const isYes = (v) => String(v ?? "").trim() === "是" || /^(yes|true|1)$/i.test(String(v ?? "").trim());
  const returnRows = truth.returns ?? [];
  const yesRows = returnRows.filter((r) => isYes(r.returned));
  const noRows = returnRows.filter((r) => !isYes(r.returned));
  const sum = (rows, field) => rows.reduce((a, r) => a + r[field], 0);
  const yesSales = sum(yesRows, "total_sales");
  const noSales = sum(noRows, "total_sales");
  const yesOrders = sum(yesRows, "order_count");
  const noOrders = sum(noRows, "order_count");
  const allSales = yesSales + noSales;
  const allOrders = yesOrders + noOrders;
  const share = (part, whole) => `${((part / whole) * 100).toFixed(2)}%`;
  const headers = ["关联情况", "销售额", "单量", "销售额占比", "单量占比"];
  const joinedTable = (patch = {}) => table(headers, [
    ["全部订单", money(allSales), String(allOrders), "100.00%", "100.00%"],
    ["关联到退货", money(patch.yesSales ?? yesSales), String(yesOrders), share(yesSales, allSales), share(yesOrders, allOrders)],
    ["未关联退货", money(patch.noSales ?? noSales), String(noOrders), share(noSales, allSales), share(noOrders, allOrders)]
  ]);
  const returns = (answer) => checkAnswer(1, answer, "path", truth);

  test("accepts total / 关联到退货 / 未关联退货 rows with counts and both ratios", () => {
    assert.equal(returns(joinedTable()).status, "ok");
    // Alternative join wording (订单 suffix) remains the same row semantics.
    const alt = table(headers, [
      ["全部订单", money(allSales), String(allOrders), "100.00%", "100.00%"],
      ["关联到退货订单", money(yesSales), String(yesOrders), share(yesSales, allSales), share(yesOrders, allOrders)],
      ["未关联到退货", money(noSales), String(noOrders), share(noSales, allSales), share(noOrders, allOrders)]
    ]);
    assert.equal(returns(alt).status, "ok");
  });

  test("rejects swapped or contradictory joined amounts", () => {
    const swapped = returns(joinedTable({ yesSales: yesSales + 1 }));
    assert.equal(swapped.status, "wrong");
    assert.equal(swapped.reason, "answer_value_mismatch");
    const wrongUnmatched = returns(joinedTable({ noSales: noSales + 1 }));
    assert.equal(wrongUnmatched.status, "wrong");
    assert.equal(wrongUnmatched.reason, "answer_value_mismatch");
  });

  test("total or 未关联退货 rows alone never prove the returned total", () => {
    const totalOnly = table(headers, [
      ["全部订单", money(yesSales), String(yesOrders), "100.00%", "100.00%"]
    ]);
    assert.equal(returns(totalOnly).status, "wrong");
    const unmatchedOnly = table(headers, [
      ["未关联退货", money(yesSales), String(yesOrders), share(yesSales, allSales), share(yesOrders, allOrders)]
    ]);
    assert.equal(returns(unmatchedOnly).status, "wrong");
  });
});
