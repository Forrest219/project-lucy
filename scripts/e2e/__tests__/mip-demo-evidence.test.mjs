import test from "node:test";
import assert from "node:assert/strict";

import { checkEvidence } from "../lib/mip-demo-evidence.mjs";
import { buildAgentTruth } from "../lib/mcp-inquiry-performance-agent-oracle.mjs";
import { loadDemoReference } from "../lib/mcp-inquiry-performance-demo-oracle.mjs";

const truth = buildAgentTruth(loadDemoReference());
const CONNECTION = "demo-mysql";
const NOV = "2025-11";
const DEC = "2025-12";

const round4 = (n) => Math.round(n * 1e4) / 1e4;
const sumSales = (rows) => round4(rows.reduce((sum, row) => sum + row.total_sales, 0));
const isReturned = (value) => value !== null && value !== undefined && String(value).trim() !== "";

const novFilter = [
  { field: "superstore_orders.order_date", op: "gte", value: "2025-11-01" },
  { field: "superstore_orders.order_date", op: "lt", value: "2025-12-01" }
];
const decFilter = [
  { field: "superstore_orders.order_date", op: "gte", value: "2025-12-01" },
  { field: "superstore_orders.order_date", op: "lt", value: "2026-01-01" }
];

function query(input, headers, rows, payloadExtra = {}) {
  return {
    input: { connectionId: CONNECTION, ...input },
    payload: { connectionId: CONNECTION, headers, rows, ...payloadExtra }
  };
}

function turnsOf(...turnQueries) {
  return turnQueries.map((queries) => ({ queries }));
}

function check(turnIndex, turns, kind) {
  return checkEvidence(turnIndex, turns, kind, truth);
}

const novSales = truth.months[NOV].total_sales;
const decSales = truth.months[DEC].total_sales;
const novRegions = truth.regions.filter((row) => row.month === NOV);
const returnedRows = truth.returns;
const returnedTrueRows = returnedRows.filter((row) => isReturned(row.returned));
const managerTrueRows = truth.managers.filter((row) => isReturned(row.returned));

// ---------------------------------------------------------------------------
// mom
// ---------------------------------------------------------------------------

test("mom: two month turns, third-turn reuse, exploration and extra columns", () => {
  const novQuery = query(
    { measures: ["superstore_orders.total_sales"], filters: novFilter },
    ["total_sales", "cnt"],
    [[novSales, 12]]
  );
  const decQuery = query(
    { measures: [{ name: "销售额", expr: "SUM(superstore_orders.sales)" }], filters: decFilter },
    ["销售额", "备注"],
    [[decSales, "ignored"]]
  );
  const exploreCount = query(
    { measures: ["superstore_orders.order_count"], filters: novFilter },
    ["order_count"],
    [[1000]]
  );
  const turns = turnsOf([exploreCount, novQuery], [exploreCount, decQuery], []);
  assert.deepEqual(check(0, turns, "mom"), { verdict: "correct", reason: "evidence_verified" });
  assert.deepEqual(check(1, turns, "mom"), { verdict: "correct", reason: "evidence_verified" });
  assert.deepEqual(check(2, turns, "mom"), { verdict: "correct", reason: "evidence_verified" });
});

test("mom: month granularity grouping validates the target month row", () => {
  const grouped = query(
    {
      measures: ["superstore_orders.total_sales"],
      dimensions: [{ field: "superstore_orders.order_date", granularity: "month" }],
      filters: []
    },
    ["month", "total_sales"],
    [[NOV, novSales], [DEC, decSales]]
  );
  assert.equal(check(0, turnsOf([grouped]), "mom").verdict, "correct");
  assert.equal(check(1, turnsOf([grouped]), "mom").verdict, "correct");

  const wrong = query(
    {
      measures: ["superstore_orders.total_sales"],
      dimensions: [{ field: "superstore_orders.order_date", granularity: "month" }]
    },
    ["month", "total_sales"],
    [[NOV, novSales + 1], [DEC, decSales]]
  );
  assert.deepEqual(check(0, turnsOf([wrong]), "mom"), { verdict: "wrong", reason: "tool_result_mismatch" });
});

