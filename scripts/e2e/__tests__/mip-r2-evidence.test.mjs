import test from "node:test";
import assert from "node:assert/strict";

import { checkEvidence } from "../lib/mip-demo-evidence.mjs";
import {
  recognizeReturnAggregate,
  RETURN_PREDICATE_IDS
} from "../lib/mip-return-proof.mjs";
import { buildAgentTruth } from "../lib/mcp-inquiry-performance-agent-oracle.mjs";
import { loadDemoReference } from "../lib/mcp-inquiry-performance-demo-oracle.mjs";

const truth = buildAgentTruth(loadDemoReference());
const CONNECTION = "demo-mysql";
const round4 = (n) => Math.round(n * 1e4) / 1e4;
const sumSales = (rows) => round4(rows.reduce((sum, row) => sum + row.total_sales, 0));

const salesWith = (predicate, target = "superstore_orders.sales") =>
  `sum(case when ${predicate} then ${target} end)`;
const countWith = (predicate, target = "superstore_orders.order_id") =>
  `count(distinct case when ${predicate} then ${target} end)`;

const FLAG_PREDICATE = "superstore_returns.returned = '是'";
const FLAG_SALES = salesWith(FLAG_PREDICATE);
const FLAG_COUNT = countWith("superstore_returns.returned='是'");
const LEGACY_SALES = salesWith("superstore_returns.id is not null");
const LEGACY_COUNT = countWith("superstore_returns.id is not null");
const ACTIVE_SALES = salesWith(
  "superstore_returns.order_id is not null and superstore_returns.is_deleted = 0");
const ACTIVE_COUNT = countWith(
  "superstore_returns.order_id is not null and superstore_returns.is_deleted = 0");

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
  { name: "returned_sales", expr: FLAG_SALES },
  { name: "order_count", expr: "count(distinct superstore_orders.order_id)" },
  { name: "returned_order_count", expr: FLAG_COUNT }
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

// ---------------------------------------------------------------------------
// Restricted recognizer: exact shapes only
// ---------------------------------------------------------------------------

test("return recognizer: recognizes the three approved predicates in both aggregate shapes", () => {
  const cases = [
    [LEGACY_SALES, "returned_sales", "sum", "superstore_orders.sales", RETURN_PREDICATE_IDS.LEGACY_RETURN_ROW],
    [LEGACY_COUNT, "returned_order_count", "count_distinct", "superstore_orders.order_id", RETURN_PREDICATE_IDS.LEGACY_RETURN_ROW],
    [ACTIVE_SALES, "returned_sales", "sum", "superstore_orders.sales", RETURN_PREDICATE_IDS.ACTIVE_RETURN_ROW],
    [ACTIVE_COUNT, "returned_order_count", "count_distinct", "superstore_orders.order_id", RETURN_PREDICATE_IDS.ACTIVE_RETURN_ROW],
    [FLAG_SALES, "returned_sales", "sum", "superstore_orders.sales", RETURN_PREDICATE_IDS.RETURNED_FLAG],
    [FLAG_COUNT, "returned_order_count", "count_distinct", "superstore_orders.order_id", RETURN_PREDICATE_IDS.RETURNED_FLAG]
  ];
  for (const [expr, kind, aggregate, valueColumn, predicate] of cases) {
    assert.deepEqual(recognizeReturnAggregate(expr), {
      kind, aggregate, valueColumn, predicate
    }, expr);
  }
});

test("return recognizer: whitespace and identifier case normalize without touching the literal", () => {
  const varied = [
    "  SUM( CASE\n  WHEN superstore_returns.returned='是'\n  THEN superstore_orders.sales  END ) ",
    "sum (case when SUPERSTORE_RETURNS.RETURNED = '是' then SUPERSTORE_ORDERS.SALES end)",
    "count( distinct case when superstore_returns.Returned='是' then superstore_orders.ORDER_ID end )",
    "COUNT (\n DISTINCT\n CASE WHEN superstore_returns.returned= '是'\n THEN superstore_orders.order_id\n END\n)",
    "SUM(CASE WHEN superstore_returns.id IS NOT NULL THEN superstore_orders.sales END)",
    "COUNT(DISTINCT CASE WHEN superstore_returns.id is NOT null THEN superstore_orders.order_id END)",
    "SUM(CASE WHEN superstore_returns.order_id IS NOT NULL AND superstore_returns.is_deleted=0 THEN superstore_orders.sales END)",
    "COUNT( DISTINCT CASE WHEN superstore_returns.order_id is not null AND superstore_returns.is_deleted = 0 THEN superstore_orders.order_id END )"
  ];
  for (const expr of varied) {
    const recognized = recognizeReturnAggregate(expr);
    assert.ok(recognized, expr);
    assert.ok(["returned_sales", "returned_order_count"].includes(recognized.kind), expr);
  }
});

