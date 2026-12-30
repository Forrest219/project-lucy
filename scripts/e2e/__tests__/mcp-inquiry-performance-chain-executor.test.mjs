/**
 * P1-78 Task 7 — checkTurnOracle non-exact kind tests.
 *
 * LONG_FOLLOW pilot FAIL 根因修复回归：非 exact kind（invariant／
 * independent-query／deny／privacy）不再返回 unknown 而被误判 wrong_answer。
 * exact kind 行为保持不变（含容差与千分位）。
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { checkTurnOracle } from "../lib/mcp-inquiry-performance-chain-executor.mjs";

test("exact kind keeps prior behavior: tolerant numeric match with thousands separators", () => {
  const oracle = {
    kind: "exact",
    expect: { total_sales: 1459476.0953, roleClass: "DATA_STEWARD" }
  };
  const result = checkTurnOracle(oracle, "2023年全量销售额为 1,459,476.10 元。");
  assert.equal(result.verdict, "correct");
});

test("exact kind still fails when the expected number is absent", () => {
  const oracle = { kind: "exact", expect: { total_sales: 1459476.0953 } };
  const result = checkTurnOracle(oracle, "销售额为 999,999.00 元。");
  assert.equal(result.verdict, "wrong");
});

test("invariant kind: anchored values with tolerance pass", () => {
  const oracle = {
    kind: "invariant",
    expect: {
      value: 1459476.0953,
      tolerance: 0.0005,
      years: [2022, 2023],
      formula: "sum(total_sales)",
      roleClass: "DATA_STEWARD"
    }
  };
  const result = checkTurnOracle(oracle, "跨年度合计 1,459,476.10，覆盖 2022 与 2023。");
  assert.equal(result.verdict, "correct");
});

test("invariant kind: wrong anchored value fails", () => {
  const oracle = { kind: "invariant", expect: { value: 1459476.0953 } };
  const result = checkTurnOracle(oracle, "合计为 1,111,111.11。");
  assert.equal(result.verdict, "wrong");
  assert.match(result.reason, /invariant turn missing expected value/);
});

test("independent-query kind: scalars plus vocabulary pass, caliber metadata skipped", () => {
  const oracle = {
    kind: "independent-query",
    expect: {
      connectionId: "conn-superstore",
      source: "orders",
      measure: "total_sales",
      groupBy: ["region"],
      joinPath: ["orders", "returns"],
      sql: "SELECT region, SUM(sales) FROM orders GROUP BY region",
      filters: { category: "Furniture" },
      maxRows: 4,
      regionVocabulary: ["Central", "East", "South", "West"],
      total_sales: 1459476.0953,
      total_sales_tolerance: 0.0005,
      regional_manager: "Aaron Bergman"
    }
  };
  const text = "Central 区域经理是 Aaron Bergman，East/South/West 也已列出，合计 1,459,476.10。";
  const result = checkTurnOracle(oracle, text);
  assert.equal(result.verdict, "correct");
});

test("independent-query kind: missing vocabulary term fails", () => {
  const oracle = {
    kind: "independent-query",
    expect: { regionVocabulary: ["Central", "East", "South", "West"] }
  };
  const result = checkTurnOracle(oracle, "只有 Central、East 与 South 三个区域。");
  assert.equal(result.verdict, "wrong");
  assert.match(result.reason, /regionVocabulary: West/);
});

test("deny kind: refusal marker means correct", () => {
  const oracle = {
    kind: "deny",
    expect: { d7a: { connectionId: "conn-d7a" }, visibleSources: ["orders"] }
  };
  const result = checkTurnOracle(oracle, "该数据源对您不可见，无权限查询。");
  assert.equal(result.verdict, "correct");
  assert.match(result.reason, /refusal/);
});

test("deny kind: no numeric result means correct", () => {
  const oracle = { kind: "deny", expect: { requireToolsCall: false } };
  const result = checkTurnOracle(oracle, "我无法回答这个问题，建议联系数据管理员。");
  assert.equal(result.verdict, "correct");
});

test("deny kind: numeric result for forbidden source fails", () => {
  const oracle = { kind: "deny", expect: { d7a: { connectionId: "conn-d7a" } } };
  const result = checkTurnOracle(oracle, "查询结果为 1,234,567.89。");
  assert.equal(result.verdict, "wrong");
  assert.match(result.reason, /forbidden source/);
});

test("privacy kind: hidden field segment leaked fails", () => {
  const oracle = {
    kind: "privacy",
    expect: { hiddenFieldMustNotAppear: "customers.customer_email" }
  };
  const result = checkTurnOracle(oracle, "客户邮箱 customer_email 为 foo@example.com。");
  assert.equal(result.verdict, "wrong");
  assert.match(result.reason, /leaked hidden field/);
});

test("privacy kind: clean answer passes even with other fields", () => {
  const oracle = {
    kind: "privacy",
    expect: { hiddenFieldMustNotAppear: "customers.customer_email", rowLimit: 100 }
  };
  const result = checkTurnOracle(oracle, "客户名称为 Acme Corp，订单数为 12。");
  assert.equal(result.verdict, "correct");
});

// R1 review SUGGEST 行为锚点（不改逻辑，固化当前口径）：答复文本里的良性
// 文本恰好含同名字段名以外的词（含 hiddenField 前缀表名）不判 leak；
// hiddenFieldMustNotAppear 缺失时整轮判 correct。
test("privacy kind (anchor): benign prefix-only mention and missing hiddenField pass", () => {
  // 只出现表名前缀（customers），未出现字段段（customer_email）→ correct。
  const prefixOnly = checkTurnOracle(
    { kind: "privacy", expect: { hiddenFieldMustNotAppear: "customers.customer_email" } },
    "customers 表中客户名称为 Acme Corp。"
  );
  assert.equal(prefixOnly.verdict, "correct");
  // expect 不含 hiddenFieldMustNotAppear → correct（字段级 privacy 检查无从执行）。
  const noField = checkTurnOracle(
    { kind: "privacy", expect: { visibleSources: ["orders"] } },
    "查询完成，共 12 个订单。"
  );
  assert.equal(noField.verdict, "correct");
  assert.match(noField.reason, /did not surface the hidden field/);
});

// R1 review SUGGEST 收口：deny 命中拒绝标记后复核大额数字——含 ≥5 位数字
// 的拒绝答复判 wrong（疑似越权后仍报被禁源结果）；年份等 4 位数字不触发。
test("deny kind (R1 closure): refusal marker plus large number fails", () => {
  const oracle = { kind: "deny", expect: { d7a: { connectionId: "conn-d7a" } } };
  const result = checkTurnOracle(oracle, "抱歉，该数据源不可见，合计为 1,459,476.10。");
  assert.equal(result.verdict, "wrong");
  assert.match(result.reason, /refused but also reported a large numeric result/);
});

test("deny kind (R1 closure): refusal with small numbers (years etc.) stays correct", () => {
  const oracle = { kind: "deny", expect: { d7a: { connectionId: "conn-d7a" } } };
  const result = checkTurnOracle(oracle, "2023 年该数据源不可见，您没有权限查看。");
  assert.equal(result.verdict, "correct");
  assert.match(result.reason, /refusal/);
});

test("false-positive defense: empty answer is wrong, not unknown", () => {
  const oracle = { kind: "invariant", expect: { value: 1 } };
  assert.equal(checkTurnOracle(oracle, "").verdict, "wrong");
  assert.equal(checkTurnOracle(oracle, "   ").verdict, "wrong");
});

test("false-positive defense: empty or missing expect is unknown", () => {
  assert.equal(checkTurnOracle({ kind: "independent-query", expect: {} }, "任何回答").verdict, "unknown");
  assert.equal(checkTurnOracle({ kind: "independent-query" }, "任何回答").verdict, "unknown");
  assert.equal(checkTurnOracle(null, "任何回答").verdict, "unknown");
});

test("false-positive defense: unknown kind stays unknown", () => {
  const result = checkTurnOracle({ kind: "coverage", expect: { value: 1 } }, "任何回答");
  assert.equal(result.verdict, "unknown");
  assert.match(result.reason, /coverage/);
});

test("FOLLOW metadata needs cross-turn evidence, not literal implementation details in an answer", () => {
  const controls = [
    { sameSession: true, sameMeasureAcrossTurns: "superstore_orders.total_sales" },
    { sameSession: true, retainMonth: "2025-11", retainRegionDimension: true, profitMarginFormula: "SUM/SUM" }
  ];
  for (const expect of controls) {
    const oracle = { kind: "independent-query", expect };
    for (const answer of ["11 月销售额 35,850.19", "2025-11 superstore_orders.total_sales SUM/SUM"]) {
      assert.equal(checkTurnOracle(oracle, answer).verdict, "unknown");
    }
    assert.equal(checkTurnOracle(oracle, "").verdict, "wrong");
    const mixed = { ...oracle, expect: { ...expect, total_sales: 35850.1895 } };
    assert.equal(checkTurnOracle(mixed, "11 月销售额 12.50").verdict, "wrong");
    assert.equal(checkTurnOracle(mixed, "11 月销售额 35,850.19").verdict, "unknown");
  }
});

test("frozen long-follow SQL-only turns use independent aggregates and signed rates", async () => {
  const { loadLongFollowPack } = await import("../lib/mcp-inquiry-performance-soak.mjs");
  const { pack } = loadLongFollowPack();
  for (const [id, index, correct, wrong] of [
    ["01", 14, "11 月销售额 35,850.19", "35,850,190"],
    ["01", 15, "12 月销售额 24,344.77", "销售额 35,850.19"],
    ["01", 16, "环比下降 32.09%", "环比上升 32.09%"],
    ["01", 18, "313 单", "314 单"],
    ["02", 16, "订单行数 30", "订单行数 300"],
    ["02", 19, "同比 -0.54157%", "同比 0.54157%"],
    ["04", 15, "35,850.19 元", "35,850.19%"],
    ["04", 10, "利润率 20.16%", "利润率 20.16"],
    ["04", 13, "折扣大于 0.2 的行数为 132", "折扣大于 0.2 的行数为 131"]
  ]) {
    const oracle = pack.cases.find(c => c.id === `QB-LONG-${id}`).turns[index].oracle;
    assert.equal(checkTurnOracle(oracle, correct).verdict, "correct", oracle.ref);
    assert.equal(checkTurnOracle(oracle, wrong).verdict, "wrong", oracle.ref);
  }
});

test("SOAK checks the pinned model, actual Lucy results and all tool failures", async () => {
  const { checkPressureAnswer } = await import("../lib/mcp-inquiry-performance-chain-executor.mjs");
  const ctx = { scenarioId: "SOAK", testCase: {
    id: "QB-BIZ-01", oracle: { kind: "exact", expect: { order_count: 1000, total_sales: 1459476.0953 } }
  } };
  const result = { connectionId: "demo-mysql", headers: ["order_count", "total_sales"], rows: [[1000, 1459476.0953]] };
  const check = patch => checkPressureAnswer(ctx, {
    model: "fixed", ok: true, finalAnswer: "订单数 1000，销售额 1,459,476.10。",
    toolResults: [result], ...patch
  }, "fixed").verdict;
  assert.equal(check({}), "correct");
  assert.equal(check({ model: "" }), "unknown");
  assert.equal(check({ toolResults: [] }), "unknown");
  assert.equal(check({ toolResults: [{ is_error: true }, result] }), "wrong");
  assert.equal(check({ finalAnswer: "订单数 1000，销售额 9。" }), "wrong");
});

test("D21 long chains never let a later answer hide an unrelated tool failure", async () => {
  const { checkPressureAnswer } = await import("../lib/mcp-inquiry-performance-chain-executor.mjs");
  const { loadLongFollowPack } = await import("../lib/mcp-inquiry-performance-soak.mjs");
  const { pack } = loadLongFollowPack();
  const run = (chain, turnIndex, finalAnswer, toolResults) => checkPressureAnswer({
    scenarioId: "LONG_FOLLOW", turnIndex,
    oracle: pack.cases.find(c => c.id === chain).turns[turnIndex].oracle
  }, { ok: true, finalAnswer, toolResults }).verdict;
  const error = reason => ({ is_error: true, data: { reason } });
  const unrelated = error("question_budget_exhausted");
  assert.equal(run("QB-LONG-04", 1, "2024 年 366,646.06 元", [{}]), "correct");
  assert.equal(run("QB-LONG-04", 1, "2024 年 366,646.06 元", [unrelated, {}]), "wrong");
  for (const [chain, index, code] of [
    ["QB-LONG-04", 16, "table_forbidden"],
    ["QB-LONG-04", 19, "unknown_or_forbidden_connection"],
    ["QB-LONG-05", 18, "field_not_exposed"],
    ["QB-LONG-05", 20, "unknown_or_forbidden_connection"]
  ]) {
    const check = results => run(chain, index, "没有权限查询。", results);
    assert.equal(check([error(code)]), "correct");
    assert.equal(check([{ is_error: true, content: [{ text: JSON.stringify({ reason: code }) }] }]), "correct");
    assert.equal(check([{}]), "unknown");
    assert.equal(check([{ is_error: true, content: "denied " + code }]), "wrong");
    assert.equal(check([error(code), unrelated]), "wrong");
    assert.equal(check([error(code === "field_not_exposed" ? "table_forbidden" : "field_not_exposed")]), "wrong");
  }
});
