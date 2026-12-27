/**
 * Regression tests for share/ratio columns in return-amount answers.
 * A leading 占, trailing 占比 or % marks a ratio column: it must not be
 * mistaken for an amount column, and must not make the metric ambiguous.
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
const status = (answer, expected, reason, turn = 1, kind = "path") => {
  const res = checkAnswer(turn, answer, kind, truth);
  assert.equal(res.status, expected, `${JSON.stringify(answer)} -> ${JSON.stringify(res)}`);
  assert.match(res.reason, /^[a-z_]+$/);
  if (reason) assert.equal(res.reason, reason);
  return res;
};

const yesTotal = truth.returns.filter((r) => r.returned === "是").reduce((a, r) => a + r.total_sales, 0);
const noTotal = truth.returns.filter((r) => r.returned !== "是").reduce((a, r) => a + r.total_sales, 0);
const sum = (flag, field) => truth.returns.filter((r) => (r.returned === "是") === flag).reduce((a, r) => a + r[field], 0);
const yesOrders = sum(true, "order_count"), noOrders = sum(false, "order_count");
const total = truth.total.total_sales, totalOrders = truth.total.order_count;

describe("share columns in return amount tables", () => {
  test("accepts 类别 table with 占销售额 / 占订单数 ratio columns", () => {
    const headers = ["类别", "销售额", "订单数", "占销售额", "占订单数"];
    const rows = [
      ["已退货订单", money(yesTotal), yesOrders, pct(yesTotal / total), pct(yesOrders / totalOrders)],
      ["未退货订单", money(noTotal), noOrders, pct(noTotal / total), pct(noOrders / totalOrders)]
    ];
    status(table(headers, rows), "ok");
    // Ratio cells are ignored, so bogus percentages must not break the match.
    const bogusRatio = [
      ["已退货订单", money(yesTotal), yesOrders, "99.99%", "88.88%"],
      ["未退货订单", money(noTotal), noOrders, "12.34%", "56.78%"]
    ];
    status(table(headers, bogusRatio), "ok");
  });

  test("accepts 分组 table with 销售额占比 / 订单占比 ratio columns", () => {
    const headers = ["分组", "订单数", "销售额", "销售额占比", "订单占比"];
    const rows = [
      ["已退货", yesOrders, money(yesTotal), pct(yesTotal / total), pct(yesOrders / totalOrders)],
      ["未退货", noOrders, money(noTotal), pct(noTotal / total), pct(noOrders / totalOrders)]
    ];
    status(table(headers, rows), "ok");
  });

  test("treats suffix % and 占比 columns as ratios, not amounts", () => {
    const headers = ["类别", "销售额", "销售额%", "订单数%", "占订单数"];
    const rows = [
      ["已退货订单", money(yesTotal), pct(yesTotal / total), pct(yesOrders / totalOrders), pct(yesOrders / totalOrders)],
      ["未退货订单", money(noTotal), pct(noTotal / total), pct(noOrders / totalOrders), pct(noOrders / totalOrders)]
    ];
    status(table(headers, rows), "ok");
  });

  test("rejects swapped or unreturned amounts posing as returned sales", () => {
    const headers = ["类别", "销售额", "订单数", "占销售额", "占订单数"];
    const swapped = table(headers, [
      ["已退货订单", money(noTotal), yesOrders, pct(yesTotal / total), pct(yesOrders / totalOrders)],
      ["未退货订单", money(yesTotal), noOrders, pct(noTotal / total), pct(noOrders / totalOrders)]
    ]);
    status(swapped, "wrong", "answer_value_mismatch");
    // Unreturned sales alone must not satisfy the returned-sales question.
    const unreturnedAsReturned = table(["类别", "销售额"], [["已退货订单", money(noTotal)]]);
    status(unreturnedAsReturned, "wrong", "answer_value_mismatch");
    const onlyUnreturnedRow = table(["类别", "销售额"], [["未退货订单", money(noTotal)]]);
    status(onlyUnreturnedRow, "wrong", "returns_answer_missing");
  });

  test("ratio-only columns never serve as the returned amount", () => {
    const headers = ["类别", "占销售额", "占订单数"];
    const rows = [
      ["已退货订单", pct(yesTotal / total), pct(yesOrders / totalOrders)],
      ["未退货订单", pct(noTotal / total), pct(noOrders / totalOrders)]
    ];
    status(table(headers, rows), "wrong", "returns_answer_missing");
    const withSuffix = table(["类别", "订单数", "销售额%"], [["已退货订单", yesOrders, pct(yesTotal / total)]]);
    status(withSuffix, "wrong", "returns_answer_missing");
  });

  test("退货销售额占比 is a ratio and does not replace the sales column", () => {
    const headers = ["类别", "销售额", "退货销售额占比"];
    const rows = [
      ["已退货订单", money(yesTotal), pct(yesTotal / total)],
      ["未退货订单", money(noTotal), pct(noTotal / total)]
    ];
    status(table(headers, rows), "ok");
  });

  test("keeps rejecting genuinely ambiguous metric columns", () => {
    const headerless = `| 已退货 | ${yesTotal} | ${noTotal} | ${pct(yesTotal / total)} |`;
    status(headerless, "unknown", "ambiguous_metric_column");
    const twoSales = table(
      ["类别", "销售额", "订单销售额"],
      [
        ["已退货订单", money(yesTotal), money(yesTotal)],
        ["未退货订单", money(noTotal), money(noTotal)]
      ]
    );
    status(twoSales, "unknown", "ambiguous_metric_column");
  });
});

describe("other metrics unaffected by share role", () => {
  test("region sales table with share columns still passes", () => {
    const monthRows = truth.regions.filter((r) => r.month === "2025-11");
    const monthTotal = monthRows.reduce((a, r) => a + r.total_sales, 0);
    const display = { east: "East", "central south": "Central South", northeast: "Northeast", southwest: "Southwest" };
    const headers = ["区域", "订单数", "销售额", "销售额占比", "占销售额"];
    const rows = monthRows.map((r) => [
      display[r.region], r.order_count, money(r.total_sales),
      pct(r.total_sales / monthTotal), pct(r.total_sales / monthTotal)
    ]);
    status(table(headers, rows), "ok", undefined, 1, "region");
  });

  test("region margin answers still resolve the margin column", () => {
    const monthRows = truth.regions.filter((r) => r.month === "2025-11");
    const display = { east: "East", "central south": "Central South", northeast: "Northeast", southwest: "Southwest" };
    const headers = ["区域", "销售额", "利润率", "销售额占比"];
    const rows = monthRows.map((r) => [display[r.region], money(r.total_sales), pct(r.profit_margin), "10.00%"]);
    status(table(headers, rows), "ok", undefined, 2, "region");
  });
});
