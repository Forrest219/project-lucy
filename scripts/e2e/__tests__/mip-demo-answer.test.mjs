/**
 * Unit tests for the final-answer checker used by the demo-business follow-up
 * journeys. Expected values come from the independent fixed-SQL truth fixture,
 * never from hard-coded numbers.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { checkAnswer } from "../lib/mip-demo-answer.mjs";
import { buildAgentTruth } from "../lib/mcp-inquiry-performance-agent-oracle.mjs";
import { loadDemoReference } from "../lib/mcp-inquiry-performance-demo-oracle.mjs";

const truth = buildAgentTruth(loadDemoReference());
const nov = truth.months["2025-11"].total_sales;
const dec = truth.months["2025-12"].total_sales;
const money = (v) => `$${Number(v).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
const pct = (ratio) => `${(ratio * 100).toFixed(2)}%`;
const table = (headers, rows) =>
  [`| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
const status = (turn, answer, kind, expected, reason) => {
  const res = checkAnswer(turn, answer, kind, truth);
  assert.equal(res.status, expected, `${JSON.stringify(answer)} -> ${JSON.stringify(res)}`);
  assert.match(res.reason, /^[a-z_]+$/);
  if (reason) assert.equal(res.reason, reason);
  return res;
};

const DISPLAY = { east: "East", "central south": "Central South", northeast: "Northeast", southwest: "Southwest" };
const CN_REGION = { east: "华东", "central south": "中南", northeast: "东北", southwest: "西南" };
const CN_MANAGER = { alice: "爱丽丝", bob: "鲍勃", cathy: "凯西", david: "大卫" };
const REGION_ROWS = truth.regions.filter((r) => r.month === "2025-11");
const cap = (m) => m.charAt(0).toUpperCase() + m.slice(1);

describe("month sales answers", () => {
  test("accepts heading plus bold total with dollar and commas", () => {
    const answer = `## 2025 年 11 月订单销售额\n**销售额合计：${money(nov)}**`;
    status(0, answer, "mom", "ok");
    status(0, answer, "region", "ok");
  });

  test("accepts a lone current-month value without a month label", () => {
    status(0, money(nov), "mom", "ok");
    status(1, money(dec), "mom", "ok");
    status(0, money(nov), "region", "ok");
  });

  test("distinguishes both months and rejects swapped values", () => {
    const good = `2025 年 11 月销售额为 ${money(nov)}，12 月销售额为 ${money(dec)}。`;
    status(0, good, "mom", "ok");
    status(1, good, "mom", "ok");
    const swapped = `2025 年 11 月销售额为 ${money(dec)}，12 月销售额为 ${money(nov)}。`;
    status(0, swapped, "mom", "wrong", "answer_value_mismatch");
    status(1, swapped, "mom", "wrong", "answer_value_mismatch");
  });

  test("rejects wrong numbers, only the other month, and explicit non-answers", () => {
    status(0, `2025 年 11 月销售额为 ${money(nov + 100)}`, "mom", "wrong", "answer_value_mismatch");
    status(0, `2025 年 12 月销售额为 ${money(dec)}`, "mom", "wrong", "answer_month_missing");
    status(0, "抱歉，无法查询该月份的数据。", "mom", "wrong", "explicit_non_answer");
  });
});

describe("mom follow-up answers", () => {
  const delta = dec - nov;
  const expectedDir = delta > 0 ? "up" : delta < 0 ? "down" : "flat";
  const upWord = expectedDir === "up" ? "增长" : "下降";
  const downWord = expectedDir === "up" ? "下降" : "增长";
  const expectedPct = (Math.abs(delta / nov) * 100).toFixed(2);

  test("accepts matching direction and percentage", () => {
    status(2, `12 月销售额相较 11 月${upWord} ${expectedPct}%。`, "mom", "ok");
  });

  test("accepts a negative or signed percentage carrying the direction", () => {
    const sign = delta < 0 ? "-" : "+";
    status(2, `环比 ${sign}${expectedPct}%`, "mom", "ok");
  });

  test("rejects opposite direction or wrong magnitude", () => {
    status(2, `12 月销售额比 11 月${downWord} ${expectedPct}%。`, "mom", "wrong", "mom_direction_mismatch");
    status(2, `12 月销售额比 11 月${upWord} ${(Math.abs(delta / nov) * 100 + 5).toFixed(2)}%。`, "mom", "wrong", "mom_magnitude_mismatch");
    status(2, `12 月销售额为 ${money(dec)}`, "mom", "wrong", "mom_direction_missing");
  });
});

describe("region answers", () => {
  test("accepts region sales table, including extra columns", () => {
    const rows = REGION_ROWS.map((r) => [DISPLAY[r.region], r.order_count, money(r.total_sales)]);
    status(1, table(["区域", "订单数", "销售额"], rows), "region", "ok");
  });

  test("rejects swapped region sales and missing regions", () => {
    const rows = REGION_ROWS.map((r) => [DISPLAY[r.region], money(r.total_sales)]);
    const eastIndex = REGION_ROWS.findIndex((r) => r.region === "east");
    const northeastIndex = REGION_ROWS.findIndex((r) => r.region === "northeast");
    [rows[eastIndex][1], rows[northeastIndex][1]] = [rows[northeastIndex][1], rows[eastIndex][1]];
    status(1, table(["区域", "销售额"], rows), "region", "wrong", "answer_value_mismatch");
    const partial = REGION_ROWS.slice(1).map((r) => [DISPLAY[r.region], money(r.total_sales)]);
    status(1, table(["区域", "销售额"], partial), "region", "wrong", "answer_region_missing");
  });

  test("accepts profit margin with extra sales column and rejects wrong margin", () => {
    const rows = REGION_ROWS.map((r) => [DISPLAY[r.region], money(r.total_sales), pct(r.profit_margin)]);
    status(2, table(["区域", "销售额", "利润率"], rows), "region", "ok");
    const bad = REGION_ROWS.map((r) => [
      DISPLAY[r.region],
      money(r.total_sales),
      r.region === "northeast" ? `${((r.profit_margin + 0.05) * 100).toFixed(2)}%` : pct(r.profit_margin)
    ]);
    status(2, table(["区域", "销售额", "利润率"], bad), "region", "wrong", "answer_value_mismatch");
  });

  test("returns unknown for headerless multi-metric tables", () => {
    const rows = REGION_ROWS.map((r) => [DISPLAY[r.region], money(r.total_sales), pct(r.profit_margin)]);
    const headerless = rows.map((r) => `| ${r.join(" | ")} |`).join("\n");
    status(2, headerless, "region", "unknown", "ambiguous_metric_column");
  });
});

describe("path answers", () => {
  const yesTotal = truth.returns.filter((r) => r.returned === "是").reduce((a, r) => a + r.total_sales, 0);
  const noTotal = truth.returns.filter((r) => r.returned !== "是").reduce((a, r) => a + r.total_sales, 0);

  test("accepts the whole-table total and rejects a wrong one", () => {
    status(0, `订单总销售额为 ${money(truth.total.total_sales)} 元。`, "path", "ok");
    status(0, `订单总销售额为 ${money(truth.total.total_sales + 10)} 元。`, "path", "wrong", "answer_value_mismatch");
  });

  test("accepts returned/unreturned split and rejects swaps or missing returned total", () => {
    const answer = `退货订单销售额为 ${money(yesTotal)} 元。未退货订单销售额为 ${money(noTotal)} 元。`;
    status(1, answer, "path", "ok");
    status(1, `退货订单销售额为 ${money(noTotal)} 元。未退货订单销售额为 ${money(yesTotal)} 元。`, "path", "wrong");
    status(1, `未退货订单销售额为 ${money(noTotal)} 元。`, "path", "wrong", "returns_answer_missing");
  });

  test("accepts a per-region returned sales table", () => {
    const rows = [];
    for (const region of Object.keys(DISPLAY)) {
      for (const [label, flag] of [["是", true], ["否", false]]) {
        const sum = truth.returns
          .filter((r) => r.region === region && (r.returned === "是") === flag)
          .reduce((a, r) => a + r.total_sales, 0);
        rows.push([DISPLAY[region], label, money(sum)]);
      }
    }
    status(1, table(["区域", "是否退货", "销售额"], rows), "path", "ok");
  });

  test("accepts manager returned sales table with names only, English or Chinese", () => {
    const byManager = new Map();
    for (const r of truth.managers) {
      if (r.returned !== "是") continue;
      byManager.set(r.regional_manager, (byManager.get(r.regional_manager) ?? 0) + r.total_sales);
    }
    const enRows = [...byManager].map(([m, v]) => [cap(m), money(v)]);
    status(2, table(["负责人", "退货销售额"], enRows), "path", "ok");
    const cnRows = [...byManager].map(([m, v]) => [CN_MANAGER[m], money(v)]);
    status(2, table(["负责人", "退货销售额"], cnRows), "path", "ok");
    const swapped = enRows.map((r, i) => [r[0], money(byManager.get([...byManager.keys()][(i + 1) % enRows.length]))]);
    status(2, table(["负责人", "退货销售额"], swapped), "path", "wrong", "answer_value_mismatch");
    status(2, table(["负责人", "退货销售额"], enRows.slice(1)), "path", "wrong", "answer_manager_value_missing");
  });

  test("reads the 已退货 column in a transposed metric table, not 退货占比", () => {
    const total = truth.total.total_sales;
    const ratio = pct(yesTotal / total);
    const answer = (returnedValue) => table(
      ["指标", "全量", "已退货", "退货占比"],
      [["销售额", money(total), returnedValue, ratio]]
    );
    status(1, answer(money(yesTotal)), "path", "ok");
    status(1, answer(money(noTotal)), "path", "wrong", "answer_value_mismatch");
    status(1, answer(money(yesTotal + 1)), "path", "wrong", "answer_value_mismatch");
  });

  test("accepts nested returned/unreturned rows and ignores a secondary breakdown", () => {
    const total = truth.total.total_sales;
    const totalOrders = truth.total.order_count;
    const sum = (flag, field) => truth.returns.filter((r) => (r.returned === "是") === flag).reduce((a, r) => a + r[field], 0);
    const yesOrders = sum(true, "order_count"), noOrders = sum(false, "order_count");
    const headers = ["项目", "订单数", "订单销售额", "占销售额比", "占订单数比"];
    const rows = [
      ["↳ 已退货订单", yesOrders, money(yesTotal), pct(yesTotal / total), pct(yesOrders / totalOrders)],
      ["↳ 未退货订单", noOrders, money(noTotal), pct(noTotal / total), pct(noOrders / totalOrders)]
    ];
    status(1, table(headers, rows), "path", "ok");

    const breakdown = table(
      ["年份", "订单数", "订单销售额", "占销售额比", "占订单数比"],
      [["2025", totalOrders, money(total), "100.00%", "100.00%"]]
    );
    status(1, `${table(headers, rows)}\n\n${breakdown}`, "path", "ok");

    const swapped = [
      [rows[0][0], rows[0][1], money(noTotal), rows[0][3], rows[0][4]],
      [rows[1][0], rows[1][1], money(yesTotal), rows[1][3], rows[1][4]]
    ];
    status(1, table(headers, swapped), "path", "wrong", "answer_value_mismatch");

    const wrongMain = [
      [rows[0][0], rows[0][1], money(yesTotal + 1), rows[0][3], rows[0][4]],
      rows[1]
    ];
    const decoy = table(["年份", "订单数", "订单销售额"], [["2025", totalOrders, money(yesTotal)]]);
    status(1, `${table(headers, wrongMain)}\n\n${decoy}`, "path", "wrong", "answer_value_mismatch");
  });

  test("reads 退货订单销售额 from a wide regional table, not total or net sales", () => {
    const headers = [
      "区域负责人", "区域", "订单数", "总销售额", "退货订单数",
      "退货订单销售额", "退货销售额占比", "退货订单占比", "净销售额（扣退货）"
    ];
    const regionReturned = (region) => truth.returns
      .filter((r) => r.region === region && r.returned === "是")
      .reduce((acc, r) => ({ sales: acc.sales + r.total_sales, orders: acc.orders + r.order_count }), { sales: 0, orders: 0 });
    const rows = truth.join.map((r) => {
      const ret = regionReturned(r.region), net = r.total_sales - ret.sales;
      return [
        cap(r.regional_manager), DISPLAY[r.region], r.order_count, money(r.total_sales), ret.orders,
        money(ret.sales), pct(ret.sales / r.total_sales), pct(ret.orders / r.order_count), money(net)
      ];
    });
    status(1, table(headers, rows), "path", "ok");

    const first = truth.join[0], firstRet = regionReturned(first.region);
    const badRows = truth.join.map((r, i) => {
      const ret = regionReturned(r.region);
      if (i !== 0) return rows[i];
      const wrongReturned = firstRet.sales === r.total_sales ? r.total_sales - 1 : r.total_sales;
      return [
        cap(r.regional_manager), DISPLAY[r.region], r.order_count, money(r.total_sales), ret.orders,
        money(wrongReturned), pct(ret.sales / r.total_sales), pct(ret.orders / r.order_count), money(r.total_sales - ret.sales)
      ];
    });
    status(1, table(headers, badRows), "path", "wrong", "answer_value_mismatch");
  });

  test("returns unknown for unrecognised return formats instead of guessing", () => {
    const row = [money(yesTotal), money(noTotal), pct(yesTotal / (yesTotal + noTotal))];
    status(1, `| ${row.join(" | ")} |`, "path", "unknown", "ambiguous_metric_column");
  });

  test("rejects a manager bound to the wrong region", () => {
    const byManager = new Map();
    for (const r of truth.managers) {
      if (r.returned !== "是") continue;
      byManager.set(r.regional_manager, (byManager.get(r.regional_manager) ?? 0) + r.total_sales);
    }
    const rows = truth.join.map((r) => [
      r.region === "northeast" ? DISPLAY.east : DISPLAY[r.region],
      cap(r.regional_manager),
      money(byManager.get(r.regional_manager) ?? 0)
    ]);
    status(2, table(["区域", "负责人", "退货销售额"], rows), "path", "wrong", "join_region_mismatch");
  });
});

describe("join answers", () => {
  test("accepts all four rows in English and Chinese", () => {
    const en = truth.join.map((r) => [DISPLAY[r.region], cap(r.regional_manager), money(r.total_sales)]);
    status(0, table(["区域", "区域负责人", "销售额"], en), "join", "ok");
    const cn = truth.join.map((r) => [CN_REGION[r.region], CN_MANAGER[r.regional_manager], money(r.total_sales)]);
    status(0, table(["区域", "负责人", "销售额"], cn), "join", "ok");
  });

  test("keeps East and Northeast rows apart and rejects swaps", () => {
    const rows = truth.join.map((r) => [DISPLAY[r.region], cap(r.regional_manager), money(r.total_sales)]);
    const eastIndex = truth.join.findIndex((r) => r.region === "east");
    const northeastIndex = truth.join.findIndex((r) => r.region === "northeast");
    [rows[eastIndex][2], rows[northeastIndex][2]] = [rows[northeastIndex][2], rows[eastIndex][2]];
    status(0, table(["区域", "区域负责人", "销售额"], rows), "join", "wrong", "answer_value_mismatch");
  });

  test("rejects a wrong or missing manager and missing region", () => {
    const rows = truth.join.map((r) => [DISPLAY[r.region], cap(r.regional_manager), money(r.total_sales)]);
    const east = rows.find((r) => r[0] === "East");
    east[1] = "Cathy";
    status(0, table(["区域", "区域负责人", "销售额"], rows), "join", "wrong", "join_manager_mismatch");
    const missingManager = truth.join.map((r) => [DISPLAY[r.region], cap(r.regional_manager), money(r.total_sales)]);
    missingManager[0] = [missingManager[0][0], "", missingManager[0][2]];
    status(0, table(["区域", "区域负责人", "销售额"], missingManager), "join", "wrong", "join_manager_missing");
    const partial = truth.join.slice(1).map((r) => [DISPLAY[r.region], cap(r.regional_manager), money(r.total_sales)]);
    status(0, table(["区域", "区域负责人", "销售额"], partial), "join", "wrong", "answer_region_missing");
  });

  test("uses the sales column, not an unrelated extra numeric column", () => {
    const good = truth.join.map((r) => [DISPLAY[r.region], cap(r.regional_manager), r.order_count, money(r.total_sales)]);
    status(0, table(["区域", "区域负责人", "订单数", "销售额"], good), "join", "ok");
    const bad = truth.join.map((r) => [DISPLAY[r.region], cap(r.regional_manager), r.order_count, String(r.order_count)]);
    status(0, table(["区域", "区域负责人", "订单数", "销售额"], bad), "join", "wrong", "answer_value_mismatch");
  });

  test("supports plain prose rows with Chinese aliases", () => {
    const prose = truth.join
      .map((r) => `${CN_REGION[r.region]}：${CN_MANAGER[r.regional_manager]}，销售额 ${money(r.total_sales)}`)
      .join("；");
    status(0, prose, "join", "ok");
  });
});

describe("unsupported input", () => {
  test("returns unknown instead of passing when format cannot be verified", () => {
    status(0, null, "join", "unknown", "unsupported_answer_format");
    status(0, "done", "unknown-kind", "unknown", "unsupported_kind");
    status(9, "x", "join", "unknown");
    status(0, "", "join", "wrong", "empty_final_answer");
  });
});
