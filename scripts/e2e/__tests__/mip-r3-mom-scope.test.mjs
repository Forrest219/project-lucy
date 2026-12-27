/**
 * REQ-0331 round-3 MoM metric-scope regressions (fixed fixture truth):
 * when an explicit target-sales table change column is present, only the table
 * and explicit target-sales change supplements/contradictions are judged.
 * Level ratios ("约为11月的67.9%"), other metrics (利润/日均/每笔订单/单均) and
 * pronoun side notes ("它下降16.7%") inheriting a non-sales subject are context,
 * never extra MoM evidence or conflicts; explicit opposite target-sales changes
 * still fail and no other-metric value can rescue a wrong table.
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
const absPct = Math.abs((delta / nov) * 100);
const dirWord = delta < 0 ? "下降" : "增长";
const oppositeWord = delta < 0 ? "增长" : "下降";
const sign = delta < 0 ? "−" : "+";
const oppositeSign = delta < 0 ? "+" : "−";
const money = (v) => Math.abs(v).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const pctText = (v) => `${Number(v).toFixed(1)}%`;
const table = (headers, rows) =>
  [`| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
const mom = (answer) => checkAnswer(2, answer, "mom", truth);
const status = (answer, expected, reason) => {
  const res = mom(answer);
  assert.equal(res.status, expected, `${JSON.stringify(answer)} -> ${JSON.stringify(res)}`);
  if (reason) assert.equal(res.reason, reason);
  return res;
};

const changeCell = `${sign}${money(delta)}（${sign}${pctText(absPct)}）`;
const wideTable = (cell = changeCell) => table(
  ["指标", "2025 年 11 月", "2025 年 12 月", "环比变化"],
  [["销售额（折扣后实收）", money(nov), money(dec), cell]]
);
const monthFirstTable = (cell = changeCell) => table(
  ["月份", "销售额", "环比变化"],
  [
    ["2025-11", money(nov), "—"],
    ["2025-12", money(dec), cell]
  ]
);

const ratioPct = pctText((dec / nov) * 100);
const profitPct = pctText(absPct * 0.67);
const dailyPct = pctText(absPct * 1.07);
const perOrderPct = pctText(absPct * 0.52);
const ratioNote = `12 月销售额约为 11 月的 ${ratioPct}`;
const profitNote = `利润的降幅（${sign}${profitPct}）小于销售额的降幅`;
const dailyNote = `日均${dirWord}约 ${dailyPct}%`;
const orderNote = `每笔订单的平均金额${dirWord} ${perOrderPct}%`;
const pronounNote = `它${dirWord} ${perOrderPct}%`;

describe("mom target-sales table scope with side notes", () => {
  test("wide table change column ignores ratio and other-metric side notes", () => {
    const answer = [
      wideTable(),
      `${ratioNote}。`,
      `${profitNote}。`,
      `${dailyNote}，${orderNote}，${pronounNote}。`
    ].join("\n");
    status(answer, "ok");
  });

  test("month-first change column ignores the same side notes on separate lines", () => {
    const answer = [
      monthFirstTable(),
      ratioNote,
      profitNote,
      dailyNote,
      orderNote,
      pronounNote
    ].join("\n");
    status(answer, "ok");
  });

  test("other-metric changes in either direction do not conflict with sales", () => {
    const answer = [
      wideTable(),
      `利润率环比${oppositeWord} ${pctText(absPct * 1.07)}%`,
      `日均${oppositeWord}约 ${pctText(absPct * 0.67)}%`,
      `单均销售额${oppositeWord} ${perOrderPct}%`
    ].join("\n");
    status(answer, "ok");
  });

  test("level ratio and target change in the same sentence are judged by the change", () => {
    const commaJoined = `12 月销售额约为 11 月的 ${ratioPct}%，环比${dirWord} ${pctText(absPct)}%。`;
    status([monthFirstTable(), commaJoined].join("\n"), "ok");
    const oneClause = `12 月销售额约为 11 月的 ${ratioPct}%即环比${dirWord} ${pctText(absPct)}%`;
    status([wideTable(), oneClause].join("\n"), "ok");
  });

  test("pronoun side note inherits the preceding metric, not target sales", () => {
    status([wideTable(), `${orderNote}，${pronounNote}`].join("\n"), "ok");
    status([wideTable(), orderNote, pronounNote].join("\n"), "ok");
    status([wideTable(), `${ratioNote}，${pronounNote}`].join("\n"), "ok");
  });

  test("pronoun after an explicit sales change stays bound to target sales", () => {
    const answer = [
      wideTable(),
      `12 月销售额环比${dirWord} ${pctText(absPct)}%，它${dirWord} ${perOrderPct}%`
    ].join("\n");
    status(answer, "wrong", "mom_magnitude_mismatch");
  });
});

describe("mom target-sales contradictions and no numeric rescue", () => {
  test("explicit target-sales contradictions beside the table still fail", () => {
    const dirConflict = [
      wideTable(),
      `12 月销售额环比${oppositeWord} ${pctText(absPct)}%。`
    ].join("\n");
    status(dirConflict, "wrong", "mom_direction_mismatch");
    const magConflict = [
      monthFirstTable(),
      `12 月销售额较 11 月${dirWord} ${pctText(absPct + 5)}%。`
    ].join("\n");
    status(magConflict, "wrong", "mom_magnitude_mismatch");
  });

  test("explicit correct target-sales prose beside the table remains a valid supplement", () => {
    const answer = [
      wideTable(),
      `12 月销售额环比${dirWord} ${pctText(absPct)}%，${ratioNote}。`
    ].join("\n");
    status(answer, "ok");
  });

  test("side notes never rescue a wrong table and a ratio alone cannot answer", () => {
    const wrongMag = wideTable(`${sign}${money(delta)}（${sign}${pctText(absPct + 5)}）`);
    // The profit note carries the sales percentage as another metric's value.
    const profitRescue = [
      wrongMag,
      `利润的降幅（${sign}${pctText(absPct)}）小于销售额的降幅`
    ].join("\n");
    status(profitRescue, "wrong", "mom_magnitude_mismatch");

    const wrongDir = monthFirstTable(`${oppositeSign}${pctText(absPct)}%`);
    const directionRescue = [wrongDir, dailyNote, orderNote, pronounNote].join("\n");
    status(directionRescue, "wrong", "mom_direction_mismatch");

    status(ratioNote, "wrong", "mom_direction_missing");
  });
});
