import test from "node:test";
import assert from "node:assert/strict";

import { checkEvidence } from "../lib/mip-demo-evidence.mjs";
import { buildAgentTruth } from "../lib/mcp-inquiry-performance-agent-oracle.mjs";
import { loadDemoReference } from "../lib/mcp-inquiry-performance-demo-oracle.mjs";

const truth = buildAgentTruth(loadDemoReference());
const CONNECTION = "demo-mysql";
const round4 = (n) => Math.round(n * 1e4) / 1e4;
const sumSales = (rows) => round4(rows.reduce((sum, row) => sum + row.total_sales, 0));

function query(input, headers, rows) {
  return {
    input: { connectionId: CONNECTION, ...input },
    payload: { connectionId: CONNECTION, headers, rows }
  };
}

const turnsOf = (...turnQueries) => turnQueries.map((queries) => ({ queries }));
const check = (turnIndex, turns) => checkEvidence(turnIndex, turns, "path", truth);

const MEASURES = [
  { name: "total_sales", expr: "sum(superstore_orders.sales)" },
  { name: "returned_sales", expr: "sum(case when superstore_returns.id is not null then superstore_orders.sales end)" },
  { name: "order_count", expr: "count(distinct superstore_orders.order_id)" },
  { name: "returned_order_count", expr: "count(distinct case when superstore_returns.id is not null then superstore_orders.order_id end)" }
];
const DIMENSIONS = [
  { field: "superstore_people.regional_manager" },
  { field: "superstore_people.region" }
];
const HEADERS = ["regional_manager", "region", "total_sales", "returned_sales", "order_count", "returned_order_count"];

// Fixed-fixture truth for the conditional query: full and returned sales per
// (region, manager), grouped from the independent agent truth rows only.
const pairs = new Map();
for (const row of truth.managers) {
  const key = `${row.region}\u0000${row.regional_manager}`;
  const entry = pairs.get(key) ?? {
    region: row.region, regional_manager: row.regional_manager,
    total_sales: 0, returned_sales: 0, order_count: 0, returned_order_count: 0
  };
  entry.total_sales += row.total_sales;
  entry.order_count += row.order_count;
  if (row.returned === "是") {
    entry.returned_sales += row.total_sales;
    entry.returned_order_count += row.order_count;
  }
  pairs.set(key, entry);
}
const pairRows = [...pairs.values()].map((entry) => ({
  ...entry,
  total_sales: round4(entry.total_sales),
  returned_sales: round4(entry.returned_sales)
}));
const toRows = (rows) => rows.map((row) => [
  row.regional_manager, row.region, row.total_sales, row.returned_sales, row.order_count, row.returned_order_count
]);
const defaultRows = toRows(pairRows);

function conditionalInput(patch = {}) {
  return {
    measures: MEASURES,
    dimensions: DIMENSIONS,
    segments: ["superstore_orders.active_rows"],
    order_by: [{ field: "total_sales", direction: "desc" }],
    ...patch
  };
}

const conditional = (options = {}) => query(
  conditionalInput(options.input),
  options.headers ?? HEADERS,
  options.rows ?? defaultRows
);

const total = query(
  { measures: ["superstore_orders.total_sales"], filters: [] },
  ["total_sales"],
  [[truth.total.total_sales]]
);
const returnedTrueRows = truth.returns.filter((row) => row.returned === "是");
const scalarReturned = query(
  {
    measures: ["superstore_orders.total_sales"],
    segments: ["superstore_orders.active_rows"],
    filters: [{ field: "superstore_returns.is_deleted", op: "eq", value: 0 }]
  },
  ["total_sales"],
  [[sumSales(returnedTrueRows)]]
);

const base = (thirdQueries) => turnsOf([total], [scalarReturned], thirdQueries);

test("conditional: real third-round FOLLOW_JOIN shape completes path proof", () => {
  assert.equal(pairRows.length, 4);
  assert.deepEqual(check(2, base([conditional()])), {
    verdict: "correct", reason: "evidence_verified"
  });
  // Repeating the same conditional proof in the same round still verifies.
  assert.deepEqual(check(2, base([conditional(), conditional()])), {
    verdict: "correct", reason: "evidence_verified"
  });
});

