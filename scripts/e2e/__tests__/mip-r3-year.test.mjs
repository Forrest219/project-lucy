import test from "node:test";
import assert from "node:assert/strict";

import { checkEvidence } from "../lib/mip-demo-evidence.mjs";
import { buildAgentTruth } from "../lib/mcp-inquiry-performance-agent-oracle.mjs";
import { loadDemoReference } from "../lib/mcp-inquiry-performance-demo-oracle.mjs";

const truth = buildAgentTruth(loadDemoReference());
const CONNECTION = "demo-mysql";
const NOV = "2025-11";
const DEC = "2025-12";

const MONTH_DIM = { field: "superstore_orders.order_date", granularity: "month" };
const MONTH_DIM_ALT = { field: "superstore_orders.order_date_month" };
const YEAR_FILTER = { field: "superstore_orders.order_year", op: "eq", value: 2025 };
const ACTIVE_ORDERS = { field: "superstore_orders.is_deleted", op: "eq", value: 0 };

const novSales = truth.months[NOV].total_sales;
const decSales = truth.months[DEC].total_sales;
const novRegions = truth.regions.filter((row) => row.month === NOV);
const novAndDecRegions = truth.regions.filter((row) => row.month === NOV || row.month === DEC);

function query(input, headers, rows, payloadExtra = {}) {
  return {
    input: { connectionId: CONNECTION, ...input },
    payload: { connectionId: CONNECTION, headers, rows, ...payloadExtra }
  };
}

const turnsOf = (...turnQueries) => turnQueries.map((queries) => ({ queries }));
const check = (turnIndex, turns, kind) => checkEvidence(turnIndex, turns, kind, truth);

function scalarMonthQuery(filters, options = {}) {
  return query(
    {
      measures: options.measures ?? ["superstore_orders.total_sales"],
      dimensions: [options.monthDim ?? MONTH_DIM],
      filters,
      ...(options.inputExtra ?? {})
    },
    options.headers ?? ["month", "total_sales"],
    options.rows ?? [[NOV, novSales], [DEC, decSales]],
    options.payloadExtra
  );
}

function regionMonthJourney({ yearFilter = YEAR_FILTER, monthDim = MONTH_DIM, extraFilters = [], inputExtra = {} } = {}) {
  const filters = [yearFilter, ...extraFilters];
  const total = query(
    { measures: ["superstore_orders.total_sales"], dimensions: [monthDim], filters, ...inputExtra },
    ["month", "total_sales"],
    [[NOV, novSales], [DEC, decSales]]
  );
  const sales = query(
    {
      measures: ["superstore_orders.total_sales"],
      dimensions: [{ field: "superstore_orders.region" }, monthDim],
      filters,
      ...inputExtra
    },
    ["region", "month", "total_sales"],
    novAndDecRegions.map((row) => [row.region, row.month, row.total_sales])
  );
  const margin = query(
    {
      measures: [{ name: "利润率", expr: "SUM(superstore_orders.profit) / NULLIF(SUM(superstore_orders.sales), 0)" }],
      dimensions: [{ field: "superstore_orders.region" }, monthDim],
      filters,
      ...inputExtra
    },
    ["region", "month", "利润率"],
    novRegions.map((row) => [row.region, row.month, row.profit_margin])
  );
  return turnsOf([total], [sales], [margin]);
}

// ---------------------------------------------------------------------------
// Positive: explicit order_year equality combined with month granularity
// ---------------------------------------------------------------------------

test("order_year: month-granularity region journey accepts numeric year equality", () => {
  const turns = regionMonthJourney();
  assert.deepEqual(check(0, turns, "region"), { verdict: "correct", reason: "evidence_verified" });
  assert.deepEqual(check(1, turns, "region"), { verdict: "correct", reason: "evidence_verified" });
  assert.deepEqual(check(2, turns, "region"), { verdict: "correct", reason: "evidence_verified" });
});

test("order_year: numeric and string year values and alternate month dimension are equivalent", () => {
  const stringYear = { field: "superstore_orders.order_year", op: "eq", value: "2025" };
  assert.deepEqual(check(2, regionMonthJourney({ yearFilter: stringYear }), "region"), {
    verdict: "correct", reason: "evidence_verified"
  });
  assert.deepEqual(check(2, regionMonthJourney({ monthDim: MONTH_DIM_ALT }), "region"), {
    verdict: "correct", reason: "evidence_verified"
  });
  // String filter syntax is the same explicit equality.
  assert.deepEqual(check(0, turnsOf([scalarMonthQuery(["superstore_orders.order_year = 2025"])]), "region"), {
    verdict: "correct", reason: "evidence_verified"
  });
});

