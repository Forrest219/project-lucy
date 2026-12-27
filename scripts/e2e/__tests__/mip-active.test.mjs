import test from "node:test";
import assert from "node:assert/strict";

import { checkEvidence } from "../lib/mip-demo-evidence.mjs";
import { buildAgentTruth } from "../lib/mcp-inquiry-performance-agent-oracle.mjs";
import { loadDemoReference } from "../lib/mcp-inquiry-performance-demo-oracle.mjs";

const truth = buildAgentTruth(loadDemoReference());
const CONNECTION = "demo-mysql";

const sumSales = (rows) => Math.round(rows.reduce((sum, row) => sum + row.total_sales, 0) * 1e4) / 1e4;
const returnedTrueRows = truth.returns.filter((row) => row.returned === "是");
const managerTrueRows = truth.managers.filter((row) => row.returned === "是");

const activeOrders = { field: "superstore_orders.is_deleted", op: "eq", value: 0 };
const activePeople = { field: "superstore_people.is_deleted", op: "eq", value: 0 };
const activeReturns = { field: "superstore_returns.is_deleted", op: "eq", value: 0 };

function query(input, headers, rows) {
  return {
    input: { connectionId: CONNECTION, ...input },
    payload: { connectionId: CONNECTION, headers, rows }
  };
}

function turnsOf(...turnQueries) {
  return turnQueries.map((queries) => ({ queries }));
}

function check(turnIndex, turns, kind) {
  return checkEvidence(turnIndex, turns, kind, truth);
}

test("active rows: exact is_deleted = 0 filters and auxiliary row_id count are accepted", () => {
  const total = query(
    { measures: ["superstore_orders.total_sales"], filters: [activeOrders] },
    ["total_sales"],
    [[truth.total.total_sales]]
  );
  const returnedSubset = query(
    {
      measures: [
        { name: "销售额", expr: "SUM(superstore_orders.sales)" },
        "count(superstore_orders.row_id)"
      ],
      dimensions: [{ field: "superstore_returns.returned" }],
      filters: [activeOrders, activeReturns]
    },
    ["退货状态", "销售额", "订单数"],
    [["是", sumSales(returnedTrueRows), 1]]
  );
  const managers = query(
    {
      measures: [
        { name: "退货销售额", expr: "SUM(superstore_orders.sales)" },
        { name: "行数", expr: "COUNT( superstore_orders.row_id ) AS row_count" }
      ],
      dimensions: [
        { field: "superstore_people.regional_manager" },
        { field: "superstore_orders.region" },
        { field: "superstore_returns.returned" }
      ],
      filters: [activePeople, activeReturns]
    },
    ["区域负责人", "区域", "退货状态", "退货销售额", "row_count"],
    managerTrueRows.map((row) => [row.regional_manager, row.region, row.returned, row.total_sales, 1])
  );
  const turns = turnsOf([total], [returnedSubset], [managers]);
  assert.deepEqual(check(0, turns, "path"), { verdict: "correct", reason: "evidence_verified" });
  assert.deepEqual(check(1, turns, "path"), { verdict: "correct", reason: "evidence_verified" });
  assert.deepEqual(check(2, turns, "path"), { verdict: "correct", reason: "evidence_verified" });
});