test("conditional: case, whitespace, dimension/header order and measure aliases normalize", () => {
  const spacedMeasures = [
    { name: "total_sales", expr: "SUM( superstore_orders.sales )" },
    {
      name: "returned_sales",
      expr: "SUM(  CASE WHEN superstore_returns.id IS NOT NULL THEN superstore_orders.sales END  )"
    },
    { name: "order_count", expr: "count( distinct superstore_orders.order_id )" },
    {
      name: "returned_order_count",
      expr: "COUNT( DISTINCT CASE WHEN superstore_returns.id is NOT NULL THEN superstore_orders.order_id END )"
    }
  ];
  assert.deepEqual(check(2, base([conditional({ input: { measures: spacedMeasures } })])), {
    verdict: "correct", reason: "evidence_verified"
  });

  const reorderedInput = {
    measures: MEASURES,
    dimensions: [{ field: "superstore_people.region" }, { field: "superstore_people.regional_manager" }],
    segments: ["superstore_orders.active_rows"]
  };
  const reorderedHeaders = ["region", "regional_manager", "returned_sales", "total_sales", "returned_order_count", "order_count"];
  const reorderedRows = pairRows.map((row) => [
    row.region, row.regional_manager, row.returned_sales, row.total_sales, row.returned_order_count, row.order_count
  ]);
  assert.deepEqual(check(2, base([conditional({ input: reorderedInput, headers: reorderedHeaders, rows: reorderedRows })])), {
    verdict: "correct", reason: "evidence_verified"
  });

  const aliasedMeasures = [
    { name: "总销售额", expr: "sum(superstore_orders.sales)" },
    { name: "退货销售额", expr: "sum(case when superstore_returns.id is not null then superstore_orders.sales end)" },
    { name: "订单数", expr: "count(distinct superstore_orders.order_id)" },
    { name: "退货订单数", expr: "count(distinct case when superstore_returns.id is not null then superstore_orders.order_id end)" }
  ];
  const aliasedHeaders = ["区域负责人", "区域", "总销售额", "退货销售额", "订单数", "退货订单数"];
  const aliasedRows = pairRows.map((row) => [
    row.regional_manager, row.region, row.total_sales, row.returned_sales, row.order_count, row.returned_order_count
  ]);
  assert.deepEqual(check(2, base([conditional({ input: { measures: aliasedMeasures }, headers: aliasedHeaders, rows: aliasedRows })])), {
    verdict: "correct", reason: "evidence_verified"
  });
});

test("conditional: fixed CASE shape rejects reversed condition, wrong tables and other SQL", () => {
  const cases = [
    "sum(case when superstore_returns.id is null then superstore_orders.sales end)",
    "sum(case when superstore_returns.id is not null then superstore_orders.profit end)",
    "sum(case when superstore_orders.id is not null then superstore_orders.sales end)",
    "sum(case when superstore_returns.order_id is not null then superstore_orders.sales end)",
    "sum(case when superstore_returns.id is not null then superstore_returns.sales end)",
    "sum(case when superstore_returns.id is not null then superstore_orders.sales else 0 end)",
    "sum(case when superstore_returns.id is not null and superstore_orders.is_deleted = 0 then superstore_orders.sales end)"
  ];
  for (const expr of cases) {
    const measures = MEASURES.map((entry) => (entry.name === "returned_sales" ? { ...entry, expr } : entry));
    assert.deepEqual(check(2, base([conditional({ input: { measures } })])), {
      verdict: "wrong", reason: "query_source_invalid"
    }, expr);
  }
});

test("conditional: forged aliases and total-only columns never complete", () => {
  const forgedFullExpr = [
    { name: "total_sales", expr: "sum(superstore_orders.sales)" },
    { name: "returned_sales", expr: "sum(superstore_orders.sales)" },
    { name: "order_count", expr: "count(distinct superstore_orders.order_id)" },
    { name: "returned_order_count", expr: "count(distinct superstore_orders.order_id)" }
  ];
  assert.deepEqual(check(2, base([conditional({ input: { measures: forgedFullExpr } })])), {
    verdict: "wrong", reason: "dimension_mismatch"
  });

  const sqlAliasForged = [
    { name: "total_sales", expr: "sum(superstore_orders.sales)" },
    { name: "returned_sales", expr: "sum(superstore_orders.sales) as returned_sales" },
    { name: "order_count", expr: "count(distinct superstore_orders.order_id)" },
    { name: "returned_order_count", expr: "count(distinct superstore_orders.order_id)" }
  ];
  assert.deepEqual(check(2, base([conditional({ input: { measures: sqlAliasForged } })])), {
    verdict: "wrong", reason: "dimension_mismatch"
  });

  // Total-only proof: the returned column is present in the payload but no
  // fixed returned-sales measure was requested.
  const totalOnlyMeasures = MEASURES.filter((entry) => entry.name !== "returned_sales");
  assert.deepEqual(check(2, base([conditional({ input: { measures: totalOnlyMeasures } })])), {
    verdict: "wrong", reason: "dimension_mismatch"
  });

  // A generic whitelisted aggregate named returned_sales is not the fixed
  // returned-sales CASE shape and cannot supply returned evidence.
  const genericNamedReturned = MEASURES.map((entry) =>
    (entry.name === "returned_sales" ? { ...entry, expr: "count(distinct superstore_orders.sales)" } : entry));
  assert.deepEqual(check(2, base([conditional({ input: { measures: genericNamedReturned } })])), {
    verdict: "wrong", reason: "dimension_mismatch"
  });
});