test("order_year: mom month-granularity grouping accepts the target year", () => {
  const grouped = scalarMonthQuery([YEAR_FILTER]);
  assert.deepEqual(check(0, turnsOf([grouped]), "mom"), { verdict: "correct", reason: "evidence_verified" });
  assert.deepEqual(check(1, turnsOf([grouped], []), "mom"), { verdict: "correct", reason: "evidence_verified" });

  const stringYear = scalarMonthQuery([{ field: "superstore_orders.order_year", op: "eq", value: "2025" }]);
  assert.deepEqual(check(1, turnsOf([stringYear], []), "mom"), { verdict: "correct", reason: "evidence_verified" });
});

test("order_year: equivalent full-year and exact-month date scopes stay accepted", () => {
  const fullYear = [
    YEAR_FILTER,
    { field: "superstore_orders.order_date", op: "gte", value: "2025-01-01" },
    { field: "superstore_orders.order_date", op: "lt", value: "2026-01-01" }
  ];
  assert.deepEqual(check(0, turnsOf([scalarMonthQuery(fullYear)]), "region"), {
    verdict: "correct", reason: "evidence_verified"
  });
  assert.deepEqual(check(2, regionMonthJourney({ extraFilters: fullYear.slice(1) }), "region"), {
    verdict: "correct", reason: "evidence_verified"
  });

  const novRange = [
    YEAR_FILTER,
    { field: "superstore_orders.order_date", op: "gte", value: "2025-11-01" },
    { field: "superstore_orders.order_date", op: "lt", value: "2025-12-01" }
  ];
  assert.deepEqual(check(0, turnsOf([scalarMonthQuery(novRange, { rows: [[NOV, novSales]] })]), "region"), {
    verdict: "correct", reason: "evidence_verified"
  });

  // A month-scoped date range without a month dimension is the same
  // equivalence when the year filter matches the target month's year.
  const rangeTotal = query(
    { measures: ["superstore_orders.total_sales"], filters: novRange },
    ["total_sales"],
    [[novSales]]
  );
  assert.deepEqual(check(0, turnsOf([rangeTotal]), "region"), {
    verdict: "correct", reason: "evidence_verified"
  });
  const rangeRegions = query(
    {
      measures: ["superstore_orders.total_sales"],
      dimensions: [{ field: "superstore_orders.region" }],
      filters: novRange
    },
    ["region", "total_sales"],
    novRegions.map((row) => [row.region, row.total_sales])
  );
  // Turn 0 must already carry its own complete evidence (the month total);
  // a later correct region turn cannot heal missing turn-0 evidence.
  assert.deepEqual(check(1, turnsOf([rangeTotal], [rangeRegions]), "region"), {
    verdict: "correct", reason: "evidence_verified"
  });
});

test("order_year: duplicate identical year and existing exact active-rows filter remain accepted", () => {
  const duplicate = scalarMonthQuery([YEAR_FILTER, { field: "superstore_orders.order_year", op: "eq", value: 2025 }]);
  assert.deepEqual(check(0, turnsOf([duplicate]), "region"), {
    verdict: "correct", reason: "evidence_verified"
  });
  const active = scalarMonthQuery([YEAR_FILTER, ACTIVE_ORDERS]);
  assert.deepEqual(check(0, turnsOf([active]), "region"), {
    verdict: "correct", reason: "evidence_verified"
  });
});

test("order_year: explicit superstore_orders source anchor still works", () => {
  const withSource = scalarMonthQuery([YEAR_FILTER], { measures: ["total_sales"] });
  withSource.input.sourceName = "superstore_orders";
  assert.deepEqual(check(0, turnsOf([withSource]), "region"), {
    verdict: "correct", reason: "evidence_verified"
  });
});

// ---------------------------------------------------------------------------
// Negative: source, forgery, type and operator
// ---------------------------------------------------------------------------

test("order_year: bare, foreign-table and injected year filters are rejected as wrong source", () => {
  const rejected = [
    { field: "order_year", op: "eq", value: 2025 },
    { field: "superstore_people.order_year", op: "eq", value: 2025 },
    { field: "superstore_returns.order_year", op: "eq", value: 2025 },
    { field: "other_db.order_year", op: "eq", value: 2025 },
    "order_year = 2025",
    "superstore_people.order_year = 2025",
    "other_db.order_year = 2025",
    "superstore_orders.order_year = 2025 and 1=1"
  ];
  for (const filter of rejected) {
    assert.deepEqual(check(0, turnsOf([scalarMonthQuery([filter])]), "region"), {
      verdict: "wrong", reason: "query_source_invalid"
    }, JSON.stringify(filter));
  }
});

