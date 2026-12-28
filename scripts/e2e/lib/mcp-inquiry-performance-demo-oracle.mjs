import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const GROUP = "sql:demo-mysql.region_order_count_profit_margin";
const YEAR = "sql:demo-mysql.superstore_orders.sales_by_year_2025";
const CATEGORY = "sql:demo-mysql.superstore_orders.order_count_category_Furniture";
const JOIN = "sql:demo-mysql.superstore_orders_people_by_region";
const MOM = "sql:demo-mysql.superstore_orders.sales_2025_11_12_mom";
const REGION = "sql:demo-mysql.superstore_orders.sales_2025_11_by_region_margin";
const PATH = "sql:demo-mysql.superstore_declared_joins_path";
const fixture = new URL("../../../examples/docker-demo/mysql/01-init.sql", import.meta.url);
let expected;

// Expand only the deterministic MCP controls for the three existing P1-54
// turns. The owner text and the role/token binding are unchanged.
export function followControl(control, oracle, turns) {
  if (![MOM, REGION, PATH].includes(oracle?.ref) || turns?.length !== 3) return control;
  const query = (dimensions = [], month = null, margin = false) => ({
    ...control.query,
    measures: ["superstore_orders.total_sales", ...(margin ? ["superstore_orders.profit_margin"] : [])],
    dimensions: dimensions.map((field) => ({ field })),
    filters: month ? [
      { field: "superstore_orders.order_date", op: "gte", value: `2025-${month}-01` },
      { field: "superstore_orders.order_date", op: "lt", value: month === 11 ? "2025-12-01" : "2026-01-01" }
    ] : []
  });
  const region = "superstore_orders.region";
  const returned = "superstore_returns.returned";
  const nov = query([], 11);
  const steps = {
    [MOM]: [nov, query([], 12), nov],
    [REGION]: [nov, query([region], 11), query([region], 11, true)],
    // The first dimension anchors the left side. Keep orders without returns
    // in both turns and add the manager dimension on the last one.
    [PATH]: [query(), query([region, returned]), query([region, returned, "superstore_people.regional_manager"])]
  }[oracle.ref];
  return { ...control, begin: turns[0].text, followTurns: turns.map(({ text }) => text), query: { steps } };
}

// Recompute from the owner fixture, independently of the MCP endpoint. No
// SQL from a tool response is ever executed. The in-memory copy lives only
// for the duration of these fixed aggregate queries.
function loadReference() {
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
  const sql = readFileSync(fixture, "utf8");
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(sql.replaceAll(" ON UPDATE CURRENT_TIMESTAMP", ""));
    const rows = (statement) => db.prepare(statement).all();
    const sales = "ROUND(SUM(o.sales), 4) AS total_sales";
    const orders = "FROM superstore_orders o";
    const people = "LEFT JOIN superstore_people p ON o.region = p.region";
    const returns = "LEFT JOIN superstore_returns r ON o.order_id = r.order_id";
    const nov = "WHERE o.order_date >= '2025-11-01' AND o.order_date < '2025-12-01'";
    const totalNov = rows(`SELECT ${sales} ${orders} ${nov}`);
    return {
      fixtureDigest: `sha256:${createHash("sha256").update(sql).digest("hex")}`,
      // Only fixed fixture fields, never a query supplied by a client.
      lines: rows(`SELECT o.region, r.returned, p.regional_manager, o.order_date,
        ROUND(o.sales * 10000) AS sales, ROUND(o.profit * 10000) AS profit, o.order_id
        ${orders} ${returns} ${people} WHERE o.is_deleted=0`),
      [GROUP]: [rows(`SELECT o.region, COUNT(DISTINCT o.order_id) AS order_count, SUM(o.profit)/SUM(o.sales) AS profit_margin ${orders} GROUP BY o.region`)],
      [YEAR]: [rows(`SELECT ${sales} ${orders} WHERE o.order_date >= '2025-01-01' AND o.order_date < '2026-01-01'`)],
      [CATEGORY]: [rows(`SELECT COUNT(DISTINCT o.order_id) AS order_count ${orders} WHERE o.category = 'Furniture'`)],
      [JOIN]: [rows(`SELECT o.region, p.regional_manager, ${sales}, COUNT(DISTINCT o.order_id) AS order_count
        ${orders} ${people} GROUP BY o.region, p.regional_manager`)],
      [MOM]: [totalNov, rows(`SELECT ${sales} ${orders} WHERE o.order_date >= '2025-12-01' AND o.order_date < '2026-01-01'`), totalNov],
      regionProfit: rows(`SELECT o.region, ${sales}, ROUND(SUM(o.profit), 4) AS total_profit,
        SUM(o.profit)/SUM(o.sales) AS profit_margin ${orders} ${nov} GROUP BY o.region`),
      [REGION]: [totalNov,
        rows(`SELECT o.region, ${sales} ${orders} ${nov} GROUP BY o.region`),
        rows(`SELECT o.region, ${sales}, SUM(o.profit)/SUM(o.sales) AS profit_margin ${orders} ${nov} GROUP BY o.region`)],
      pathProfit: [null,
        rows(`SELECT o.region, r.returned, ${sales}, ROUND(SUM(o.profit), 4) AS total_profit
              ${orders} ${returns} GROUP BY o.region, r.returned`),
        rows(`SELECT o.region, r.returned, p.regional_manager, ${sales}, ROUND(SUM(o.profit), 4) AS total_profit
              ${orders} ${returns} ${people} GROUP BY o.region, r.returned, p.regional_manager`)],
      [PATH]: [rows(`SELECT ${sales} ${orders}`),
        rows(`SELECT o.region, r.returned, ${sales} ${orders} ${returns} GROUP BY o.region, r.returned`),
        rows(`SELECT r.returned, o.region, p.regional_manager, ${sales} ${orders} ${returns} ${people}
              GROUP BY r.returned, o.region, p.regional_manager`)]
    };
  } finally {
    db.close();
  }
}

