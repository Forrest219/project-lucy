/**
 * Unit tests for manager-return answers on split (full + detail) tables.
 * Expected values come from the demo truth fixture, never hard-coded numbers.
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
const status = (answer, expected, reason) => {
  const res = checkAnswer(2, answer, "path", truth);
  assert.equal(res.status, expected, `${JSON.stringify(answer)} -> ${JSON.stringify(res)}`);
  if (reason) assert.equal(res.reason, reason);
  return res;
};

const DISPLAY = { east: "East", "central south": "Central South", northeast: "Northeast", southwest: "Southwest" };
const cap = (m) => m.charAt(0).toUpperCase() + m.slice(1);

const managerTotals = new Map();
for (const r of truth.managers) {
  const key = String(r.regional_manager).toLowerCase();
  const cur = managerTotals.get(key) ?? { returnedSales: 0, returnedOrders: 0, totalSales: 0, totalOrders: 0 };
  cur.totalSales += r.total_sales;
  cur.totalOrders += r.order_count;
  if (r.returned === "是") {
    cur.returnedSales += r.total_sales;
    cur.returnedOrders += r.order_count;
  }
  managerTotals.set(key, cur);
}

const FULL_HEADERS = ["区域", "负责人", "销售额", "订单数", "利润总额", "利润率"];
const DETAIL_HEADERS = [
  "负责人", "退货销售额", "退货单数", "销售额退货率", "订单退货率",
  "退货单利润率", "未退货销售额", "未退货利润率"
];

const fullTable = () => table(FULL_HEADERS, truth.join.map((r) => [
  DISPLAY[r.region], cap(r.regional_manager), money(r.total_sales), r.order_count,
  money(r.total_sales * 0.2), pct(0.2)
]));

const detailRows = (mutate) => [...managerTotals.entries()].map(([manager, t], index) => {
  const row = [
    cap(manager),
    money(t.returnedSales),
    t.returnedOrders,
    pct(t.returnedSales / t.totalSales),
    pct(t.returnedOrders / t.totalOrders),
    pct(0.25),
    money(t.totalSales - t.returnedSales),
    pct(0.25)
  ];
  return mutate ? mutate(row, manager, t, index) : row;
});
const detailTable = (rows) => table(DETAIL_HEADERS, rows);

describe("manager returns split tables", () => {
  test("accepts the real full-sales table followed by the returns detail table", () => {
    status(`${fullTable()}\n\n${detailTable(detailRows())}`, "ok", "answer_ok");
  });

  test("does not treat an ordinary full-sales table as returned sales", () => {
    status(fullTable(), "wrong", "answer_manager_value_missing");
    const salesOnly = table(["负责人", "销售额"], truth.join.map((r) => [cap(r.regional_manager), money(r.total_sales)]));
    status(salesOnly, "wrong", "answer_manager_value_missing");
  });

  test("rejects a wrong returned value that is not rescued by the unreturned column", () => {
    const rescued = detailRows((row, manager, t, index) => {
      if (index !== 0) return row;
      row[1] = money(t.returnedSales + 100);
      row[6] = money(t.returnedSales);
      return row;
    });
    status(`${fullTable()}\n\n${detailTable(rescued)}`, "wrong", "answer_value_mismatch");
  });

  test("rejects total sales, ratios and per-order averages as returned sales", () => {
    const totalsAsReturned = detailRows((row, manager, t, index) => {
      if (index !== 0) return row;
      row[1] = money(t.totalSales);
      return row;
    });
    status(detailTable(totalsAsReturned), "wrong", "answer_value_mismatch");

    const ratiosAndAverages = table(
      ["负责人", "销售额退货率", "退货单均销售额"],
      detailRows((row, manager, t) => [cap(manager), pct(t.returnedSales / t.totalSales), money(t.returnedSales)])
    );
    status(ratiosAndAverages, "wrong", "answer_manager_value_missing");

    const unreturnedOnly = table(
      ["负责人", "未退货销售额"],
      detailRows((row, manager, t) => [cap(manager), money(t.totalSales - t.returnedSales)])
    );
    status(unreturnedOnly, "wrong", "answer_manager_value_missing");
  });

  test("rejects swapped manager returned values and a manager bound to the wrong region", () => {
    const swapped = detailRows();
    [swapped[0][1], swapped[1][1]] = [swapped[1][1], swapped[0][1]];
    status(detailTable(swapped), "wrong", "answer_value_mismatch");

    const regionRows = [...managerTotals.entries()].map(([manager, t], index) => {
      const correct = truth.managerRegions.get(manager);
      const wrongRegion = Object.keys(DISPLAY).find((r) => r !== correct);
      return [DISPLAY[index === 0 ? wrongRegion : correct], cap(manager), money(t.returnedSales)];
    });
    status(table(["区域", "负责人", "退货销售额"], regionRows), "wrong", "join_region_mismatch");
  });

  test("accepts rows explicitly marked as returned", () => {
    const rows = [...managerTotals.entries()].flatMap(([manager, t]) => [
      [cap(manager), "是", money(t.returnedSales)],
      [cap(manager), "否", money(t.totalSales - t.returnedSales)]
    ]);
    status(table(["负责人", "是否退货", "销售额"], rows), "ok", "answer_ok");
  });
});
