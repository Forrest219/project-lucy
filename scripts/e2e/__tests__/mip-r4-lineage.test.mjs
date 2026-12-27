import test from "node:test";
import assert from "node:assert/strict";

import { checkEvidence } from "../lib/mip-demo-evidence.mjs";
import { buildAgentTruth } from "../lib/mcp-inquiry-performance-agent-oracle.mjs";
import { loadDemoReference } from "../lib/mcp-inquiry-performance-demo-oracle.mjs";

const truth = buildAgentTruth(loadDemoReference());
const CONNECTION = "demo-mysql";
const NOV = "2025-11";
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

const active = ["superstore_orders.active_rows"];
function source(name = "superstore_orders") {
  return { connectionId: CONNECTION, schema: "dataforai", table: "dataforai." + name, sourceName: name };
}
function bare() {
  const measures = ["total_sales", "order_count"];
  return query({ measures, segments: active, filters: novFilter }, [...measures],
    [[truth.months[NOV].total_sales, 27]], { answer_verifiability: {
      schema_version: "1", sources: [source()],
      caliber: { measures: [...measures], dimensions: [], segments: [...active] }
    } });
}

test("fixture evidence binds bare scalar metrics to resolved source and returned columns", () => {
  assert.equal(check(0, turnsOf([bare()]), "mom").verdict, "correct");
  const q = bare();
  q.input.segments = [];
  q.payload.answer_verifiability.caliber.segments = [];
  q.input.filters = [...novFilter, { field: "superstore_orders.is_deleted", op: "=", value: 0 }];
  assert.equal(check(0, turnsOf([q]), "mom").verdict, "correct");
});

for (const [reason, mutate] of Object.entries({
  missing: q => delete q.payload.answer_verifiability,
  source: q => q.payload.answer_verifiability.sources.splice(0, 1, source("superstore_people")),
  foreign: q => q.payload.answer_verifiability.sources.push(source("foreign")),
  schema: q => q.payload.answer_verifiability.sources[0].schema = "other",
  table: q => q.payload.answer_verifiability.sources[0].table = "other.superstore_orders",
  connection: q => q.payload.answer_verifiability.sources[0].connectionId = "other",
  request: q => q.input.sourceName = "superstore_people",
  extra: q => q.payload.answer_verifiability.sources.push(source("superstore_people")),
  scope: q => q.input.segments = ["superstore_returns.active_rows"],
  measure: q => q.payload.answer_verifiability.caliber.measures.reverse(),
  headers: q => q.payload.headers.reverse(),
  rows: q => q.payload.rows[0][0] += 500,
  period: q => q.input.filters = decFilter
})) {
  test("bare evidence refuses inconsistent " + reason, () => {
    const q = bare();
    mutate(q);
    assert.notEqual(check(0, turnsOf([q]), "mom").verdict, "correct");
  });
}

test("a semantic alias must agree with the base value", () => {
  const q = bare();
  q.input.measures = [{ name: "monthly_revenue", expr: "superstore_orders.total_sales" }];
  q.payload.answer_verifiability.caliber.measures = ["monthly_revenue"];
  q.payload.headers = ["total_sales", "monthly_revenue"];
  q.payload.rows[0][1] = q.payload.rows[0][0];
  assert.equal(check(0, turnsOf([q]), "mom").verdict, "correct");
  q.payload.rows[0][1] += 1;
  assert.notEqual(check(0, turnsOf([q]), "mom").verdict, "correct");
});

test("standalone manager mapping validates active rows without proving sales", () => {
  const dims = ["superstore_people.region", "superstore_people.regional_manager", "superstore_people.is_deleted"];
  const q = query({ dimensions: dims, measures: [{ expr: "count(superstore_people.region)", name: "n" }] },
    ["region", "regional_manager", "is_deleted", "n"], truth.join.map(r => [r.region, r.regional_manager, 0, 1]),
    { answer_verifiability: { schema_version: "1", sources: [source("superstore_people")],
      caliber: { dimensions: dims, measures: ["n"], segments: [] } } });
  const amounts = query({ measures: ["superstore_orders.total_sales"], dimensions: ["superstore_orders.region"] },
    ["region", "total_sales"], truth.join.map(r => [r.region, r.total_sales]));
  assert.notEqual(check(0, turnsOf([q]), "join").verdict, "correct");
  assert.equal(check(0, turnsOf([amounts, q]), "join").verdict, "correct");
  q.input.sourceName = "superstore_orders";
  assert.notEqual(check(0, turnsOf([amounts, q]), "join").verdict, "correct");
  delete q.input.sourceName;
  q.payload.rows[0][2] = 1;
  assert.notEqual(check(0, turnsOf([amounts, q]), "join").verdict, "correct");
});

test("an explicit dimension cannot override conflicting response evidence or a foreign segment", () => {
  const q = bare();
  const proof = q.payload.answer_verifiability;
  proof.caliber.dimensions = ["superstore_orders.order_date_month"];
  q.input.dimensions = proof.caliber.dimensions;
  q.payload.headers.unshift("month");
  q.payload.rows[0].unshift(NOV);
  assert.equal(check(0, turnsOf([q]), "mom").verdict, "correct");
  proof.sources[0].connectionId = "wrong";
  assert.notEqual(check(0, turnsOf([q]), "mom").verdict, "correct");
  proof.sources[0].connectionId = CONNECTION;
  proof.caliber.measures = ["total_profit"];
  assert.notEqual(check(0, turnsOf([q]), "mom").verdict, "correct");
  delete q.payload.answer_verifiability;
  q.input.segments = ["bogus"];
  assert.notEqual(check(0, turnsOf([q]), "mom").verdict, "correct");
});
