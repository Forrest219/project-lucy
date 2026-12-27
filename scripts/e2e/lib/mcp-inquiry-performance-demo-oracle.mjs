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
export const PATH_RETURN_ORDER_SALES = "sql:demo-mysql.superstore_declared_joins_path.return_order_sales";
// Agent-oracle-only fixed aggregates (same fixture, independent of any tool
// response). They are not part of checkDemoOracle's payload ref list.
const AGENT_MONTH = "sql:demo-mysql.superstore_orders.agent_month_stats";
const AGENT_TOTAL = "sql:demo-mysql.superstore_orders.agent_total_stats";
const AGENT_REGION = "sql:demo-mysql.superstore_orders.agent_region_month_stats";
const AGENT_RETURNS = "sql:demo-mysql.superstore_declared_joins_path.agent_returns_stats";
const AGENT_MANAGER = "sql:demo-mysql.superstore_declared_joins_path.agent_manager_stats";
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
      [GROUP]: [rows(`SELECT o.region, COUNT(DISTINCT o.order_id) AS order_count, SUM(o.profit)/SUM(o.sales) AS profit_margin ${orders} GROUP BY o.region`)],
      [YEAR]: [rows(`SELECT ${sales} ${orders} WHERE o.order_date >= '2025-01-01' AND o.order_date < '2026-01-01'`)],
      [CATEGORY]: [rows(`SELECT COUNT(DISTINCT o.order_id) AS order_count ${orders} WHERE o.category = 'Furniture'`)],
      [JOIN]: [rows(`SELECT o.region, p.regional_manager, ${sales}, COUNT(DISTINCT o.order_id) AS order_count
        ${orders} ${people} GROUP BY o.region, p.regional_manager`)],
      [MOM]: [totalNov, rows(`SELECT ${sales} ${orders} WHERE o.order_date >= '2025-12-01' AND o.order_date < '2026-01-01'`), totalNov],
      [REGION]: [totalNov,
        rows(`SELECT o.region, ${sales} ${orders} ${nov} GROUP BY o.region`),
        rows(`SELECT o.region, ${sales}, SUM(o.profit)/SUM(o.sales) AS profit_margin ${orders} ${nov} GROUP BY o.region`)],
      [PATH]: [rows(`SELECT ${sales} ${orders}`),
        rows(`SELECT o.region, r.returned, ${sales} ${orders} ${returns} GROUP BY o.region, r.returned`),
        rows(`SELECT r.returned, o.region, p.regional_manager, ${sales} ${orders} ${returns} ${people}
              GROUP BY r.returned, o.region, p.regional_manager`)],
      [PATH_RETURN_ORDER_SALES]: rows(`SELECT r.order_id, ROUND(SUM(o.sales), 4) AS total_sales
        FROM superstore_returns r JOIN superstore_orders o ON o.order_id = r.order_id
        WHERE r.returned = '是' GROUP BY r.order_id ORDER BY r.order_id`),
      [AGENT_MONTH]: rows(`SELECT substr(o.order_date, 1, 7) AS month, ${sales},
        COUNT(DISTINCT o.order_id) AS order_count, SUM(o.profit)/SUM(o.sales) AS profit_margin
        ${orders} WHERE o.order_date >= '2025-11-01' AND o.order_date < '2026-01-01'
        GROUP BY substr(o.order_date, 1, 7)`),
      [AGENT_TOTAL]: rows(`SELECT ${sales}, COUNT(DISTINCT o.order_id) AS order_count,
        SUM(o.profit)/SUM(o.sales) AS profit_margin ${orders}`),
      [AGENT_REGION]: rows(`SELECT substr(o.order_date, 1, 7) AS month, o.region, ${sales},
        COUNT(DISTINCT o.order_id) AS order_count, SUM(o.profit)/SUM(o.sales) AS profit_margin
        ${orders} WHERE o.order_date >= '2025-11-01' AND o.order_date < '2026-01-01'
        GROUP BY substr(o.order_date, 1, 7), o.region`),
      [AGENT_RETURNS]: rows(`SELECT o.region, r.returned, ${sales},
        COUNT(DISTINCT o.order_id) AS order_count ${orders} ${returns}
        GROUP BY o.region, r.returned`),
      [AGENT_MANAGER]: rows(`SELECT r.returned, o.region, p.regional_manager, ${sales},
        COUNT(DISTINCT o.order_id) AS order_count ${orders} ${returns} ${people}
        GROUP BY r.returned, o.region, p.regional_manager`)
    };
  } finally {
    db.close();
  }
}

// Shared read-only access to the fixed-SQL reference for independent judges
// (the agent oracle). Reads the same fixture and fixed aggregates; a failure
// is surfaced to the caller instead of a guessed value.
export function loadDemoReference() {
  expected ??= loadReference();
  return expected;
}

function sameValue(key, actual, value) {
  if (typeof value !== "number") return actual === value;
  if (typeof actual !== "number" && !(typeof actual === "string" && /^-?\d+(?:\.\d+)?$/.test(actual))) return false;
  return Math.abs(Number(actual) - value) <= (key === "profit_margin" ? 1e-8 : 0);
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
    expected = loadDemoReference();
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
