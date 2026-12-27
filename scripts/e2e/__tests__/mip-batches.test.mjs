import test from "node:test";
import assert from "node:assert/strict";

import { checkEvidence } from "../lib/mip-demo-evidence.mjs";
import { buildAgentTruth } from "../lib/mcp-inquiry-performance-agent-oracle.mjs";
import { loadDemoReference, PATH_RETURN_ORDER_SALES } from "../lib/mcp-inquiry-performance-demo-oracle.mjs";

const truth = buildAgentTruth(loadDemoReference());
const returnRows = loadDemoReference()[PATH_RETURN_ORDER_SALES];
const returnIds = returnRows.map((row) => row.order_id);
const returnSales = new Map(returnRows.map((row) => [row.order_id, Number(row.total_sales)]));
const round4 = (n) => Math.round(n * 1e4) / 1e4;
const sumIds = (ids) => round4(ids.reduce((sum, id) => sum + returnSales.get(id), 0));
const CONNECTION = "demo-mysql";

function query(input, headers, rows) {
  return {
    input: { connectionId: CONNECTION, ...input },
    payload: { connectionId: CONNECTION, headers, rows }
  };
}
const turnsOf = (...turnQueries) => turnQueries.map((queries) => ({ queries }));

const total = query({ measures: ["superstore_orders.total_sales"], filters: [] }, ["total_sales"], [[truth.total.total_sales]]);
const idQuery = (ids = returnIds) => query(
  {
    measures: [{ expr: "COUNT(DISTINCT superstore_returns.order_id)", name: "return_rows" }],
    dimensions: [{ field: "superstore_returns.order_id" }],
    filters: [{ field: "superstore_returns.returned", op: "eq", value: "是" }]
  },
  ["order_id", "return_rows"],
  ids.map((id) => [id, 1])
);
const batch = (ids, amount = sumIds(ids)) => query(
  {
    measures: [{ expr: "SUM(superstore_orders.sales)", name: "returned_sales" }, { expr: "SUM(superstore_orders.profit)", name: "returned_profit" }],
    dimensions: [],
    filters: [{ field: "superstore_orders.order_id", op: "in", values: ids }]
  },
  ["returned_sales", "returned_profit"],
  [[amount, 0]]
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
const check = (turnIndex, turns, kind = "path") => checkEvidence(turnIndex, turns, kind, truth);

test("path batches: 30+30 with repeated exploration and third-turn manager evidence", () => {
  const a = returnIds.slice(0, 30), b = returnIds.slice(30);
  const turns = turnsOf([total], [idQuery(), batch(a), batch(a), batch(b)], [managers]);
  assert.deepEqual(check(0, turns), { verdict: "correct", reason: "evidence_verified" });
  assert.deepEqual(check(1, turns), { verdict: "correct", reason: "evidence_verified" });
  assert.deepEqual(check(2, turns), { verdict: "correct", reason: "evidence_verified" });
});

test("path batches: 20+20+20 accepted", () => {
  const chunks = [0, 20, 40].map((start) => returnIds.slice(start, start + 20));
  const turns = turnsOf([total], [idQuery(), ...chunks.map((ids) => batch(ids))], [managers]);
  assert.equal(check(1, turns).verdict, "correct");
  assert.equal(check(2, turns).verdict, "correct");
});

test("path batches: wrong batch amount is wrong", () => {
  const a = returnIds.slice(0, 30), b = returnIds.slice(30);
  const turns = turnsOf([total], [idQuery(), batch(a, round4(sumIds(a) + 1)), batch(b)], [managers]);
  assert.deepEqual(check(1, turns), { verdict: "wrong", reason: "tool_result_mismatch" });
});

test("path batches: id list must come from the same turn and match the full return set", () => {
  const a = returnIds.slice(0, 30), b = returnIds.slice(30);
  const guessed = turnsOf([total], [batch(a), batch(b)], [managers]);
  assert.equal(check(1, guessed).verdict, "unknown");
  const split = turnsOf([total], [idQuery()], [batch(a), batch(b), managers]);
  assert.equal(check(2, split).verdict, "unknown");

  const partial = returnIds.slice(0, 59);
  const partialTurns = turnsOf([total], [idQuery(partial), batch(partial.slice(0, 30)), batch(partial.slice(30))]);
  assert.equal(check(1, partialTurns).verdict, "unknown");

  const extra = [...returnIds.slice(0, 59), "D-999999"];
  const extraTurns = turnsOf([total], [idQuery(extra), batch(a), batch(b)]);
  assert.deepEqual(check(1, extraTurns), { verdict: "wrong", reason: "tool_result_mismatch" });
});

test("path batches: overlapping batches do not form complete proof", () => {
  const first = returnIds.slice(0, 30), second = returnIds.slice(20, 50);
  const turns = turnsOf([total], [idQuery(), batch(first), batch(second)]);
  assert.equal(check(1, turns).verdict, "unknown");
});

test("path batches: third-turn manager evidence cannot be bypassed", () => {
  const a = returnIds.slice(0, 30), b = returnIds.slice(30);
  const turns = turnsOf([total], [idQuery(), batch(a), batch(b)], []);
  assert.equal(check(1, turns).verdict, "correct");
  assert.deepEqual(check(2, turns), { verdict: "unknown", reason: "evidence_missing" });
});

test("path batches: ambiguous structure is unknown and other kinds are not relaxed", () => {
  const ambiguous = query(
    {
      measures: [{ expr: "COUNT(DISTINCT superstore_returns.order_id)", name: "return_rows" }],
      dimensions: [{ field: "superstore_returns.order_id" }, { field: "superstore_orders.region" }]
    },
    ["order_id", "region", "return_rows"],
    returnIds.map((id) => [id, "east", 1])
  );
  assert.deepEqual(check(1, turnsOf([total], [ambiguous])), { verdict: "unknown", reason: "query_structure_unrecognized" });

  const a = returnIds.slice(0, 30), b = returnIds.slice(30);
  const legal = turnsOf([total], [idQuery(), batch(a), batch(b)], [managers]);
  assert.notEqual(check(1, legal, "join").verdict, "correct");
});