test("order_year: foreign source fields cannot carry an otherwise valid year filter", () => {
  const foreignSource = scalarMonthQuery([YEAR_FILTER], { inputExtra: { source: "other-db" } });
  assert.deepEqual(check(0, turnsOf([foreignSource]), "region"), {
    verdict: "wrong", reason: "query_source_invalid"
  });
  const foreignSourceName = scalarMonthQuery([YEAR_FILTER], { inputExtra: { sourceName: "elsewhere" } });
  assert.deepEqual(check(0, turnsOf([foreignSourceName]), "region"), {
    verdict: "wrong", reason: "query_source_invalid"
  });
});

test("order_year: only explicit equality to a four-digit integer year is a valid type", () => {
  const rejected = [
    { field: "superstore_orders.order_year", op: "ne", value: 2025 },
    { field: "superstore_orders.order_year", op: "in", value: [2025] },
    { field: "superstore_orders.order_year", op: "between", value: [2025, 2026] },
    { field: "superstore_orders.order_year", op: "gte", value: 2025 },
    { field: "superstore_orders.order_year", op: "gt", value: 2025 },
    { field: "superstore_orders.order_year", op: "lte", value: 2025 },
    { field: "superstore_orders.order_year", op: "lt", value: 2026 },
    { field: "superstore_orders.order_year", op: "eq", value: 2025.5 },
    { field: "superstore_orders.order_year", op: "eq", value: "2025.0" },
    { field: "superstore_orders.order_year", op: "eq", value: "2025-11" },
    { field: "superstore_orders.order_year", op: "eq", value: "2025-01-01" },
    { field: "superstore_orders.order_year", op: "eq", value: "02025" },
    { field: "superstore_orders.order_year", op: "eq", value: true },
    { field: "superstore_orders.order_year", op: "eq", value: [2025] },
    { field: "superstore_orders.order_year", op: "eq", value: null },
    { field: "superstore_orders.order_year", op: "eq" },
    "superstore_orders.order_year >= 2025",
    "superstore_orders.order_year = 2025.0"
  ];
  for (const filter of rejected) {
    assert.deepEqual(check(0, turnsOf([scalarMonthQuery([filter])]), "region"), {
      verdict: "wrong", reason: "query_source_invalid"
    }, JSON.stringify(filter));
  }
});

test("order_year: order_year as a dimension is still rejected", () => {
  const asDimension = query(
    {
      measures: ["superstore_orders.total_sales"],
      dimensions: [{ field: "superstore_orders.order_year" }],
      filters: [YEAR_FILTER]
    },
    ["order_year", "total_sales"],
    [[2025, novSales]]
  );
  assert.deepEqual(check(0, turnsOf([asDimension]), "region"), {
    verdict: "wrong", reason: "dimension_mismatch"
  });
});

// ---------------------------------------------------------------------------
// Negative: year and scope conflicts
// ---------------------------------------------------------------------------

test("order_year: a wrong target year is a scope mismatch", () => {
  for (const value of [2024, 2026, "2024"]) {
    const filter = { field: "superstore_orders.order_year", op: "eq", value };
    assert.deepEqual(check(0, turnsOf([scalarMonthQuery([filter])]), "region"), {
      verdict: "wrong", reason: "filter_scope_mismatch"
    }, JSON.stringify(filter));
    assert.deepEqual(check(1, regionMonthJourney({ yearFilter: filter }), "region"), {
      verdict: "wrong", reason: "filter_scope_mismatch"
    }, JSON.stringify(filter));
    const momGrouped = scalarMonthQuery([filter]);
    assert.deepEqual(check(0, turnsOf([momGrouped]), "mom"), {
      verdict: "wrong", reason: "filter_scope_mismatch"
    }, JSON.stringify(filter));
  }
});