test("return recognizer: rejects negation, inequality, injection, ELSE, foreign sources and fake shapes", () => {
  const badPredicates = [
    "superstore_returns.returned = '否'",
    "superstore_returns.returned = 'YES'",
    "superstore_returns.returned = '是 '",
    "superstore_returns.returned = ' 是'",
    "superstore_returns.returned = ' 是 '",
    "superstore_returns.returned = ''",
    "superstore_returns.returned = \"是\"",
    "superstore_returns.returned = 是",
    "superstore_returns.returned = 1",
    "superstore_returns.returned = '是''是'",
    "superstore_returns.returned != '是'",
    "superstore_returns.returned <> '是'",
    "superstore_returns.returned is not null",
    "superstore_returns.returned is null",
    "not superstore_returns.returned = '是'",
    "not (superstore_returns.returned = '是')",
    "superstore_returns.returned = '是' or 1 = 1",
    "superstore_returns.returned = '是' and 1 = 1",
    "superstore_returns.returned = '是' and superstore_returns.is_deleted = 0",
    "superstore_returns.returned = '是' -- injection",
    "superstore_returns.returned = '是' /* injection */",
    "superstore_returns.returned = '是' collate utf8mb4_bin",
    "superstore_orders.returned = '是'",
    "superstore_people.returned = '是'",
    "other_db.returned = '是'",
    "returned = '是'",
    "superstore_returns.id is null",
    "superstore_returns.id is not null and superstore_returns.is_deleted = 0",
    "superstore_returns.id is not null or superstore_returns.id is null",
    "superstore_returns.order_id is not null",
    "superstore_returns.order_id is not null and superstore_returns.is_deleted = 1",
    "superstore_returns.order_id is not null and superstore_returns.is_deleted = '0'",
    "superstore_returns.order_id is not null and superstore_returns.is_deleted = 0.0",
    "superstore_returns.order_id is not null and superstore_orders.is_deleted = 0",
    "superstore_returns.order_id is not null and superstore_returns.is_deleted = 0 and 1 = 1"
  ];
  for (const predicate of badPredicates) {
    assert.equal(recognizeReturnAggregate(salesWith(predicate)), null, `sales: ${predicate}`);
    assert.equal(recognizeReturnAggregate(countWith(predicate)), null, `count: ${predicate}`);
  }

  const badShapes = [
    salesWith(FLAG_PREDICATE, "superstore_orders.profit"),
    salesWith(FLAG_PREDICATE, "superstore_orders.order_id"),
    salesWith(FLAG_PREDICATE, "superstore_returns.sales"),
    salesWith(FLAG_PREDICATE, "superstore_people.sales"),
    salesWith(FLAG_PREDICATE, "sales"),
    countWith(FLAG_PREDICATE, "superstore_orders.sales"),
    countWith(FLAG_PREDICATE, "superstore_orders.row_id"),
    countWith(FLAG_PREDICATE, "superstore_returns.order_id"),
    `count(case when superstore_returns.returned = '是' then superstore_orders.order_id end)`,
    `sum(distinct case when superstore_returns.returned = '是' then superstore_orders.sales end)`,
    `sum(case when superstore_returns.returned = '是' then superstore_orders.sales else 0 end)`,
    `sum(case when superstore_returns.returned = '是' then superstore_orders.sales else null end)`,
    `count(distinct case when superstore_returns.returned = '是' then superstore_orders.order_id else 0 end)`,
    `avg(case when superstore_returns.returned = '是' then superstore_orders.sales end)`,
    `sum(case superstore_returns.returned = '是' then superstore_orders.sales end)`,
    `sum(case when superstore_returns.returned = '是' superstore_orders.sales end)`,
    `sum(case when superstore_returns.returned = '是' then superstore_orders.sales)`,
    `sum(case when superstore_returns.returned = '是' then superstore_orders.sales end as returned_sales`,
    FLAG_SALES + " as returned_sales",
    FLAG_SALES + " + 1",
    FLAG_SALES + ";",
    FLAG_SALES + " extra",
    "`" + FLAG_SALES + "`",
    "sum(case when `superstore_returns`.`returned` = '是' then superstore_orders.sales end)",
    "sum(case when superstore_returns.returned = '是' then superstore_orders.sales end",
    "sum(case when superstore_returns.returned = '是' then superstore_orders.sales end))",
    "sum(superstore_orders.sales)",
    "",
    "   ",
    null,
    undefined,
    42,
    { expr: FLAG_SALES }
  ];
  for (const expr of badShapes) {
    assert.equal(recognizeReturnAggregate(expr), null, String(expr));
  }
});

