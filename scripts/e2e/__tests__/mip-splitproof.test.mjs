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

const total = query(
  { measures: ["superstore_orders.total_sales"], filters: [] },
  ["total_sales"],
  [[truth.total.total_sales]]
);

const returnedTrueRows = truth.returns.filter((row) => row.returned === "是");
const returnedTotal = sumSales(returnedTrueRows);
const scalarReturned = query(
  {
    measures: ["superstore_orders.total_sales"],
    segments: ["superstore_orders.active_rows"],
    filters: [{ field: "superstore_returns.is_deleted", op: "eq", value: 0 }]
  },
  ["total_sales"],
  [[returnedTotal]]
);

// First query: full region/manager totals (all returned states summed).
const managerTotals = new Map();
for (const row of truth.managers) {
  const key = `${row.region}\u0000${row.regional_manager}`;
  const entry = managerTotals.get(key) ?? {
    region: row.region, regional_manager: row.regional_manager, total_sales: 0, order_count: 0
  };
  entry.total_sales += row.total_sales;
  entry.order_count += row.order_count;
  managerTotals.set(key, entry);
}
const managerFullRows = [...managerTotals.values()].map((row) => [
  row.region, row.regional_manager, round4(row.total_sales), row.order_count
]);

// Second query: returned regions and their sales amounts.
const returnedRegionRows = returnedTrueRows.map((row) => [
  row.returned, row.region, row.total_sales, row.order_count
]);

function managerQuery({ rows = managerFullRows, filters = [] } = {}) {
  return query(
    {
      measures: ["superstore_orders.total_sales", "superstore_orders.order_count"],
      segments: ["superstore_orders.active_rows"],
      dimensions: [
        { field: "superstore_people.region" },
        { field: "superstore_people.regional_manager" }
      ],
      filters
    },
    ["region", "regional_manager", "total_sales", "order_count"],
    rows
  );
}

function returnedRegionQuery({ rows = returnedRegionRows, filters = [] } = {}) {
  return query(
    {
      measures: ["superstore_orders.total_sales", "superstore_orders.order_count"],
      segments: ["superstore_orders.active_rows"],
      dimensions: [
        { field: "superstore_returns.returned" },
        { field: "superstore_orders.region" }
      ],
      filters
    },
    ["returned", "region", "total_sales", "order_count"],
    rows
  );
}

// Plain region-only query without any returned dimension or filter.
const regionTotals = new Map();
for (const [region, , sales, count] of managerFullRows) {
  const entry = regionTotals.get(region) ?? { total_sales: 0, order_count: 0 };
  entry.total_sales += sales;
  entry.order_count += count;
  regionTotals.set(region, entry);
}
const plainRegion = query(
  {
    measures: ["superstore_orders.total_sales", "superstore_orders.order_count"],
    segments: ["superstore_orders.active_rows"],
    dimensions: [{ field: "superstore_orders.region" }],
    filters: []
  },
  ["region", "total_sales", "order_count"],
  [...regionTotals].map(([region, row]) => [region, round4(row.total_sales), row.order_count])
);

const base = (turn2Queries) => turnsOf([total], [scalarReturned], turn2Queries);

test("split proof: third-round full manager mapping plus returned-region query is complete", () => {
  assert.equal(managerFullRows.length, 4);
  assert.equal(returnedRegionRows.length, 4);
  assert.deepEqual(check(2, base([managerQuery(), returnedRegionQuery()])), {
    verdict: "correct", reason: "evidence_verified"
  });
  // Reversed order inside the same third round.
  assert.deepEqual(check(2, base([returnedRegionQuery(), managerQuery()])), {
    verdict: "correct", reason: "evidence_verified"
  });
  // Same-session split across turns is also accepted.
  const acrossTurns = turnsOf([total], [returnedRegionQuery()], [managerQuery()]);
  assert.deepEqual(check(2, acrossTurns), { verdict: "correct", reason: "evidence_verified" });
});

test("split proof: manager-only full totals or scalar returned aggregate never pass", () => {
  // Manager mapping alone, with scalar returned evidence already established,
  // leaves zero per-region returned evidence: dimension mismatch, not missing.
  assert.deepEqual(check(2, base([managerQuery()])), {
    verdict: "wrong", reason: "dimension_mismatch"
  });
  // Scalar returned aggregate cannot supply the region/manager mapping.
  const noRegionReturned = turnsOf([total], [scalarReturned], [managerQuery()]);
  assert.deepEqual(check(2, noRegionReturned), {
    verdict: "wrong", reason: "dimension_mismatch"
  });
  // Returned-region query alone has no manager mapping.
  assert.deepEqual(check(2, base([returnedRegionQuery()])), {
    verdict: "unknown", reason: "evidence_missing"
  });
});

test("split proof: plain region query never counts as split evidence", () => {
  assert.deepEqual(check(2, base([plainRegion, managerQuery()])), {
    verdict: "wrong", reason: "dimension_mismatch"
  });
  assert.deepEqual(check(2, base([plainRegion, returnedRegionQuery()])), {
    verdict: "wrong", reason: "dimension_mismatch"
  });
});