test("mom: wrong value, wrong scope, missing evidence and strict source/connection", () => {
  const wrongValue = query(
    { measures: ["superstore_orders.total_sales"], filters: novFilter },
    ["total_sales"],
    [[novSales + 10]]
  );
  assert.deepEqual(check(0, turnsOf([wrongValue]), "mom"), { verdict: "wrong", reason: "tool_result_mismatch" });

  const wrongScope = query(
    {
      measures: ["superstore_orders.total_sales"],
      filters: [{ field: "superstore_orders.order_date", op: "gte", value: "2025-11-15" },
        { field: "superstore_orders.order_date", op: "lt", value: "2025-12-01" }]
    },
    ["total_sales"],
    [[novSales]]
  );
  assert.deepEqual(check(0, turnsOf([wrongScope]), "mom"), { verdict: "wrong", reason: "filter_scope_mismatch" });

  const novQuery = query({ measures: ["superstore_orders.total_sales"], filters: novFilter }, ["total_sales"], [[novSales]]);
  assert.deepEqual(check(1, turnsOf([novQuery], []), "mom"), { verdict: "unknown", reason: "evidence_missing" });

  const wrongConn = query(
    { measures: ["superstore_orders.total_sales"], filters: novFilter },
    ["total_sales"],
    [[novSales]],
    { connectionId: "other-mysql" }
  );
  assert.deepEqual(check(0, turnsOf([wrongConn]), "mom"), { verdict: "wrong", reason: "wrong_connection" });

  const wrongSource = query(
    { measures: ["superstore_people.sales"], filters: novFilter },
    ["total_sales"],
    [[novSales]]
  );
  assert.deepEqual(check(0, turnsOf([wrongSource]), "mom"), { verdict: "wrong", reason: "query_source_invalid" });

  const wrongExprSource = query(
    { measures: [{ name: "销售额", expr: "SUM(superstore_returns.sales)" }], filters: novFilter },
    ["销售额"],
    [[novSales]]
  );
  assert.deepEqual(check(0, turnsOf([wrongExprSource]), "mom"), { verdict: "wrong", reason: "query_source_invalid" });
});

test("mom: complete corrected evidence wins over an earlier exploratory anomaly", () => {
  const wrong = query({ measures: ["superstore_orders.total_sales"], filters: novFilter }, ["total_sales"], [[1]]);
  const right = query({ measures: ["superstore_orders.total_sales"], filters: novFilter }, ["total_sales"], [[novSales]]);
  const dec = query({ measures: ["superstore_orders.total_sales"], filters: decFilter }, ["total_sales"], [[decSales]]);
  assert.deepEqual(check(1, turnsOf([wrong, right], [dec]), "mom"), { verdict: "correct", reason: "evidence_verified" });
});

// ---------------------------------------------------------------------------
// region
// ---------------------------------------------------------------------------

test("region: November total, four-region sales and per-region margin (NULLIF expr)", () => {
  const total = query({ measures: ["superstore_orders.sales"], filters: novFilter }, ["total_sales"], [[novSales]]);
  const sales = query(
    {
      measures: [{ name: "销售额", expr: "SUM(superstore_orders.sales)" }],
      dimensions: [{ field: "superstore_orders.region" }],
      filters: novFilter
    },
    ["区域", "销售额", "cnt"],
    novRegions.map((row) => [row.region, row.total_sales, 3])
  );
  const margin = query(
    {
      measures: [{ name: "利润率", expr: "SUM(superstore_orders.profit) / NULLIF(SUM(superstore_orders.sales), 0)" }],
      dimensions: [{ field: "superstore_orders.region" }],
      filters: novFilter
    },
    ["region", "利润率"],
    novRegions.map((row) => [row.region, row.profit_margin])
  );
  const turns = turnsOf([total], [sales], [margin]);
  assert.deepEqual(check(0, turns, "region"), { verdict: "correct", reason: "evidence_verified" });
  assert.deepEqual(check(1, turns, "region"), { verdict: "correct", reason: "evidence_verified" });
  assert.deepEqual(check(2, turns, "region"), { verdict: "correct", reason: "evidence_verified" });
});

