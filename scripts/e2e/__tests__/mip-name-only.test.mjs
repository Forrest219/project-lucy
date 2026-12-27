import test from "node:test";
import assert from "node:assert/strict";

import { checkEvidence } from "../lib/mip-demo-evidence.mjs";
import { buildAgentTruth } from "../lib/mcp-inquiry-performance-agent-oracle.mjs";
import { loadDemoReference } from "../lib/mcp-inquiry-performance-demo-oracle.mjs";

const truth = buildAgentTruth(loadDemoReference());
const CONNECTION = "demo-mysql";

const DIMENSIONS = [
  { field: "superstore_orders.region", name: "region" },
  { field: "superstore_people.regional_manager", name: "regional_manager" }
];
const NAME_ONLY_MEASURES = [{ name: "total_sales" }, { name: "order_count" }];
const JOIN_HEADERS = ["region", "regional_manager", "total_sales", "order_count"];
const JOIN_ROWS = truth.join.map((row) => [row.region, row.regional_manager, row.total_sales, 7]);

function query(input, headers = JOIN_HEADERS, rows = JOIN_ROWS) {
  return {
    input: { connectionId: CONNECTION, ...input },
    payload: { connectionId: CONNECTION, headers, rows }
  };
}

function checkOne(item, kind = "join") {
  return checkEvidence(0, [{ queries: [item] }], kind, truth);
}

test("name-only: explicit superstore_orders source accepts fixture measures", () => {
  const item = query({
    sourceName: "superstore_orders",
    dimensions: DIMENSIONS,
    measures: NAME_ONLY_MEASURES,
    segments: ["superstore_orders.active_rows"]
  });
  assert.deepEqual(checkOne(item), { verdict: "correct", reason: "evidence_verified" });
});

test("name-only: requires explicit exact sourceName and exact source check", () => {
  const base = { dimensions: DIMENSIONS, measures: NAME_ONLY_MEASURES };
  assert.deepEqual(checkOne(query(base)), { verdict: "wrong", reason: "query_source_invalid" });
  assert.deepEqual(
    checkOne(query({ ...base, sourceName: "superstore_people" })),
    { verdict: "wrong", reason: "query_source_invalid" }
  );
  assert.deepEqual(
    checkOne(query({ ...base, sourceName: "superstore_orders", dimensions: [{ field: "superstore_people.regional_manager", name: "regional_manager" }] })),
    { verdict: "wrong", reason: "query_source_invalid" }
  );
  assert.deepEqual(
    checkOne(query({ ...base, sourceName: "superstore_orders", source: "other-db" })),
    { verdict: "wrong", reason: "query_source_invalid" }
  );
});

test("name-only: extra keys, unknown names and expr behavior stay unchanged", () => {
  const withSource = { sourceName: "superstore_orders", dimensions: DIMENSIONS };
  assert.deepEqual(
    checkOne(query({ ...withSource, measures: [{ name: "total_sales", alias: "x" }, { name: "order_count" }] })),
    { verdict: "wrong", reason: "query_source_invalid" }
  );
  assert.deepEqual(
    checkOne(query({ ...withSource, measures: [{ name: "sales" }, { name: "order_count" }] })),
    { verdict: "wrong", reason: "query_source_invalid" }
  );
  const exprMeasure = query({
    sourceName: "superstore_orders",
    dimensions: DIMENSIONS,
    measures: [{ name: "total_sales", expr: "sum(superstore_orders.sales)" }, { name: "order_count" }]
  });
  const headers = ["region", "regional_manager", "total_sales", "order_count"];
  const rows = truth.join.map((row) => [row.region, row.regional_manager, row.total_sales, 7]);
  assert.deepEqual(checkOne(query(exprMeasure.input, headers, rows)), { verdict: "correct", reason: "evidence_verified" });
});
