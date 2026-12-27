/**
 * Transposed returns metric tables: both 已退货 and 未退货 headers map to the
 * "returned" role, so the checker must bind the 已退货 column by header wording.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { checkAnswer } from "../lib/mip-demo-answer.mjs";
import { buildAgentTruth } from "../lib/mcp-inquiry-performance-agent-oracle.mjs";
import { loadDemoReference } from "../lib/mcp-inquiry-performance-demo-oracle.mjs";

const truth = buildAgentTruth(loadDemoReference());
const returns = truth.returns;
const total = truth.total.total_sales;
const totalOrders = truth.total.order_count;
const yesRows = returns.filter((r) => r.returned === "是");
const noRows = returns.filter((r) => r.returned !== "是");
const sum = (rows, field) => rows.reduce((a, r) => a + r[field], 0);
const yesTotal = sum(yesRows, "total_sales"), noTotal = sum(noRows, "total_sales");
const yesOrders = sum(yesRows, "order_count"), noOrders = sum(noRows, "order_count");
const fmt = (v) => Number(v).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const pct = (part, base, digits = 2) => `${((part / base) * 100).toFixed(digits)}%`;
const withShare = (v, share) => `${fmt(v)}（占 ${share}）`;
const table = (headers, rows) =>
  [`| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
const status = (answer, expected, reason) => {
  const res = checkAnswer(1, answer, "path", truth);
  assert.equal(res.status, expected, `${JSON.stringify(answer)} -> ${JSON.stringify(res)}`);
  assert.match(res.reason, /^[a-z_]+$/);
  if (reason) assert.equal(res.reason, reason);
};

const yesPct = pct(yesTotal, total);
const yesOrderPct = pct(yesOrders, totalOrders, 1);

describe("transposed returned/unreturned metric tables", () => {
  test("accepts the real transposed table and binds 已退货, not 未退货", () => {
    const answer = table(
      ["指标", "全部订单（有效行）", "已退货订单", "未退货（差额推算）"],
      [
        ["订单数", String(totalOrders), `${yesOrders}（占 ${yesOrderPct}）`, String(noOrders)],
        ["销售额", fmt(total), withShare(yesTotal, yesPct), fmt(noTotal)]
      ]
    );
    status(answer, "ok");
  });

  test("accepts swapped 未退货/已退货 columns by header semantics", () => {
    const answer = table(
      ["指标", "全部订单（有效行）", "未退货（差额推算）", "已退货订单"],
      [
        ["订单数", String(totalOrders), String(noOrders), `${yesOrders}（占 ${yesOrderPct}）`],
        ["销售额", fmt(total), fmt(noTotal), withShare(yesTotal, yesPct)]
      ]
    );
    status(answer, "ok");
  });

  test("rejects two 已退货 columns instead of taking the first", () => {
    const answer = table(
      ["指标", "全部订单（有效行）", "已退货订单", "已退货笔数"],
      [
        ["订单数", String(totalOrders), String(yesOrders), String(yesOrders)],
        ["销售额", fmt(total), withShare(yesTotal, yesPct), fmt(yesTotal)]
      ]
    );
    status(answer, "unknown", "ambiguous_metric_column");
  });

  test("rejects a transposed table without any 已退货 column", () => {
    const answer = table(
      ["指标", "全部订单（有效行）", "未退货（差额推算）"],
      [
        ["订单数", String(totalOrders), String(noOrders)],
        ["销售额", fmt(total), fmt(noTotal)]
      ]
    );
    status(answer, "wrong", "returns_answer_missing");
  });
});