test("region: multi-step per-region queries and split profit/sales columns compose", () => {
  const total = query(
    { measures: ["superstore_orders.total_sales"], filters: novFilter },
    ["total_sales"],
    [[novSales]]
  );
  const east = novRegions.find((row) => row.region === "east");
  const others = novRegions.filter((row) => row.region !== "east");
  const eastQuery = query(
    {
      measures: ["superstore_orders.total_sales"],
      dimensions: [{ field: "superstore_orders.region" }],
      filters: [{ field: "superstore_orders.region", op: "eq", value: "East" }, ...novFilter]
    },
    ["region", "total_sales"],
    [[east.region, east.total_sales]]
  );
  const othersQuery = query(
    {
      measures: ["superstore_orders.total_sales"],
      dimensions: [{ field: "superstore_orders.region" }],
      filters: [{ field: "superstore_orders.region", op: "in", value: others.map((row) => row.region) }, ...novFilter]
    },
    ["region", "total_sales"],
    others.map((row) => [row.region, row.total_sales])
  );
  const splitMargin = query(
    {
      measures: [
        { name: "利润", expr: "SUM(superstore_orders.profit)" },
        { name: "销售额", expr: "SUM(superstore_orders.sales)" }
      ],
      dimensions: [{ field: "superstore_orders.region" }],
      filters: novFilter
    },
    ["region", "利润", "销售额"],
    novRegions.map((row) => [row.region, row.profit_margin * row.total_sales, row.total_sales])
  );
  const turns = turnsOf([total], [eastQuery, othersQuery], [splitMargin]);
  assert.deepEqual(check(2, turns, "region"), { verdict: "correct", reason: "evidence_verified" });
});

test("region: wrong region value, missing margin and wrong scope are distinguished", () => {
  const total = query({ measures: ["superstore_orders.total_sales"], filters: novFilter }, ["total_sales"], [[novSales]]);
  const badSales = query(
    { measures: ["superstore_orders.total_sales"], dimensions: [{ field: "superstore_orders.region" }], filters: novFilter },
    ["region", "total_sales"],
    novRegions.map((row, i) => [row.region, i === 0 ? row.total_sales + 1 : row.total_sales])
  );
  assert.deepEqual(check(1, turnsOf([total], [badSales]), "region"), { verdict: "wrong", reason: "tool_result_mismatch" });

  const sales = query(
    { measures: ["superstore_orders.total_sales"], dimensions: [{ field: "superstore_orders.region" }], filters: novFilter },
    ["region", "total_sales"],
    novRegions.map((row) => [row.region, row.total_sales])
  );
  assert.deepEqual(check(2, turnsOf([total], [sales], []), "region"), { verdict: "unknown", reason: "evidence_missing" });

  const badMargin = query(
    {
      measures: [{ name: "利润率", expr: "SUM(superstore_orders.profit)/SUM(superstore_orders.sales)" }],
      dimensions: [{ field: "superstore_orders.region" }],
      filters: novFilter
    },
    ["region", "利润率"],
    novRegions.map((row, i) => [row.region, i === 0 ? 0.5 : row.profit_margin])
  );
  assert.deepEqual(check(2, turnsOf([total], [sales], [badMargin]), "region"), { verdict: "wrong", reason: "tool_result_mismatch" });

  const decRegion = query(
    { measures: ["superstore_orders.total_sales"], dimensions: [{ field: "superstore_orders.region" }], filters: decFilter },
    ["region", "total_sales"],
    novRegions.map((row) => [row.region, row.total_sales])
  );
  assert.deepEqual(check(1, turnsOf([total], [decRegion]), "region"), { verdict: "wrong", reason: "filter_scope_mismatch" });

  const wrongDimSource = query(
    { measures: ["superstore_orders.total_sales"], dimensions: [{ field: "superstore_returns.region" }], filters: novFilter },
    ["region", "total_sales"],
    novRegions.map((row) => [row.region, row.total_sales])
  );
  assert.deepEqual(check(1, turnsOf([total], [wrongDimSource]), "region"), { verdict: "wrong", reason: "dimension_mismatch" });
});