// ---------------------------------------------------------------------------
// Evidence integration
// ---------------------------------------------------------------------------

test("r2 evidence: flag predicate completes path proof in object and string forms", () => {
  assert.equal(pairRows.length, 4);
  assert.deepEqual(check(2, base([conditional()])), {
    verdict: "correct", reason: "evidence_verified"
  });

  const stringMeasures = [
    "superstore_orders.total_sales",
    FLAG_SALES,
    "superstore_orders.order_count",
    FLAG_COUNT
  ];
  assert.deepEqual(check(2, base([conditional({ input: { measures: stringMeasures } })])), {
    verdict: "correct", reason: "evidence_verified"
  });

  const variedObjects = [
    { name: "total_sales", expr: "SUM( superstore_orders.sales )" },
    {
      name: "returned_sales",
      expr: "  SUM(\n  CASE WHEN superstore_returns.RETURNED = '是'\n  THEN superstore_orders.sales END\n)  "
    },
    { name: "order_count", expr: "count( distinct superstore_orders.order_id )" },
    {
      name: "returned_order_count",
      expr: "COUNT( DISTINCT CASE WHEN superstore_returns.returned='是' THEN superstore_orders.order_id END )"
    }
  ];
  assert.deepEqual(check(2, base([conditional({ input: { measures: variedObjects } })])), {
    verdict: "correct", reason: "evidence_verified"
  });

  const aliasedMeasures = [
    { name: "总销售额", expr: "sum(superstore_orders.sales)" },
    { name: "涉退销售额", expr: FLAG_SALES },
    { name: "订单数", expr: "count(distinct superstore_orders.order_id)" },
    { name: "涉退订单数", expr: FLAG_COUNT }
  ];
  const aliasedHeaders = ["区域负责人", "区域", "总销售额", "涉退销售额", "订单数", "涉退订单数"];
  const aliasedRows = pairRows.map((row) => [
    row.regional_manager, row.region, row.total_sales, row.returned_sales, row.order_count, row.returned_order_count
  ]);
  assert.deepEqual(check(2, base([conditional({
    input: { measures: aliasedMeasures }, headers: aliasedHeaders, rows: aliasedRows
  })])), { verdict: "correct", reason: "evidence_verified" });
});

test("r2 evidence: legacy and active predicates remain accepted", () => {
  const legacy = [
    { name: "total_sales", expr: "sum(superstore_orders.sales)" },
    { name: "returned_sales", expr: LEGACY_SALES },
    { name: "order_count", expr: "count(distinct superstore_orders.order_id)" },
    { name: "returned_order_count", expr: LEGACY_COUNT }
  ];
  assert.deepEqual(check(2, base([conditional({ input: { measures: legacy } })])), {
    verdict: "correct", reason: "evidence_verified"
  });

  const active = [
    { name: "total_sales", expr: "sum(superstore_orders.sales)" },
    { name: "returned_sales", expr: ACTIVE_SALES },
    { name: "order_count", expr: "count(distinct superstore_orders.order_id)" },
    { name: "returned_order_count", expr: ACTIVE_COUNT }
  ];
  assert.deepEqual(check(2, base([conditional({ input: { measures: active } })])), {
    verdict: "correct", reason: "evidence_verified"
  });
});