test("active rows: returns.is_deleted = 0 is the returned subset, never the full total", () => {
  const returnedTotal = sumSales(returnedTrueRows);
  const fullAsReturned = query(
    { measures: ["superstore_orders.total_sales"], filters: [activeReturns] },
    ["total_sales"],
    [[truth.total.total_sales]]
  );
  assert.deepEqual(check(0, turnsOf([fullAsReturned]), "path"), {
    verdict: "wrong", reason: "tool_result_mismatch"
  });

  const subsetAsTotal = query(
    { measures: ["superstore_orders.total_sales"], filters: [activeReturns] },
    ["total_sales"],
    [[returnedTotal]]
  );
  assert.deepEqual(check(0, turnsOf([subsetAsTotal]), "path"), {
    verdict: "unknown", reason: "evidence_missing"
  });

  const total = query({ measures: ["superstore_orders.total_sales"], filters: [] }, ["total_sales"], [[truth.total.total_sales]]);
  const scalarReturned = query(
    { measures: ["superstore_orders.total_sales"], filters: [activeReturns] },
    ["total_sales"],
    [[returnedTotal]]
  );
  const managers = query(
    {
      measures: [{ name: "销售额", expr: "SUM(superstore_orders.sales)" }],
      dimensions: [
        { field: "superstore_people.regional_manager" },
        { field: "superstore_orders.region" }
      ],
      filters: [activePeople, activeReturns]
    },
    ["区域负责人", "区域", "销售额"],
    managerTrueRows.map((row) => [row.regional_manager, row.region, row.total_sales])
  );
  assert.deepEqual(check(2, turnsOf([total], [scalarReturned], [managers]), "path"), {
    verdict: "correct", reason: "evidence_verified"
  });
});

test("active rows: only exact is_deleted = 0 on the three fixed tables is accepted", () => {
  const withFilter = (filter) => query(
    { measures: ["superstore_orders.total_sales"], filters: [filter] },
    ["total_sales"],
    [[truth.total.total_sales]]
  );
  const rejected = [
    { field: "superstore_categories.is_deleted", op: "eq", value: 0 },
    { field: "is_deleted", op: "eq", value: 0 },
    { field: "superstore_returns.is_deleted", op: "eq", value: 1 },
    { field: "superstore_returns.is_deleted", op: "ne", value: 0 },
    { field: "superstore_people.is_deleted", op: "in", value: [0] },
    { field: "superstore_orders.is_deleted", op: "eq", value: "1" },
    "superstore_returns.is_deleted = 1",
    "superstore_returns.is_deleted >= 0"
  ];
  for (const filter of rejected) {
    assert.deepEqual(check(0, turnsOf([withFilter(filter)]), "path"), {
      verdict: "wrong", reason: "query_source_invalid"
    });
  }
});

test("auxiliary count: only exact count(superstore_orders.row_id) is accepted and never supplies sales", () => {
  const returnedTotal = sumSales(returnedTrueRows);
  const total = query({ measures: ["superstore_orders.total_sales"], filters: [] }, ["total_sales"], [[truth.total.total_sales]]);

  const rejectedExprs = [
    "SUM(superstore_orders.row_id)",
    "COUNT(DISTINCT superstore_orders.row_id)",
    "COUNT(superstore_people.row_id)",
    "COUNT(row_id)",
    "COUNT(superstore_orders.row_id) + 1"
  ];
  for (const expr of rejectedExprs) {
    const bad = query(
      {
        measures: ["superstore_orders.total_sales", { name: "cnt", expr }],
        dimensions: [{ field: "superstore_returns.returned" }],
        filters: [activeReturns]
      },
      ["returned", "total_sales", "cnt"],
      [["是", returnedTotal, 1]]
    );
    assert.deepEqual(check(0, turnsOf([bad]), "path"), {
      verdict: "wrong", reason: "query_source_invalid"
    });
  }

  const countOnlyAsSales = query(
    {
      measures: [{ name: "销售额", expr: "COUNT(superstore_orders.row_id)" }],
      dimensions: [{ field: "superstore_returns.returned" }],
      filters: [activeReturns]
    },
    ["returned", "销售额"],
    [["是", returnedTotal]]
  );
  assert.deepEqual(check(1, turnsOf([total], [countOnlyAsSales]), "path"), {
    verdict: "unknown", reason: "evidence_missing"
  });

  const countColumnInsteadOfSales = query(
    {
      measures: [
        { name: "销售额", expr: "SUM(superstore_orders.sales)" },
        { name: "订单数", expr: "count(superstore_orders.row_id)" }
      ],
      dimensions: [{ field: "superstore_returns.returned" }],
      filters: [activeReturns]
    },
    ["returned", "销售额", "订单数"],
    [["是", 1, returnedTotal]]
  );
  assert.deepEqual(check(1, turnsOf([total], [countColumnInsteadOfSales]), "path"), {
    verdict: "wrong", reason: "tool_result_mismatch"
  });
});