// ---------------------------------------------------------------------------
// path
// ---------------------------------------------------------------------------

test("path: total, returned subset split and per-manager returned sales with Chinese aliases", () => {
  const total = query({ measures: ["superstore_orders.total_sales"], filters: [] }, ["total_sales"], [[truth.total.total_sales]]);
  const returnedSubset = query(
    {
      measures: [{ name: "销售额", expr: "SUM(superstore_orders.sales)" }],
      dimensions: [{ field: "superstore_returns.returned" }],
      filters: [{ field: "superstore_returns.returned", op: "eq", value: "是" }]
    },
    ["退货状态", "销售额"],
    [["是", sumSales(returnedTrueRows)]]
  );
  const managers = query(
    {
      measures: [{ name: "退货销售额", expr: "SUM(superstore_orders.sales)" }],
      dimensions: [
        { field: "superstore_people.regional_manager" },
        { field: "superstore_orders.region" },
        { field: "superstore_returns.returned" }
      ],
      filters: []
    },
    ["区域负责人", "区域", "退货状态", "退货销售额"],
    truth.managers.map((row) => [row.regional_manager, row.region, row.returned, row.total_sales])
  );
  const turns = turnsOf([total], [returnedSubset], [managers]);
  assert.deepEqual(check(0, turns, "path"), { verdict: "correct", reason: "evidence_verified" });
  assert.deepEqual(check(1, turns, "path"), { verdict: "correct", reason: "evidence_verified" });
  assert.deepEqual(check(2, turns, "path"), { verdict: "correct", reason: "evidence_verified" });
});

test("path: full region/returned split and returned-filter manager split are accepted", () => {
  const total = query({ measures: ["superstore_orders.total_sales"], filters: [] }, ["total_sales"], [[truth.total.total_sales]]);
  const split = query(
    {
      measures: ["superstore_orders.total_sales"],
      dimensions: [{ field: "superstore_orders.region" }, { field: "superstore_returns.returned" }],
      filters: []
    },
    ["region", "returned", "total_sales"],
    returnedRows.map((row) => [row.region, row.returned, row.total_sales])
  );
  const managers = query(
    {
      measures: [{ name: "sales", expr: "SUM(superstore_orders.sales)" }],
      dimensions: [{ field: "superstore_people.regional_manager" }, { field: "superstore_orders.region" }],
      filters: [{ field: "superstore_returns.returned", op: "eq", value: "是" }]
    },
    ["区域负责人", "区域", "sales"],
    managerTrueRows.map((row) => [row.regional_manager, row.region, row.total_sales])
  );
  assert.deepEqual(check(2, turnsOf([total], [split], [managers]), "path"), { verdict: "correct", reason: "evidence_verified" });
});