test("r2 evidence: altered flag literals, ELSE, negation and foreign sources are rejected", () => {
  const badSales = [
    salesWith("superstore_returns.returned = '否'"),
    salesWith("superstore_returns.returned = '是 '"),
    salesWith("superstore_returns.returned = ' 是'"),
    salesWith("superstore_returns.returned = 1"),
    salesWith("superstore_returns.returned = \"是\""),
    salesWith("superstore_returns.returned = '是' or 1 = 1"),
    salesWith("superstore_returns.returned != '是'"),
    salesWith("superstore_returns.returned <> '是'"),
    salesWith("superstore_returns.returned is not null"),
    salesWith("not (superstore_returns.returned = '是')"),
    salesWith("superstore_returns.returned = '是' and superstore_returns.is_deleted = 0"),
    salesWith("superstore_orders.returned = '是'"),
    salesWith("superstore_people.returned = '是'"),
    salesWith("superstore_returns.returned = '是'", "superstore_orders.profit"),
    salesWith("superstore_returns.returned = '是'", "superstore_people.sales"),
    salesWith("superstore_returns.returned = '是'", "superstore_returns.sales"),
    FLAG_SALES.replace(" end)", " else 0 end)"),
    FLAG_SALES.replace(" end)", " else null end)"),
    "`" + FLAG_SALES + "`",
    FLAG_SALES + " + 1",
    LEGACY_SALES.replace(" end)", " else 0 end)"),
    ACTIVE_SALES.replace("is_deleted = 0", "is_deleted = 1"),
    LEGACY_SALES.replace("superstore_returns.id", "superstore_returns.order_id")
  ];
  for (const expr of badSales) {
    const measures = OBJECT_MEASURES.map((entry) =>
      (entry.name === "returned_sales" ? { ...entry, expr } : entry));
    assert.deepEqual(check(2, base([conditional({ input: { measures } })])), {
      verdict: "wrong", reason: "query_source_invalid"
    }, expr);
  }

  const badCount = [
    countWith("superstore_returns.returned='否'"),
    countWith("superstore_returns.returned='是' and 1=1"),
    countWith("superstore_returns.returned='是'", "superstore_orders.row_id"),
    countWith("superstore_returns.returned='是'", "superstore_returns.order_id"),
    `count(case when superstore_returns.returned='是' then superstore_orders.order_id end)`,
    FLAG_COUNT.replace(" end)", " else 0 end)"),
    ACTIVE_COUNT.replace("superstore_returns.order_id is not null and ", ""),
    ACTIVE_COUNT.replace("is_deleted = 0", "is_deleted <> 0")
  ];
  for (const expr of badCount) {
    const measures = OBJECT_MEASURES.map((entry) =>
      (entry.name === "returned_order_count" ? { ...entry, expr } : entry));
    assert.deepEqual(check(2, base([conditional({ input: { measures } })])), {
      verdict: "wrong", reason: "query_source_invalid"
    }, expr);
  }
});

test("r2 evidence: pseudo aliases cannot rename a non-returned measure", () => {
  const objectPseudo = OBJECT_MEASURES.map((entry) =>
    (entry.name === "returned_sales"
      ? { ...entry, expr: "sum(superstore_orders.sales) as returned_sales" }
      : entry));
  assert.deepEqual(check(2, base([conditional({ input: { measures: objectPseudo } })])), {
    verdict: "wrong", reason: "dimension_mismatch"
  });

  const stringPseudo = [
    "superstore_orders.total_sales",
    "sum(superstore_orders.sales) as returned_sales",
    "superstore_orders.order_count",
    FLAG_COUNT
  ];
  assert.deepEqual(check(2, base([conditional({ input: { measures: stringPseudo } })])), {
    verdict: "wrong", reason: "query_source_invalid"
  });
});