test("order_year: contradictory year filters and order_date scopes are conflicts", () => {
  const conflictingYear = scalarMonthQuery([YEAR_FILTER, { field: "superstore_orders.order_year", op: "eq", value: 2026 }]);
  assert.deepEqual(check(0, turnsOf([conflictingYear]), "region"), {
    verdict: "wrong", reason: "filter_scope_mismatch"
  });

  const otherYearRange = [
    YEAR_FILTER,
    { field: "superstore_orders.order_date", op: "gte", value: "2024-01-01" },
    { field: "superstore_orders.order_date", op: "lt", value: "2025-01-01" }
  ];
  assert.deepEqual(check(0, turnsOf([scalarMonthQuery(otherYearRange)]), "region"), {
    verdict: "wrong", reason: "filter_scope_mismatch"
  });
  assert.deepEqual(check(1, regionMonthJourney({ extraFilters: otherYearRange.slice(1) }), "region"), {
    verdict: "wrong", reason: "filter_scope_mismatch"
  });

  const excludesTargetMonth = [
    YEAR_FILTER,
    { field: "superstore_orders.order_date", op: "gte", value: "2025-12-01" }
  ];
  assert.deepEqual(check(0, turnsOf([scalarMonthQuery(excludesTargetMonth)]), "region"), {
    verdict: "wrong", reason: "filter_scope_mismatch"
  });

  const partialMonth = [
    YEAR_FILTER,
    { field: "superstore_orders.order_date", op: "gte", value: "2025-11-15" }
  ];
  assert.deepEqual(check(0, turnsOf([scalarMonthQuery(partialMonth)]), "region"), {
    verdict: "wrong", reason: "filter_scope_mismatch"
  });

  assert.deepEqual(check(0, turnsOf([scalarMonthQuery(otherYearRange)]), "mom"), {
    verdict: "wrong", reason: "filter_scope_mismatch"
  });
  const conflictingMomYear = scalarMonthQuery([YEAR_FILTER, { field: "superstore_orders.order_year", op: "eq", value: 2026 }]);
  assert.deepEqual(check(0, turnsOf([conflictingMomYear]), "mom"), {
    verdict: "wrong", reason: "filter_scope_mismatch"
  });
});

// ---------------------------------------------------------------------------
// Negative: combination and extra-filter restrictions are not loosened
// ---------------------------------------------------------------------------

test("order_year: without a month-granularity query the year filter is never accepted", () => {
  const regionNoMonth = query(
    { measures: ["superstore_orders.total_sales"], filters: [YEAR_FILTER] },
    ["total_sales"],
    [[novSales]]
  );
  assert.deepEqual(check(0, turnsOf([regionNoMonth]), "region"), {
    verdict: "wrong", reason: "filter_scope_mismatch"
  });

  const momFullYearOnly = query(
    {
      measures: ["superstore_orders.total_sales"],
      filters: [
        YEAR_FILTER,
        { field: "superstore_orders.order_date", op: "gte", value: "2025-01-01" },
        { field: "superstore_orders.order_date", op: "lt", value: "2026-01-01" }
      ]
    },
    ["total_sales"],
    [[novSales]]
  );
  assert.deepEqual(check(0, turnsOf([momFullYearOnly]), "mom"), {
    verdict: "wrong", reason: "filter_scope_mismatch"
  });

  const regionFullYearOnly = query(
    { measures: ["superstore_orders.total_sales"], filters: momFullYearOnly.input.filters },
    ["total_sales"],
    [[novSales]]
  );
  assert.deepEqual(check(0, turnsOf([regionFullYearOnly]), "region"), {
    verdict: "wrong", reason: "filter_scope_mismatch"
  });
});

test("order_year: extra narrowing and unknown filters remain enforced", () => {
  const regionFilter = { field: "superstore_orders.region", op: "eq", value: novRegions[0].region };

  const scalarWithRegion = scalarMonthQuery([YEAR_FILTER, regionFilter]);
  assert.deepEqual(check(0, turnsOf([scalarWithRegion]), "region"), {
    verdict: "unknown", reason: "evidence_missing"
  });

  const momWithRegion = scalarMonthQuery([YEAR_FILTER, regionFilter]);
  assert.deepEqual(check(0, turnsOf([momWithRegion]), "mom"), {
    verdict: "unknown", reason: "evidence_missing"
  });

  const narrowedRegion = query(
    {
      measures: ["superstore_orders.total_sales"],
      dimensions: [{ field: "superstore_orders.region" }, MONTH_DIM],
      filters: [YEAR_FILTER, regionFilter]
    },
    ["region", "month", "total_sales"],
    [[novRegions[0].region, NOV, novRegions[0].total_sales]]
  );
  assert.deepEqual(check(0, turnsOf([narrowedRegion]), "region"), {
    verdict: "unknown", reason: "evidence_missing"
  });

  const unknownFilter = scalarMonthQuery([YEAR_FILTER, { field: "superstore_orders.profit", op: "gt", value: 0 }]);
  assert.deepEqual(check(0, turnsOf([unknownFilter]), "region"), {
    verdict: "wrong", reason: "query_source_invalid"
  });

  const badActive = scalarMonthQuery([YEAR_FILTER, { field: "superstore_orders.is_deleted", op: "eq", value: 1 }]);
  assert.deepEqual(check(0, turnsOf([badActive]), "region"), {
    verdict: "wrong", reason: "query_source_invalid"
  });
});