function sameValue(key, actual, value) {
  if (typeof value !== "number") return actual === value;
  if (typeof actual !== "number" && !(typeof actual === "string" && /^-?\d+(?:\.\d+)?$/.test(actual))) return false;
  return Math.abs(Number(actual) - value) <= (key === "profit_margin" ? 1e-8 : 0);
}

// Agent judgments use the same independent fixture as the direct controls.
// Return a copy so a caller cannot change truth across attempts.
export function demoTurnTruth(ref, index, withProfit = false) {
  if (![JOIN, MOM, REGION, PATH].includes(ref)) return null;
  expected ??= loadReference();
  if (withProfit && ref === PATH && (index === 1 || index === 2)) return structuredClone(expected.pathProfit[index]);
  if (withProfit && ref === REGION && index === 2) return structuredClone(expected.regionProfit);
  const rows = expected[ref][index];
  if (!rows) return null;
  if (ref === MOM && index === 2) {
    const [previous, current] = expected[MOM].map(group => group[0].total_sales);
    return { previous, current, changeRatio: (current - previous) / previous };
  }
  // The natural question requests sales and manager, not the control count.
  if (ref === JOIN) return rows.map(({ region, regional_manager, total_sales }) =>
    ({ region, regional_manager, total_sales }));
  return structuredClone(rows);
}

// Match a multiset, preserving duplicate rows and SQL NULLs.
export function compareRows(payload, truth, connectionId) {
  const { headers, rows, totalRows } = payload ?? {};
  const keys = Object.keys(truth[0] ?? {});
  if (!keys.length || !Array.isArray(rows) || !Array.isArray(headers) ||
      headers.length !== keys.length || !keys.every((key) => headers.includes(key)) ||
      !rows.every((row) => Array.isArray(row) && row.length === keys.length) || !payload.connectionId) {
    return "not_verifiable";
  }
  const remaining = [...truth];
  const matches = payload.connectionId === connectionId && rows.length === remaining.length &&
    (totalRows === undefined || totalRows === rows.length) && rows.every((row) => {
      const i = remaining.findIndex((target) => headers.every((key, j) => sameValue(key, row[j], target[key])));
      if (i < 0) return false;
      remaining.splice(i, 1);
      return true;
    });
  return matches ? "matched" : "mismatched";
}

export function checkDemoOracle(ref, payloads, sessionDigest) {
  if (![GROUP, YEAR, CATEGORY, JOIN, MOM, REGION, PATH].includes(ref)) return null;
  try {
    expected ??= loadReference();
  } catch {
    return { status: "not_verifiable", reason: "demo_fixture_unavailable", ref, details: {} };
  }
  const truth = expected[ref];
  const details = { fixtureDigest: expected.fixtureDigest, sessionDigest };
  if (truth.length !== payloads.length || (truth.length > 1 && !sessionDigest)) {
    return { status: "not_verifiable", reason: "incomplete_same_session_evidence", ref, details };
  }
  details.checks = truth.map((rows, i) => compareRows(payloads[i], rows, "demo-mysql"));
  const status = details.checks.includes("mismatched") ? "mismatched" :
    details.checks.includes("not_verifiable") ? "not_verifiable" : "matched";
  if (ref === MOM && status === "matched") {
    const [, dec, nov] = payloads.map((p) => Number(p.rows[0][0]));
    details.monthOverMonth = (dec - nov) / nov;
  }
  return { status, reason: status === "matched" ? null : "demo_oracle_" + status, ref, details };
}

// Independent totals at the actual grain for diagnosing partial answers.
// Completeness must still be checked against the original business dimensions.
export function demoBreakdown(month, dimensions) {
  expected ??= loadReference();
  const groups = new Map();
  for (const r of expected.lines) {
    if (month && !r.order_date.startsWith(month + "-")) continue;
    const key = JSON.stringify(dimensions.map(k => r[k]));
    const g = groups.get(key) ?? { sales:0, profit:0, orders:new Set() };
    g.sales += r.sales;
    g.profit += r.profit;
    g.orders.add(r.order_id);
    groups.set(key, g);
  }
  return new Map(Array.from(groups, ([key,g]) => [key,{
    total_sales:g.sales / 10000, total_profit:g.profit / 10000,
    order_count:g.orders.size, profit_margin:g.profit / g.sales
  }]));
}
