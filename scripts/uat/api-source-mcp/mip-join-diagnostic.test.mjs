import test from "node:test";
import assert from "node:assert/strict";
import { activeQuery, owner } from "./mip-agent-active-segment.mjs";
import { verifyActiveJoin } from "./mip-join-diagnostic.mjs";

test("active JOIN requires the declared edge, both metrics, exact groups and requested order", () => {
  const truth = { data: owner().data, activeQuery };
  const headers = ["region", "regional_manager", "total_sales", "order_count"];
  const rows = truth.data.manager.map(group => headers.map(k => group[k])).sort((a,b) => b[2] - a[2]);
  const sql = `SELECT superstore_orders.region AS region, superstore_people.regional_manager AS regional_manager,
    SUM(CASE WHEN superstore_orders.is_deleted=0 THEN superstore_orders.sales END) AS total_sales,
    COUNT(DISTINCT CASE WHEN superstore_orders.is_deleted=0 THEN superstore_orders.order_id END) AS order_count
    FROM superstore_orders LEFT JOIN superstore_people ON superstore_people.region=superstore_orders.region
    GROUP BY region, regional_manager ORDER BY total_sales DESC`;
  const payload = { connectionId: "demo-mysql", headers, rows, sql };
  assert.equal(verifyActiveJoin(payload, truth, true), true);
  const reversed = { ...payload, rows: rows.toReversed() };
  assert.equal(verifyActiveJoin(reversed, truth, true), false);
  assert.equal(verifyActiveJoin(reversed, truth, false), true);
  for (const change of [
    { rows: rows.slice(1) }, { sql: sql.replace("people.region=", "people.id=") },
    { headers: headers.slice(0, 3), rows: rows.map(row => row.slice(0, 3)) },
    { rows: rows.map(([region, name, amt, count]) => [region, name, amt, count + 1]) }
  ]) assert.equal(verifyActiveJoin({ ...payload, ...change }, truth, false), false);
});