test("r2 evidence: returned column, full amounts and manager/region are verified separately", () => {
  // Returned column alone is wrong.
  const badReturned = pairRows.map((row, i) =>
    (i === 0 ? { ...row, returned_sales: round4(row.returned_sales + 1) } : row));
  assert.deepEqual(check(2, base([conditional({ rows: toRows(badReturned) })])), {
    verdict: "wrong", reason: "tool_result_mismatch"
  });

  // Full amount column alone is wrong.
  const badTotal = pairRows.map((row, i) =>
    (i === 0 ? { ...row, total_sales: round4(row.total_sales + 1) } : row));
  assert.deepEqual(check(2, base([conditional({ rows: toRows(badTotal) })])), {
    verdict: "wrong", reason: "tool_result_mismatch"
  });

  // Returned column repeats the full total.
  const fullAsReturned = pairRows.map((row) => ({ ...row, returned_sales: row.total_sales }));
  assert.deepEqual(check(2, base([conditional({ rows: toRows(fullAsReturned) })])), {
    verdict: "wrong", reason: "tool_result_mismatch"
  });

  // Swapped manager for a region.
  const swappedManager = defaultRows.map((row, i) => {
    const other = pairRows[(i + 1) % pairRows.length];
    return [other.regional_manager, row[1], row[2], row[3], row[4], row[5]];
  });
  assert.deepEqual(check(2, base([conditional({ rows: swappedManager })])), {
    verdict: "wrong", reason: "tool_result_mismatch"
  });

  // Swapped region for a manager.
  const swappedRegion = defaultRows.map((row, i) => {
    const other = pairRows[(i + 1) % pairRows.length];
    return [row[0], other.region, row[2], row[3], row[4], row[5]];
  });
  assert.deepEqual(check(2, base([conditional({ rows: swappedRegion })])), {
    verdict: "wrong", reason: "tool_result_mismatch"
  });

  // Missing region dimension (manager only) stays a dimension mismatch.
  const managerOnly = conditional({
    input: { dimensions: [{ field: "superstore_people.regional_manager" }] },
    headers: ["regional_manager", "total_sales", "returned_sales", "order_count", "returned_order_count"],
    rows: pairRows.map((row) => [
      row.regional_manager, row.total_sales, row.returned_sales, row.order_count, row.returned_order_count
    ])
  });
  assert.deepEqual(check(2, base([managerOnly])), {
    verdict: "wrong", reason: "dimension_mismatch"
  });

  // Missing region dimension (region only) stays a dimension mismatch.
  const regionOnly = conditional({
    input: { dimensions: [{ field: "superstore_people.region" }] },
    headers: ["region", "total_sales", "returned_sales", "order_count", "returned_order_count"],
    rows: pairRows.map((row) => [
      row.region, row.total_sales, row.returned_sales, row.order_count, row.returned_order_count
    ])
  });
  assert.deepEqual(check(2, base([regionOnly])), {
    verdict: "wrong", reason: "dimension_mismatch"
  });
});

test("r2 evidence: duplicates, missing rows, scope and connection stay rejected", () => {
  const duplicateRows = [...defaultRows, defaultRows[0]];
  assert.deepEqual(check(2, base([conditional({ rows: duplicateRows })])), {
    verdict: "wrong", reason: "tool_result_mismatch"
  });

  const foreignRow = [...defaultRows, ["ghost manager", "east", 1, 1, 1, 1]];
  assert.deepEqual(check(2, base([conditional({ rows: foreignRow })])), {
    verdict: "wrong", reason: "tool_result_mismatch"
  });

  const missingRow = toRows(pairRows.slice(0, 3));
  assert.deepEqual(check(2, base([conditional({ rows: missingRow })])), {
    verdict: "unknown", reason: "evidence_incomplete"
  });

  const duplicateHeader = conditional({
    headers: ["regional_manager", "region", "region", "total_sales", "returned_sales"],
    rows: defaultRows.map((row) => [row[0], row[1], row[1], row[2], row[3]])
  });
  assert.deepEqual(check(2, base([duplicateHeader])), {
    verdict: "unknown", reason: "payload_shape_unrecognized"
  });

  const badSegment = conditional({ input: { segments: ["superstore_orders.all_rows"] } });
  assert.deepEqual(check(2, base([badSegment])), {
    verdict: "unknown", reason: "query_structure_unrecognized"
  });

  const dated = conditional({
    input: {
      filters: [
        { field: "superstore_orders.order_date", op: "gte", value: "2025-11-01" },
        { field: "superstore_orders.order_date", op: "lt", value: "2025-12-01" }
      ]
    }
  });
  assert.deepEqual(check(2, base([dated])), {
    verdict: "wrong", reason: "filter_scope_mismatch"
  });

  const narrowed = conditional({
    input: { filters: [{ field: "superstore_people.region", op: "eq", value: pairRows[0].region }] },
    rows: toRows(pairRows.slice(0, 1))
  });
  assert.deepEqual(check(2, base([narrowed])), {
    verdict: "unknown", reason: "evidence_missing"
  });

  const foreignConnection = conditional();
  foreignConnection.input.connectionId = "other-db";
  foreignConnection.payload.connectionId = "other-db";
  assert.deepEqual(check(2, base([foreignConnection])), {
    verdict: "wrong", reason: "wrong_connection"
  });

  const foreignSource = conditional({
    input: {
      source: "other-db",
      measures: ["total_sales", FLAG_SALES, "order_count", FLAG_COUNT]
    }
  });
  assert.deepEqual(check(2, base([foreignSource])), {
    verdict: "wrong", reason: "query_source_invalid"
  });

  // Same-session prerequisite turns remain required for the earlier turns.
  assert.deepEqual(check(2, turnsOf([], [scalarReturned], [conditional()])), {
    verdict: "unknown", reason: "evidence_missing"
  });
  assert.deepEqual(check(2, turnsOf([total], [], [conditional()])), {
    verdict: "unknown", reason: "evidence_missing"
  });
});

