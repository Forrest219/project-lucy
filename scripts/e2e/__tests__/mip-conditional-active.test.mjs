import test from "node:test";
import assert from "node:assert/strict";

import { checkEvidence } from "../lib/mip-demo-evidence.mjs";
import { buildAgentTruth } from "../lib/mcp-inquiry-performance-agent-oracle.mjs";
import { loadDemoReference } from "../lib/mcp-inquiry-performance-demo-oracle.mjs";

const truth = buildAgentTruth(loadDemoReference());
const CONNECTION = "demo-mysql";
const round4 = (n) => Math.round(n * 1e4) / 1e4;
const sumSales = (rows) => round4(rows.reduce((sum, row) => sum + row.total_sales, 0));

const ACTIVE_RETURNED_SALES =
  "sum(case when superstore_returns.order_id is not null and superstore_returns.is_deleted = 0 then superstore_orders.sales end)";
const ACTIVE_RETURNED_ORDER_COUNT =
  "count(distinct case when superstore_returns.order_id is not null and superstore_returns.is_deleted = 0 then superstore_orders.order_id end)";
const LEGACY_RETURNED_SALES =
  "sum(case when superstore_returns.id is not null then superstore_orders.sales end)";
const LEGACY_RETURNED_ORDER_COUNT =
  "count(distinct case when superstore_returns.id is not null then superstore_orders.order_id end)";

function query(input, headers, rows) {
  return {
    input: { connectionId: CONNECTION, ...input },
    payload: { connectionId: CONNECTION, headers, rows }
  };
}

const turnsOf = (...turnQueries) => turnQueries.map((queries) => ({ queries }));
const check = (turnIndex, turns) => checkEvidence(turnIndex, turns, "path", truth);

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

const OBJECT_MEASURES = [
  { name: "total_sales", expr: "sum(superstore_orders.sales)" },
  { name: "returned_sales", expr: ACTIVE_RETURNED_SALES },
  { name: "order_count", expr: "count(distinct superstore_orders.order_id)" },
  { name: "returned_order_count", expr: ACTIVE_RETURNED_ORDER_COUNT }
];

