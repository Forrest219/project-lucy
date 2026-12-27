import test from "node:test";
import assert from "node:assert/strict";

import { checkEvidence } from "../lib/mip-demo-evidence.mjs";
import { buildAgentTruth } from "../lib/mcp-inquiry-performance-agent-oracle.mjs";
import { loadDemoReference } from "../lib/mcp-inquiry-performance-demo-oracle.mjs";

const truth = buildAgentTruth(loadDemoReference());
const CONNECTION = "demo-mysql";

const DEMO_MEASURES = ["total_sales", "order_count"];
const DEMO_DIMENSIONS = [
  { field: "superstore_orders.region" },
  { field: "superstore_people.regional_manager" }
];
const DEMO_FILTERS = [{ field: "superstore_orders.is_deleted", op: "=", value: 0 }];

function query(input, headers, rows, payloadExtra = {}) {
  return {
    input: { connectionId: CONNECTION, ...input },
    payload: { connectionId: CONNECTION, headers, rows, ...payloadExtra }
  };
}

function turnsOf(...turnQueries) {
  return turnQueries.map((queries) => ({ queries }));
}

function check(turns, kind = "join") {
  return checkEvidence(0, turns, kind, truth);
}

const joinRows = truth.join.map((row) => [row.region, row.regional_manager, row.total_sales, 7]);
const joinHeaders = ["region", "regional_manager", "total_sales", "order_count"];

test("qualified: bare fixture measures accepted with explicit superstore_orders dimension", () => {
  const paired = query(
    { measures: DEMO_MEASURES, dimensions: DEMO_DIMENSIONS, filters: DEMO_FILTERS },
    joinHeaders,
    joinRows
  );
  assert.deepEqual(check(turnsOf([paired])), { verdict: "correct", reason: "evidence_verified" });

  const objectField = query(
    {
      measures: [{ field: "total_sales" }, { field: "order_count" }],
      dimensions: DEMO_DIMENSIONS,
      filters: DEMO_FILTERS
    },
    joinHeaders,
    joinRows
  );
  assert.deepEqual(check(turnsOf([objectField])), { verdict: "correct", reason: "evidence_verified" });
});

test("qualified: missing source or fake source stays rejected", () => {
  const missingDim = query(
    { measures: DEMO_MEASURES, dimensions: [], filters: DEMO_FILTERS },
    ["total_sales", "order_count"],
    [[truth.total.total_sales, 7]]
  );
  assert.deepEqual(check(turnsOf([missingDim])), { verdict: "wrong", reason: "query_source_invalid" });

  const peopleDimOnly = query(
    {
      measures: DEMO_MEASURES,
      dimensions: [{ field: "superstore_people.regional_manager" }],
      filters: DEMO_FILTERS
    },
    ["regional_manager", "total_sales", "order_count"],
    truth.join.map((row) => [row.regional_manager, row.total_sales, 7])
  );
  assert.deepEqual(check(turnsOf([peopleDimOnly])), { verdict: "wrong", reason: "query_source_invalid" });

  const fakeTable = query(
    {
      measures: ["superstore_people.total_sales", "order_count"],
      dimensions: DEMO_DIMENSIONS,
      filters: DEMO_FILTERS
    },
    joinHeaders,
    joinRows
  );
  assert.deepEqual(check(turnsOf([fakeTable])), { verdict: "wrong", reason: "query_source_invalid" });

  const unknownTable = query(
    {
      measures: ["other_db.total_sales"],
      dimensions: DEMO_DIMENSIONS,
      filters: DEMO_FILTERS
    },
    joinHeaders,
    joinRows
  );
  assert.deepEqual(check(turnsOf([unknownTable])), { verdict: "wrong", reason: "query_source_invalid" });

  const notAllowlisted = query(
    {
      measures: ["sales", "order_count"],
      dimensions: DEMO_DIMENSIONS,
      filters: DEMO_FILTERS
    },
    joinHeaders,
    joinRows
  );
  assert.deepEqual(check(turnsOf([notAllowlisted])), { verdict: "wrong", reason: "query_source_invalid" });

  const foreignDimension = query(
    {
      measures: DEMO_MEASURES,
      dimensions: [...DEMO_DIMENSIONS, { field: "other_db.region" }],
      filters: DEMO_FILTERS
    },
    joinHeaders,
    joinRows
  );
  assert.deepEqual(check(turnsOf([foreignDimension])), { verdict: "wrong", reason: "query_source_invalid" });

  const foreignSourceField = query(
    {
      measures: DEMO_MEASURES,
      dimensions: DEMO_DIMENSIONS,
      filters: DEMO_FILTERS,
      source: "other-db"
    },
    joinHeaders,
    joinRows
  );
  assert.deepEqual(check(turnsOf([foreignSourceField])), { verdict: "wrong", reason: "query_source_invalid" });
});

test("qualified: semantic connection and strong result checks remain enforced", () => {
  const wrongInputConnection = {
    input: {
      connectionId: "other-mysql",
      measures: DEMO_MEASURES,
      dimensions: DEMO_DIMENSIONS,
      filters: DEMO_FILTERS
    },
    payload: { connectionId: CONNECTION, headers: joinHeaders, rows: joinRows }
  };
  assert.deepEqual(check(turnsOf([wrongInputConnection])), { verdict: "wrong", reason: "wrong_connection" });

  const wrongPayloadConnection = query(
    { measures: DEMO_MEASURES, dimensions: DEMO_DIMENSIONS, filters: DEMO_FILTERS },
    joinHeaders,
    joinRows,
    { connectionId: "other-mysql" }
  );
  assert.deepEqual(check(turnsOf([wrongPayloadConnection])), { verdict: "wrong", reason: "wrong_connection" });

  const wrongValue = query(
    { measures: DEMO_MEASURES, dimensions: DEMO_DIMENSIONS, filters: DEMO_FILTERS },
    joinHeaders,
    joinRows.map((row, i) => (i === 0 ? [row[0], row[1], row[2] + 1, row[3]] : row))
  );
  assert.deepEqual(check(turnsOf([wrongValue])), { verdict: "wrong", reason: "tool_result_mismatch" });

  const missingColumn = query(
    { measures: DEMO_MEASURES, dimensions: DEMO_DIMENSIONS, filters: DEMO_FILTERS },
    ["region", "regional_manager", "order_count"],
    joinRows.map((row) => [row[0], row[1], row[3]])
  );
  assert.deepEqual(check(turnsOf([missingColumn])), { verdict: "unknown", reason: "payload_column_missing" });
});