test("path: wrong manager pairing, missing returned subset and wrong scope", () => {
  const total = query({ measures: ["superstore_orders.total_sales"], filters: [] }, ["total_sales"], [[truth.total.total_sales]]);
  const returnedSubset = query(
    {
      measures: ["superstore_orders.total_sales"],
      dimensions: [{ field: "superstore_returns.returned" }],
      filters: [{ field: "superstore_returns.returned", op: "eq", value: "是" }]
    },
    ["returned", "total_sales"],
    [["是", sumSales(returnedTrueRows)]]
  );
  const swapped = query(
    {
      measures: ["superstore_orders.total_sales"],
      dimensions: [
        { field: "superstore_people.regional_manager" },
        { field: "superstore_orders.region" },
        { field: "superstore_returns.returned" }
      ]
    },
    ["regional_manager", "region", "returned", "total_sales"],
    managerTrueRows.map((row, i) => {
      const other = managerTrueRows[(i + 1) % managerTrueRows.length];
      return [other.regional_manager, row.region, row.returned, row.total_sales];
    })
  );
  assert.deepEqual(check(2, turnsOf([total], [returnedSubset], [swapped]), "path"), {
    verdict: "wrong", reason: "tool_result_mismatch"
  });

  const nullOnly = query(
    {
      measures: ["superstore_orders.total_sales"],
      dimensions: [{ field: "superstore_orders.region" }, { field: "superstore_returns.returned" }]
    },
    ["region", "returned", "total_sales"],
    returnedRows.filter((row) => !isReturned(row.returned)).map((row) => [row.region, row.returned, row.total_sales])
  );
  assert.deepEqual(check(1, turnsOf([total], [nullOnly]), "path"), { verdict: "unknown", reason: "evidence_missing" });

  const filteredTotal = query(
    {
      measures: ["superstore_orders.total_sales"],
      filters: [{ field: "superstore_orders.order_date", op: "gte", value: "2025-11-01" }]
    },
    ["total_sales"],
    [[truth.total.total_sales]]
  );
  assert.deepEqual(check(0, turnsOf([filteredTotal]), "path"), { verdict: "wrong", reason: "filter_scope_mismatch" });
});

// ---------------------------------------------------------------------------
// join
// ---------------------------------------------------------------------------

test("join: one paired query or two queries stitched by region", () => {
  const paired = query(
    {
      measures: ["superstore_orders.total_sales"],
      dimensions: [
        { field: "superstore_orders.region" },
        { field: "superstore_people.regional_manager" }
      ],
      filters: []
    },
    ["region", "regional_manager", "total_sales"],
    truth.join.map((row) => [row.region, row.regional_manager, row.total_sales])
  );
  assert.deepEqual(check(0, turnsOf([paired]), "join"), { verdict: "correct", reason: "evidence_verified" });

  const sales = query(
    {
      measures: ["superstore_orders.total_sales"],
      dimensions: [{ field: "superstore_orders.region" }],
      filters: []
    },
    ["region", "total_sales"],
    truth.join.map((row) => [row.region, row.total_sales])
  );
  const managers = query(
    {
      measures: [],
      dimensions: [
        { field: "superstore_orders.region" },
        { field: "superstore_people.regional_manager" }
      ],
      filters: []
    },
    ["region", "regional_manager"],
    truth.join.map((row) => [row.region, row.regional_manager])
  );
  assert.deepEqual(check(0, turnsOf([sales, managers]), "join"), { verdict: "correct", reason: "evidence_verified" });
});

test("join: swapped manager, global-only and missing pairing are rejected", () => {
  const rows = truth.join.map((row) => [row.region, row.regional_manager, row.total_sales]);
  const swapped = query(
    {
      measures: ["superstore_orders.total_sales"],
      dimensions: [
        { field: "superstore_orders.region" },
        { field: "superstore_people.regional_manager" }
      ]
    },
    ["region", "regional_manager", "total_sales"],
    rows.map((row, i) => [row[0], rows[(i + 1) % rows.length][1], row[2]])
  );
  assert.deepEqual(check(0, turnsOf([swapped]), "join"), { verdict: "wrong", reason: "tool_result_mismatch" });

  const globalOnly = query(
    { measures: ["superstore_orders.total_sales"], dimensions: [] },
    ["total_sales"],
    [[truth.total.total_sales]]
  );
  assert.deepEqual(check(0, turnsOf([globalOnly]), "join"), { verdict: "unknown", reason: "evidence_incomplete" });

  const salesOnly = query(
    { measures: ["superstore_orders.total_sales"], dimensions: [{ field: "superstore_orders.region" }] },
    ["region", "total_sales"],
    truth.join.map((row) => [row.region, row.total_sales])
  );
  assert.deepEqual(check(0, turnsOf([salesOnly]), "join"), { verdict: "unknown", reason: "evidence_incomplete" });
});