test("conditional: both columns are independently required and exact", () => {
  const badTotal = pairRows.map((row, i) =>
    (i === 0 ? { ...row, total_sales: round4(row.total_sales + 1) } : row));
  assert.deepEqual(check(2, base([conditional({ rows: toRows(badTotal) })])), {
    verdict: "wrong", reason: "tool_result_mismatch"
  });

  const badReturned = pairRows.map((row, i) =>
    (i === 0 ? { ...row, returned_sales: round4(row.returned_sales + 1) } : row));
  assert.deepEqual(check(2, base([conditional({ rows: toRows(badReturned) })])), {
    verdict: "wrong", reason: "tool_result_mismatch"
  });

  // Returned column repeats the full total instead of the returned subset.
  const fullAsReturned = pairRows.map((row) => ({ ...row, returned_sales: row.total_sales }));
  assert.deepEqual(check(2, base([conditional({ rows: toRows(fullAsReturned) })])), {
    verdict: "wrong", reason: "tool_result_mismatch"
  });

  // Swapped column values.
  const swappedColumns = pairRows.map((row) => ({ ...row, total_sales: row.returned_sales, returned_sales: row.total_sales }));
  assert.deepEqual(check(2, base([conditional({ rows: toRows(swappedColumns) })])), {
    verdict: "wrong", reason: "tool_result_mismatch"
  });
});

test("conditional: identity, completeness, duplicates and narrowed scopes stay rejected", () => {
  const missing = toRows(pairRows.slice(0, 3));
  assert.deepEqual(check(2, base([conditional({ rows: missing })])), {
    verdict: "unknown", reason: "evidence_incomplete"
  });

  const duplicate = [...toRows(pairRows).slice(0, 3), toRows(pairRows)[0]];
  assert.deepEqual(check(2, base([conditional({ rows: duplicate })])), {
    verdict: "wrong", reason: "tool_result_mismatch"
  });

  const swappedManager = toRows(pairRows).map((row, i) => {
    const other = pairRows[(i + 1) % pairRows.length];
    return [other.regional_manager, row[1], row[2], row[3], row[4], row[5]];
  });
  assert.deepEqual(check(2, base([conditional({ rows: swappedManager })])), {
    verdict: "wrong", reason: "tool_result_mismatch"
  });

  const foreignRow = [...toRows(pairRows), ["ghost manager", "east", 1, 1, 1, 1]];
  assert.deepEqual(check(2, base([conditional({ rows: foreignRow })])), {
    verdict: "wrong", reason: "tool_result_mismatch"
  });

  // Narrowing filter (filtered subset) cannot stand in for the full mapping.
  const narrowed = conditional({
    input: {
      filters: [{ field: "superstore_people.region", op: "eq", value: pairRows[0].region }]
    },
    rows: toRows(pairRows.slice(0, 1))
  });
  assert.deepEqual(check(2, base([narrowed])), {
    verdict: "unknown", reason: "evidence_missing"
  });

  // Unrecognized segment is not part of the fixed active_rows fixture shape.
  const badSegment = conditional({ input: { segments: ["superstore_returns.returned_rows"] } });
  assert.deepEqual(check(2, base([badSegment])), {
    verdict: "unknown", reason: "query_structure_unrecognized"
  });

  const narrowedDimension = conditional({
    input: { dimensions: [{ field: "superstore_people.region" }] },
    headers: ["region", "total_sales", "returned_sales"],
    rows: pairRows.map((row) => [row.region, row.total_sales, row.returned_sales])
  });
  assert.deepEqual(check(2, base([narrowedDimension])), {
    verdict: "wrong", reason: "dimension_mismatch"
  });
});

test("conditional: existing total and returned evidence remain required", () => {
  assert.deepEqual(check(2, turnsOf([], [scalarReturned], [conditional()])), {
    verdict: "unknown", reason: "evidence_missing"
  });
  assert.deepEqual(check(2, turnsOf([total], [], [conditional()])), {
    verdict: "unknown", reason: "evidence_missing"
  });
  assert.deepEqual(check(2, turnsOf([total], [scalarReturned], [])), {
    verdict: "unknown", reason: "evidence_missing"
  });
});