function conditionalInput(patch = {}) {
  return {
    measures: OBJECT_MEASURES,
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

test("conditional active: real measured shape with total_sales/order_count strings completes path proof", () => {
  assert.equal(pairRows.length, 4);
  // The real tool emits qualified string measures alongside the active CASE
  // aggregates, over manager/region with active_rows.
  const measured = conditional({
    input: {
      measures: [
        "superstore_orders.total_sales",
        { name: "returned_sales", expr: ACTIVE_RETURNED_SALES },
        "superstore_orders.order_count",
        { name: "returned_order_count", expr: ACTIVE_RETURNED_ORDER_COUNT }
      ]
    }
  });
  assert.deepEqual(check(2, base([measured])), {
    verdict: "correct", reason: "evidence_verified"
  });

  const plainObjects = conditional({
    input: {
      measures: [
        { name: "total_sales", expr: "sum(superstore_orders.sales)" },
        { name: "returned_sales", expr: ACTIVE_RETURNED_SALES },
        { name: "order_count", expr: "count(distinct superstore_orders.order_id)" },
        { name: "returned_order_count", expr: ACTIVE_RETURNED_ORDER_COUNT }
      ]
    }
  });
  assert.deepEqual(check(2, base([plainObjects])), {
    verdict: "correct", reason: "evidence_verified"
  });
});

test("conditional active: case and whitespace only normalize; both CASE predicates accepted", () => {
  const varied = [
    { name: "total_sales", expr: "SUM( superstore_orders.sales )" },
    {
      name: "returned_sales",
      expr: "SUM(\n  CASE WHEN superstore_returns.order_id IS NOT NULL\n  AND superstore_returns.is_deleted = 0\n  THEN superstore_orders.sales END\n)"
    },
    { name: "order_count", expr: "count( distinct superstore_orders.order_id )" },
    {
      name: "returned_order_count",
      expr: "COUNT( DISTINCT CASE WHEN superstore_returns.ORDER_ID is NOT null AND superstore_returns.IS_DELETED=0 THEN superstore_orders.order_id END )"
    }
  ];
  assert.deepEqual(check(2, base([conditional({ input: { measures: varied } })])), {
    verdict: "correct", reason: "evidence_verified"
  });

  const legacy = [
    { name: "total_sales", expr: "sum(superstore_orders.sales)" },
    { name: "returned_sales", expr: LEGACY_RETURNED_SALES },
    { name: "order_count", expr: "count(distinct superstore_orders.order_id)" },
    { name: "returned_order_count", expr: LEGACY_RETURNED_ORDER_COUNT }
  ];
  assert.deepEqual(check(2, base([conditional({ input: { measures: legacy } })])), {
    verdict: "correct", reason: "evidence_verified"
  });

  // String-form CASE aggregates with header aliases.
  const stringCases = [
    "SUM(superstore_orders.sales)",
    ACTIVE_RETURNED_SALES,
    "superstore_orders.order_count",
    ACTIVE_RETURNED_ORDER_COUNT
  ];
  assert.deepEqual(check(2, base([conditional({ input: { measures: stringCases } })])), {
    verdict: "correct", reason: "evidence_verified"
  });
});

test("conditional active: is_deleted = 1 and any altered predicate are rejected", () => {
  const badSales = [
    ACTIVE_RETURNED_SALES.replace("is_deleted = 0", "is_deleted = 1"),
    ACTIVE_RETURNED_SALES.replace("is_deleted = 0", "is_deleted <> 0"),
    ACTIVE_RETURNED_SALES.replace(" and superstore_returns.is_deleted = 0", ""),
    ACTIVE_RETURNED_SALES.replace("order_id is not null and ", ""),
    ACTIVE_RETURNED_SALES.replace("and ", "or "),
    ACTIVE_RETURNED_SALES.replace("superstore_returns.is_deleted", "superstore_orders.is_deleted"),
    ACTIVE_RETURNED_SALES.replace("and superstore_returns.is_deleted = 0", "and superstore_returns.returned = 1"),
    ACTIVE_RETURNED_SALES.replace("then superstore_orders.sales end", "then superstore_orders.sales else 0 end"),
    ACTIVE_RETURNED_SALES.replace("superstore_returns.order_id is not null", "superstore_returns.id is not null"),
    "`" + ACTIVE_RETURNED_SALES + "`",
    ACTIVE_RETURNED_SALES.replace("superstore_returns.order_id", "superstore_orders.order_id")
  ];
  for (const expr of badSales) {
    const measures = OBJECT_MEASURES.map((entry) =>
      (entry.name === "returned_sales" ? { ...entry, expr } : entry));
    assert.deepEqual(check(2, base([conditional({ input: { measures } })])), {
      verdict: "wrong", reason: "query_source_invalid"
    }, expr);
  }

  const badCount = [
    ACTIVE_RETURNED_ORDER_COUNT.replace("is_deleted = 0", "is_deleted = 1"),
    ACTIVE_RETURNED_ORDER_COUNT.replace(" and superstore_returns.is_deleted = 0", ""),
    ACTIVE_RETURNED_ORDER_COUNT.replace("distinct ", ""),
    ACTIVE_RETURNED_ORDER_COUNT.replace("superstore_returns.order_id is not null", "superstore_returns.id is not null"),
    ACTIVE_RETURNED_ORDER_COUNT.replace("then superstore_orders.order_id end", "then superstore_orders.row_id end")
  ];
  for (const expr of badCount) {
    const measures = OBJECT_MEASURES.map((entry) =>
      (entry.name === "returned_order_count" ? { ...entry, expr } : entry));
    assert.deepEqual(check(2, base([conditional({ input: { measures } })])), {
      verdict: "wrong", reason: "query_source_invalid"
    }, expr);
  }
});

test("conditional active: active predicates never weaken semantic checks", () => {
  // Returned column repeats full totals: accepted shape, wrong numbers.
  const fullAsReturned = pairRows.map((row) => ({ ...row, returned_sales: row.total_sales }));
  assert.deepEqual(check(2, base([conditional({ rows: toRows(fullAsReturned) })])), {
    verdict: "wrong", reason: "tool_result_mismatch"
  });

  // Another segment keeps the query out of the fixed proof shape.
  const badSegment = conditional({ input: { segments: ["superstore_orders.all_rows"] } });
  assert.deepEqual(check(2, base([badSegment])), {
    verdict: "unknown", reason: "query_structure_unrecognized"
  });

  // Incomplete manager/region rows are still incomplete.
  const missing = toRows(pairRows.slice(0, 3));
  assert.deepEqual(check(2, base([conditional({ rows: missing })])), {
    verdict: "unknown", reason: "evidence_incomplete"
  });
});