test("r2 evidence: count pseudo alias cannot rename a non-returned object measure", () => {
  const countPseudo = OBJECT_MEASURES.map((entry) =>
    (entry.name === "returned_order_count"
      ? { ...entry, expr: "count(distinct superstore_orders.order_id) as returned_order_count" }
      : entry));
  assert.equal(check(2, base([conditional({ input: { measures: countPseudo } })])).verdict, "wrong");
});

test("r2 evidence: foreign source field is rejected with the default object measures", () => {
  assert.equal(check(2, base([conditional({ input: { source: "other-db" } })])).verdict, "wrong");
});

test("r2 evidence: foreign sourceName field is rejected with the default object measures", () => {
  assert.equal(check(2, base([conditional({ input: { sourceName: "elsewhere" } })])).verdict, "wrong");
});

// ---------------------------------------------------------------------------
// Auxiliary fixed superstore_orders.total_profit column next to the
// restricted conditional aggregate
// ---------------------------------------------------------------------------

const AUX_PROFIT = "superstore_orders.total_profit";
const AUX_PROFIT_HEADERS = [...HEADERS, "total_profit"];
const AUX_PROFIT_ROWS = defaultRows.map((row, i) => [...row, round4(100 + i)]);

test("r2 evidence: fixed auxiliary total_profit column is accepted beside conditional aggregates", () => {
  assert.deepEqual(check(2, base([conditional({
    input: { measures: [...OBJECT_MEASURES, AUX_PROFIT] },
    headers: AUX_PROFIT_HEADERS,
    rows: AUX_PROFIT_ROWS
  })])), { verdict: "correct", reason: "evidence_verified" });

  const stringMeasures = [
    "superstore_orders.total_sales",
    FLAG_SALES,
    "superstore_orders.order_count",
    FLAG_COUNT,
    AUX_PROFIT
  ];
  assert.deepEqual(check(2, base([conditional({
    input: { measures: stringMeasures },
    headers: AUX_PROFIT_HEADERS,
    rows: AUX_PROFIT_ROWS
  })])), { verdict: "correct", reason: "evidence_verified" });
});

test("r2 evidence: auxiliary profit column stays subject to every existing truth check", () => {
  const badTotal = pairRows.map((row, i) => {
    const value = i === 0 ? round4(row.total_sales + 1) : row.total_sales;
    return [row.regional_manager, row.region, value, row.returned_sales,
      row.order_count, row.returned_order_count, 100 + i];
  });
  assert.deepEqual(check(2, base([conditional({
    input: { measures: [...OBJECT_MEASURES, AUX_PROFIT] },
    headers: AUX_PROFIT_HEADERS,
    rows: badTotal
  })])), { verdict: "wrong", reason: "tool_result_mismatch" });

  const badReturned = pairRows.map((row, i) => {
    const value = i === 0 ? round4(row.returned_sales + 1) : row.returned_sales;
    return [row.regional_manager, row.region, row.total_sales, value,
      row.order_count, row.returned_order_count, 100 + i];
  });
  assert.deepEqual(check(2, base([conditional({
    input: { measures: [...OBJECT_MEASURES, AUX_PROFIT] },
    headers: AUX_PROFIT_HEADERS,
    rows: badReturned
  })])), { verdict: "wrong", reason: "tool_result_mismatch" });

  const missingRow = AUX_PROFIT_ROWS.slice(0, 3);
  assert.deepEqual(check(2, base([conditional({
    input: { measures: [...OBJECT_MEASURES, AUX_PROFIT] },
    headers: AUX_PROFIT_HEADERS,
    rows: missingRow
  })])), { verdict: "unknown", reason: "evidence_incomplete" });
});

