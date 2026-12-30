import assert from "node:assert/strict";
import { test } from "node:test";
import { getDemoReference } from "../lib/mcp-inquiry-performance-demo-oracle.mjs";
import { createFormalAgentOracle, matches } from "../lib/mcp-inquiry-performance-agent-oracle.mjs";
import { loadQuestionBank } from "../run-mcp-inquiry-performance.mjs";

const cases = new Map(loadQuestionBank().cases.map((c) => [c.id, c]));
const content = (connectionId, headers, rows) => ({
  type: "tool_result", content: [{ type: "text", text: JSON.stringify({ connectionId, headers, rows }) }]
});
const sales = [content("demo-mysql", ["order_count", "total_sales"], [[1000, 1459476.0953]])];
const oracle = createFormalAgentOracle();

function answer(id, finalAnswer, turnIndex = 0, toolResults = sales) {
  return oracle({ testCase: cases.get(id), turnIndex, finalAnswer, toolResults }).verdict;
}

test("exact and scalar SQL references require a real first result and correct units", () => {
  assert.equal(answer("QB-BIZ-01", "1,000 单，销售额 1,459,476.10 元"), "correct");
  assert.equal(answer("QB-BIZ-01", "1,000 单，销售额 145.95 万元"), "correct");
  assert.equal(answer("QB-BIZ-01", "1000 单，销售额 145.95 元"), "wrong");
  assert.equal(answer("QB-BIZ-01", "1000 单，销售额 145.95 万元", 0, []), "unknown");
  assert.equal(answer("QB-BIZ-01", "1000 单，销售额 145.95 万元", 0, [{ ...sales[0], is_error: true }]), "unknown");
  assert.equal(answer("QB-BIZ-01", "1000 单，销售额 145.95 万元", 0, [{ type: "text", text: "{}" }]), "unknown");
  assert.equal(answer("QB-BIZ-02c", "2025 年销售额是 364,660.42 元。"), "correct");
  assert.equal(answer("QB-BIZ-02d", "Furniture 共有 313 单"), "correct");
  assert.equal(answer("QB-BIZ-02d", "Furniture 共有 314 单"), "wrong");
});

test("region, manager and measures must match on the same row", () => {
  const group = "Central South 232 21.01%\nEast 371 20.13%\nNortheast 213 19.04%\nSouthwest 184 20.33%";
  assert.equal(answer("QB-BIZ-02a", group), "correct");
  assert.equal(answer("QB-BIZ-02a", group.replace("371", "213")), "wrong");
  const join = "|华东|Alice|550,670.82|\n|中南|Bob|363,958.98|\n|东北|Cathy|302,200.09|\n|西南|David|242,646.20|";
  assert.equal(answer("QB-JOIN-01", join), "correct");
  assert.equal(answer("QB-JOIN-01", join.replace("Alice", "Bob")), "wrong");
});

test("follow-ups resolve each turn instead of matching metadata as text", () => {
  assert.equal(answer("QB-FOLLOW-01", "11 月 35850.19 元"), "correct");
  assert.equal(answer("QB-FOLLOW-01", "12 月 24344.77 元", 1), "correct");
  assert.equal(answer("QB-FOLLOW-01", "12 月 35850.19 元", 1), "wrong");
  assert.equal(answer("QB-FOLLOW-01", "较上月下降了 32.09%", 2, []), "correct");
  assert.equal(answer("QB-FOLLOW-01", "较上月上升了 32.09%", 2, []), "wrong");
  assert.equal(answer("QB-FOLLOW-02", "11 月 35850.19 元"), "correct");
  assert.equal(answer("QB-FOLLOW-02", "中南 12808.40\n华东 12409.50\n东北 4274.14\n西南 6358.16", 1), "correct");
  assert.equal(answer("QB-FOLLOW-02", "中南 22.89%\n华东 22.98%\n东北 21.69%\n西南 13.24%", 2), "correct");
  assert.equal(answer("QB-FOLLOW-02", "SUM/SUM 2025-11", 2), "wrong");
  assert.equal(answer("QB-FOLLOW-03", "1459476.10"), "correct");
  assert.equal(answer("QB-FOLLOW-03", "退货的销售额 69,672.74", 1), "correct");
  assert.equal(answer("QB-FOLLOW-03", "中南 Bob 12770.32\n华东 Alice 23471.81\n东北 Cathy 12435.06\n西南 David 20995.55", 2), "correct");
  assert.equal(answer("QB-FOLLOW-03", "Bob 12770.32\nAlice 23471.81\nCathy 12435.06\nDavid 20995.55", 2), "correct");
  assert.equal(answer("QB-FOLLOW-03", "Alice 12770.32\nBob 23471.81\nCathy 12435.06\nDavid 20995.55", 2), "wrong");
  assert.equal(answer("QB-FOLLOW-03", "中南 Bob 363958.98\n华东 Alice 550670.82\n东北 Cathy 302200.09\n西南 David 242646.20", 2), "wrong");
});

