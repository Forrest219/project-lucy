// QB-FOLLOW-03, turn 2 only. The host SQL is evidence, never executable input.
// A semi-join must agree with the independent join oracle, including cardinality.
export function returnReference(db) {
  const status = db.prepare(`SELECT COUNT(*) AS n, COUNT(DISTINCT order_id) AS orders,
    COUNT(CASE WHEN returned='是' AND is_deleted=0 THEN 1 END) AS active
    FROM superstore_returns`).get();
  const ref = db.prepare(`SELECT ROUND(SUM(o.sales),4) AS sales, COUNT(DISTINCT o.order_id) AS orders
    FROM superstore_orders o WHERE o.is_deleted=0 AND EXISTS (
      SELECT 1 FROM superstore_returns r WHERE r.order_id=o.order_id AND r.returned='是' AND r.is_deleted=0
    )`).get();
  if (!status.n || status.n !== status.active || status.n !== status.orders || status.orders !== ref.orders)
    throw Error("return_keys_or_status_changed");
  return ref;
}

const orders = "dataforai.superstore_orders AS superstore_orders";
const returns = "dataforai.superstore_returns AS superstore_returns";
const edge = "superstore_returns.order_id = superstore_orders.order_id";
const status = "superstore_returns.returned AS returned";
const measures = `SUM(CASE WHEN superstore_orders.is_deleted = 0 THEN superstore_orders.sales END) AS total_sales,
  COUNT(DISTINCT CASE WHEN superstore_orders.is_deleted = 0 THEN superstore_orders.order_id END) AS order_count`;
const byStatus = `SELECT ${status}, superstore_returns.is_deleted AS is_deleted, ${measures}
  FROM ${returns} LEFT JOIN ${orders} ON ${edge}
  GROUP BY superstore_returns.returned, superstore_returns.is_deleted ORDER BY 1, 2`;
const projection = `SELECT COALESCE(superstore_orders_agg.returned, superstore_returns_agg.returned) AS returned,
  superstore_orders_agg.total_sales, superstore_orders_agg.order_count, superstore_returns_agg.returned_order_count
  FROM superstore_orders_agg`;
const combine = "superstore_returns_agg ON superstore_orders_agg.returned = superstore_returns_agg.returned";
const preaggregated = `WITH superstore_orders_agg AS (SELECT ${status}, ${measures}
  FROM ${orders} JOIN ${returns} ON ${edge} GROUP BY superstore_returns.returned),
  superstore_returns_agg AS (SELECT ${status}, COUNT(DISTINCT superstore_returns.order_id) AS returned_order_count
  FROM ${returns} GROUP BY superstore_returns.returned)
  ${projection} LEFT JOIN ${combine} UNION ALL ${projection} RIGHT JOIN ${combine}
  WHERE NOT EXISTS(SELECT 1 FROM superstore_orders_agg WHERE superstore_orders_agg.returned = superstore_returns_agg.returned)
  ORDER BY 1`;

// Exact compiler shapes only. No SQL rewriting, substring matches or general CTE inference.
const compact = sql => sql.trim().replace(/\s+/g, " ");
const decimal = (v, expected) => (typeof v === "number" || typeof v === "string") &&
  /^-?\d+(?:\.\d+)?$/.test(String(v)) && Number(v) === expected;

export function returnProjection(p, data, truth) {
  const ref = data.returnReference, target = data.returns?.[0];
  if (!ref || data.returns.length !== 1 || target.returned !== "是" ||
      ref.sales !== target.total_sales || ref.orders !== target.order_count ||
      truth.returned.length !== 1 || ref.sales !== truth.returned[0].sales ||
      p?.connectionId !== "demo-mysql" || typeof p.sql !== "string" || p.totalRows !== 1 ||
      !Array.isArray(p.headers) || !Array.isArray(p.rows) || p.rows.length !== 1 ||
      !Array.isArray(p.rows[0]) || p.rows[0].length !== 4 || p.headers.length !== 4) return false;
  const sql = compact(p.sql), limit = sql.match(/ LIMIT ([1-9]\d*)$/);
  if (!limit || !Number.isSafeInteger(Number(limit[1]))) return false;
  const body = sql.slice(0, limit.index), row = p.rows[0];
  if (row[0] !== "是") return false;
  const columns = names => names.every((name,i) => p.headers[i] === name);
  if (body === compact(byStatus))
    return columns(["returned","is_deleted","total_sales","order_count"]) &&
      decimal(row[1],0) && decimal(row[2],ref.sales) && decimal(row[3],ref.orders);
  return body === compact(preaggregated) &&
    columns(["returned","total_sales","order_count","returned_order_count"]) &&
    decimal(row[1],ref.sales) && decimal(row[2],ref.orders) && decimal(row[3],ref.orders);
}