test("r2 evidence: auxiliary profit column cannot stand in for the sales column", () => {
  const headers = ["regional_manager", "region", "total_profit", "returned_sales", "order_count", "returned_order_count"];
  const rows = defaultRows.map((row, i) => [row[0], row[1], 100 + i, row[3], row[4], row[5]]);
  assert.deepEqual(check(2, base([conditional({
    input: { measures: [...OBJECT_MEASURES, AUX_PROFIT] },
    headers,
    rows
  })])), { verdict: "unknown", reason: "payload_column_missing" });
});

test("r2 evidence: only one exact auxiliary profit string with one matching header is accepted", () => {
  // Two auxiliary profit measures.
  assert.deepEqual(check(2, base([conditional({
    input: { measures: [...OBJECT_MEASURES, AUX_PROFIT, AUX_PROFIT] },
    headers: AUX_PROFIT_HEADERS,
    rows: AUX_PROFIT_ROWS
  })])), { verdict: "unknown", reason: "query_structure_unrecognized" });

  // Other profit measures are not the fixed auxiliary string.
  const otherProfitShapes = [
    "superstore_orders.profit",
    { field: AUX_PROFIT },
    { name: "total_profit", expr: "sum(superstore_orders.total_profit)" }
  ];
  for (const measure of otherProfitShapes) {
    assert.deepEqual(check(2, base([conditional({
      input: { measures: [...OBJECT_MEASURES, measure] },
      headers: AUX_PROFIT_HEADERS,
      rows: AUX_PROFIT_ROWS
    })])), { verdict: "unknown", reason: "query_structure_unrecognized" }, JSON.stringify(measure));
  }

  // Header missing for the declared auxiliary column.
  assert.deepEqual(check(2, base([conditional({
    input: { measures: [...OBJECT_MEASURES, AUX_PROFIT] }
  })])), { verdict: "unknown", reason: "query_structure_unrecognized" });

  // Two headers match the profit aliases, so the column is ambiguous.
  assert.deepEqual(check(2, base([conditional({
    input: { measures: [...OBJECT_MEASURES, AUX_PROFIT] },
    headers: [...HEADERS, "total_profit", "profit"],
    rows: defaultRows.map((row, i) => [...row, 100 + i, 200 + i])
  })])), { verdict: "unknown", reason: "query_structure_unrecognized" });
});

test("r2 evidence: auxiliary profit aliases and expressions cannot disguise a returned field", () => {
  const disguisedAlias = [...OBJECT_MEASURES, "superstore_orders.total_profit as returned_sales"];
  assert.deepEqual(check(2, base([conditional({
    input: { measures: disguisedAlias },
    headers: AUX_PROFIT_HEADERS,
    rows: AUX_PROFIT_ROWS
  })])), { verdict: "wrong", reason: "query_source_invalid" });

  const forgedObject = [
    ...OBJECT_MEASURES,
    { field: AUX_PROFIT, name: "returned_sales" }
  ];
  assert.deepEqual(check(2, base([conditional({
    input: { measures: forgedObject },
    headers: AUX_PROFIT_HEADERS,
    rows: AUX_PROFIT_ROWS
  })])), { verdict: "wrong", reason: "dimension_mismatch" });

  const forgedExpr = [
    ...OBJECT_MEASURES,
    { name: "total_profit", expr: "sum(superstore_orders.total_profit) as returned_sales" }
  ];
  assert.deepEqual(check(2, base([conditional({
    input: { measures: forgedExpr },
    headers: AUX_PROFIT_HEADERS,
    rows: AUX_PROFIT_ROWS
  })])), { verdict: "wrong", reason: "dimension_mismatch" });

  const arbitraryExpr = [...OBJECT_MEASURES, "superstore_orders.total_profit + 1"];
  assert.deepEqual(check(2, base([conditional({
    input: { measures: arbitraryExpr },
    headers: AUX_PROFIT_HEADERS,
    rows: AUX_PROFIT_ROWS
  })])), { verdict: "wrong", reason: "query_source_invalid" });
});