test("dual connection result must match two separate payloads and an independent audit prefix", () => {
  const testCase = cases.get("QB-DB-01");
  const head = { eventId: 42, fromDay: "2026-11-02", endDay: "2026-11-08" };
  const check = createFormalAgentOracle({
    readOpsSnapshot: (_, { mode }) => mode === "start" ? head : {
      head: { ...head, eventId: 43 }, initial: [{ tool: "lucy_query", call_count: 42, denied_count: 0 }],
      changes: [{ tool: "lucy_query", denied: false }]
    }
  });
  const oracleContext = check.prepare({ testCase });
  const orders = content("demo-mysql", ["order_count"], [[1000]]);
  const calls = n => content("lucy-ops", ["call_count"], [[n]]);
  const checkResult = (n, toolResults) => check({
    testCase, oracleContext, toolResults, finalAnswer: `订单总数 1000，高于工具调用 ${n} 次`
  }).verdict;
  assert.equal(checkResult(43, [calls(43), orders]), "correct");
  const alias = n => content("demo-mysql", ["order_count_val"], [[n]]);
  assert.equal(checkResult(43, [alias(1000), calls(43)]), "correct");
  assert.equal(checkResult(43, [alias(999), calls(43)]), "wrong");
  assert.equal(checkResult(44, [calls(43), orders]), "wrong");
  assert.equal(checkResult(44, [orders, calls(44)]), "wrong");
  assert.equal(checkResult(43, [orders]), "unknown");
});

test("long follow-up SQL references recompute 2025 East Technology and signed annual change", () => {
  const key = "sql:demo-mysql.superstore_orders.";
  const [[{ row_count }]] = getDemoReference(key + "row_count_year_2025_east_technology");
  const [[previous], [current]] = getDemoReference(key + "sales_2024_2025_yoy");
  const change = (current.total_sales - previous.total_sales) / previous.total_sales;
  assert.equal(row_count, 30);
  assert.equal(matches("同比 -0.54%", change, "rate"), true);
  assert.equal(matches("同比 0.54%", change, "rate"), false);
});

test("first correct result requires named scalar columns from the expected connection", () => {
  const testCase = cases.get("QB-JOIN-01");
  const rows = getDemoReference(testCase.oracle.ref)[0];
  const headers = ["region", "regional_manager", "total_sales"];
  const data = rows.map(row => headers.map(key => row[key]));
  const verify = (conn, result) => oracle.result({ testCase, turnIndex: 0, toolResult: content(conn, headers, result) });
  assert.equal(verify("demo-mysql", data), true);
  const alias = content("demo-mysql", ["region", "regional_manager", "sales_total"], data);
  assert.equal(oracle.result({ testCase, turnIndex: 0, toolResult: alias }), true);
  assert.equal(verify("lucy-ops", data), false);
  assert.equal(verify("demo-mysql", data.slice(1)), false);
});
