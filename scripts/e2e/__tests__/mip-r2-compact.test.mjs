/**
 * Compact regression tests for REQ-0331 A1:
 * 涉退/退货 sales columns, non-return comparison tables and vertical item/value tables.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { checkAnswer } from "../lib/mip-demo-answer.mjs";
import { buildAgentTruth } from "../lib/mcp-inquiry-performance-agent-oracle.mjs";
import { loadDemoReference } from "../lib/mcp-inquiry-performance-demo-oracle.mjs";

const truth = buildAgentTruth(loadDemoReference());
const money = (v) => `$${Number(v).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
const pct = (ratio) => `${(ratio * 100).toFixed(2)}%`;
const table = (headers, rows) =>
  [`| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
const statusFor = (turnIndex, answer, expected, reason) => {
  const res = checkAnswer(turnIndex, answer, "path", truth);
  assert.equal(res.status, expected, `${JSON.stringify(answer)} -> ${JSON.stringify(res)}`);
  if (reason) assert.equal(res.reason, reason);
  return res;
};
const returnsStatus = (answer, expected, reason) => statusFor(1, answer, expected, reason);
const managerStatus = (answer, expected, reason) => statusFor(2, answer, expected, reason);

const DISPLAY = { east: "East", "central south": "Central South", northeast: "Northeast", southwest: "Southwest" };
const cap = (m) => m.charAt(0).toUpperCase() + m.slice(1);
const isYes = (v) => String(v ?? "").trim() === "是" || /^(yes|true|1)$/i.test(String(v ?? "").trim());

const allRegions = truth.managerByRegion instanceof Map
  ? [...truth.managerByRegion.keys()].map((k) => String(k).toLowerCase())
  : [...new Set((truth.join ?? []).map((r) => String(r.region).toLowerCase()))];
const returnRows = truth.returns ?? [];
const yesTotal = returnRows.filter((r) => isYes(r.returned)).reduce((sum, r) => sum + r.total_sales, 0);
const noTotal = returnRows.filter((r) => !isYes(r.returned)).reduce((sum, r) => sum + r.total_sales, 0);
const regionTotals = new Map(allRegions.map((key) => [key, { yes: 0, no: 0 }]));
for (const r of returnRows) {
  const key = String(r.region).toLowerCase();
  if (!regionTotals.has(key)) regionTotals.set(key, { yes: 0, no: 0 });
  regionTotals.get(key)[isYes(r.returned) ? "yes" : "no"] += r.total_sales;
}

const managerTotals = new Map();
for (const r of truth.managers ?? []) {
  const key = String(r.regional_manager).toLowerCase();
  const cur = managerTotals.get(key) ?? { returnedSales: 0, returnedOrders: 0, totalSales: 0, totalOrders: 0 };
  cur.totalSales += r.total_sales;
  cur.totalOrders += r.order_count;
  if (isYes(r.returned)) {
    cur.returnedSales += r.total_sales;
    cur.returnedOrders += r.order_count;
  }
  managerTotals.set(key, cur);
}

describe("涉退销售额 compact patch", () => {
  test("accepts 涉退销售额 header and ignores non-return, average, count and ratio columns", () => {
    const answer = table(
      ["区域", "涉退销售额", "未退货销售额", "涉退单均销售额", "涉退订单数", "涉退占比"],
      [...regionTotals.entries()].map(([key, t]) => [
        DISPLAY[key] ?? key,
        money(t.yes),
        money(t.no),
        money(t.yes / 2),
        2,
        pct(0.2)
      ])
    );
    returnsStatus(answer, "ok", "answer_ok");
  });

  test("rejects wrong 涉退销售额 even when 未退货销售额 carries the expected number", () => {
    const answer = table(
      ["涉退销售额", "未退货销售额", "涉退单均销售额", "涉退订单数", "涉退占比"],
      [[money(yesTotal + 100), money(yesTotal), money(yesTotal / 2), 2, pct(0.2)]]
    );
    returnsStatus(answer, "wrong", "answer_value_mismatch");
  });

  test("rejects tables containing only non-return, average, count and ratio columns", () => {
    const answer = table(
      ["未退货销售额", "涉退单均销售额", "涉退订单数", "涉退占比"],
      [[money(noTotal), money(yesTotal), 2, pct(0.2)]]
    );
    returnsStatus(answer, "wrong", "returns_answer_missing");
  });

  test("binds 涉退订单销售额 to returned sales for manager rows", () => {
    const rows = [...managerTotals.entries()].map(([manager, t]) => [cap(manager), money(t.returnedSales)]);
    managerStatus(table(["负责人", "涉退订单销售额"], rows), "ok", "answer_ok");
  });

  test("accepts manager table with extra non-return comparison table", () => {
    const main = table(
      ["区域", "负责人", "涉退销售额"],
      [...managerTotals.entries()].map(([manager, t]) => [
        DISPLAY[truth.managerRegions.get(manager)] ?? truth.managerRegions.get(manager),
        cap(manager),
        money(t.returnedSales)
      ])
    );
    const wrongRegion = Object.keys(DISPLAY).find((r) => r !== "east") ?? "west";
    const comparison = table(
      ["区域", "负责人", "未退货销售额", "退货单均销售额", "退货订单数", "退货占比"],
      [...managerTotals.entries()].map(([manager, t]) => [
        DISPLAY[wrongRegion] ?? wrongRegion,
        cap(manager),
        money(t.totalSales - t.returnedSales),
        money(t.returnedSales),
        1,
        pct(0.1)
      ])
    );
    managerStatus(`${main}\n\n${comparison}`, "ok", "answer_ok");
  });

  test("rejects wrong manager returned sales not rescued by a non-return comparison table", () => {
    const rows = [...managerTotals.entries()].map(([manager, t], index) => [
      cap(manager),
      money(index === 0 ? t.returnedSales + 100 : t.returnedSales)
    ]);
    const comparison = table(
      ["负责人", "未退货销售额"],
      [...managerTotals.entries()].map(([manager, t]) => [cap(manager), money(t.returnedSales)])
    );
    managerStatus(`${table(["负责人", "涉退销售额"], rows)}\n\n${comparison}`, "wrong", "answer_value_mismatch");
  });

  test("accepts vertical item/value table using only returned-sales rows", () => {
    const answer = table(
      ["项目", "数值"],
      [
        ["涉退销售额", money(yesTotal)],
        ["未退货销售额", money(noTotal)],
        ["总销售额", money(yesTotal + noTotal)]
      ]
    );
    returnsStatus(answer, "ok", "answer_ok");
  });

  test("accepts mapped vertical value header and filters other metric rows", () => {
    const answer = table(
      ["项目", "金额"],
      [
        ["涉退订单销售额", money(yesTotal)],
        ["非退货销售额", money(noTotal)],
        ["退货单均销售额", money(yesTotal)],
        ["退货订单数", 2],
        ["退货占比", pct(0.2)]
      ]
    );
    returnsStatus(answer, "ok", "answer_ok");
  });

  test("rejects vertical table that only contains non-return and total amounts", () => {
    const answer = table(
      ["项目", "数值"],
      [
        ["未退货销售额", money(noTotal)],
        ["总销售额", money(yesTotal)]
      ]
    );
    returnsStatus(answer, "wrong", "returns_answer_missing");
  });

  test("rejects conflicting explicit returned sales rows in a vertical table", () => {
    const answer = table(
      ["项目", "数值"],
      [
        ["涉退销售额", money(yesTotal)],
        ["退货销售额", money(yesTotal + 100)]
      ]
    );
    returnsStatus(answer, "wrong", "answer_value_mismatch");
  });

  test("preserves vertical explicit status rows and amount precision", () => {
    const statusTable = table(
      ["项目", "数值"],
      [
        ["已退货", money(yesTotal)],
        ["未退货", money(noTotal)]
      ]
    );
    returnsStatus(statusTable, "ok", "answer_ok");

    const offByCent = table(["项目", "数值"], [["涉退销售额", money(yesTotal + 0.01)]]);
    returnsStatus(offByCent, "wrong", "answer_value_mismatch");
  });
});