test("split proof: total and returned evidence remain required", () => {
  const noTotal = turnsOf([], [scalarReturned], [managerQuery(), returnedRegionQuery()]);
  assert.deepEqual(check(2, noTotal), { verdict: "unknown", reason: "evidence_missing" });

  const noReturned = turnsOf([total], [], [managerQuery()]);
  assert.deepEqual(check(2, noReturned), { verdict: "unknown", reason: "evidence_missing" });
});

test("split proof: swapped manager, wrong amount, duplicate and foreign row are wrong", () => {
  const swappedRows = managerFullRows.map((row, i) => {
    const other = managerFullRows[(i + 1) % managerFullRows.length];
    return [row[0], other[1], row[2], row[3]];
  });
  assert.deepEqual(check(2, base([managerQuery({ rows: swappedRows }), returnedRegionQuery()])), {
    verdict: "wrong", reason: "tool_result_mismatch"
  });

  const badManagerAmount = managerFullRows.map((row, i) =>
    i === 0 ? [row[0], row[1], round4(row[2] + 1), row[3]] : row);
  assert.deepEqual(check(2, base([managerQuery({ rows: badManagerAmount }), returnedRegionQuery()])), {
    verdict: "wrong", reason: "tool_result_mismatch"
  });

  const badReturnedAmount = returnedRegionRows.map((row, i) =>
    i === 0 ? [row[0], row[1], round4(row[2] + 1), row[3]] : row);
  assert.deepEqual(check(2, base([managerQuery(), returnedRegionQuery({ rows: badReturnedAmount })])), {
    verdict: "wrong", reason: "tool_result_mismatch"
  });

  const duplicateManager = [...managerFullRows.slice(0, 3), managerFullRows[0]];
  assert.deepEqual(check(2, base([managerQuery({ rows: duplicateManager }), returnedRegionQuery()])), {
    verdict: "wrong", reason: "tool_result_mismatch"
  });

  const foreignRow = [...managerFullRows, ["north", "ghost manager", 1, 1]];
  assert.deepEqual(check(2, base([managerQuery({ rows: foreignRow }), returnedRegionQuery()])), {
    verdict: "wrong", reason: "tool_result_mismatch"
  });

  const duplicateRegion = [...returnedRegionRows.slice(0, 3), returnedRegionRows[0]];
  assert.deepEqual(check(2, base([managerQuery(), returnedRegionQuery({ rows: duplicateRegion })])), {
    verdict: "wrong", reason: "tool_result_mismatch"
  });
});

test("split proof: missing rows, narrowed filters and foreign source never complete", () => {
  const missingManager = managerFullRows.slice(0, 3);
  assert.deepEqual(check(2, base([managerQuery({ rows: missingManager }), returnedRegionQuery()])), {
    verdict: "unknown", reason: "evidence_incomplete"
  });

  const missingReturnedRegion = returnedRegionRows.slice(0, 3);
  assert.deepEqual(check(2, base([managerQuery(), returnedRegionQuery({ rows: missingReturnedRegion })])), {
    verdict: "unknown", reason: "evidence_missing"
  });

  const narrowed = query(
    {
      measures: ["superstore_orders.total_sales", "superstore_orders.order_count"],
      dimensions: [
        { field: "superstore_people.region" },
        { field: "superstore_people.regional_manager" }
      ],
      filters: [{ field: "superstore_orders.region", op: "eq", value: managerFullRows[0][0] }]
    },
    ["region", "regional_manager", "total_sales", "order_count"],
    [managerFullRows[0]]
  );
  assert.deepEqual(check(2, base([narrowed, returnedRegionQuery()])), {
    verdict: "unknown", reason: "evidence_missing"
  });

  // Same-session evidence from another connection cannot stand in for the
  // manager-mapping group.
  const foreignManager = {
    input: {
      connectionId: "other-db",
      measures: ["superstore_orders.total_sales"],
      dimensions: [
        { field: "superstore_people.region" },
        { field: "superstore_people.regional_manager" }
      ],
      filters: []
    },
    payload: {
      connectionId: "other-db",
      headers: ["region", "regional_manager", "total_sales"],
      rows: managerFullRows.map((row) => [row[0], row[1], row[2]])
    }
  };
  assert.deepEqual(check(2, base([foreignManager, returnedRegionQuery()])), {
    verdict: "wrong", reason: "wrong_connection"
  });

  // Foreign-connection manager evidence mixed into an otherwise complete
  // third round is still a connection mismatch.
  assert.deepEqual(check(2, base([managerQuery(), returnedRegionQuery(), foreignManager])), {
    verdict: "wrong", reason: "wrong_connection"
  });

  // A non-fixture dimension source is rejected as a dimension mismatch.
  const foreignDimension = query(
    {
      measures: ["superstore_orders.total_sales"],
      dimensions: [
        { field: "other_db.region" },
        { field: "superstore_people.regional_manager" }
      ],
      filters: []
    },
    ["region", "regional_manager", "total_sales"],
    managerFullRows.map((row) => [row[0], row[1], row[2]])
  );
  assert.deepEqual(check(2, base([foreignDimension, returnedRegionQuery()])), {
    verdict: "wrong", reason: "dimension_mismatch"
  });
});
