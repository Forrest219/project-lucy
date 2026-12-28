// Match the P1-54 questions against the same independent queries as the
// direct MCP lane. Never substitute a tool result for the host's final answer.
import { compareRows, getDemoReference } from "./mcp-inquiry-performance-demo-oracle.mjs";
import { prepareOpsControl, reconcileOpsJourney } from "./mcp-inquiry-performance-ops-oracle.mjs";

const unknown = (reason) => ({ verdict: "unknown", reason });
const checked = (ok) => ok
  ? { verdict: "correct", reason: "answer matches the independent reference" }
  : { verdict: "wrong", reason: "answer differs from the independent reference" };

// Preserve units, signs and display precision. A displayed amount can be
// rounded, an integer count cannot. No implicit 10,000x scaling.
export function matches(text, target, kind = "amount") {
  if (!Number.isFinite(target)) return false;
  const normalized = text.normalize("NFKC").replaceAll("−", "-").replaceAll("**", "");
  for (const match of normalized.matchAll(/([+-]?\d+(?:,\d{3})*(?:\.\d+)?)\s*([万%]?)/gu)) {
    const digits = match[1].replaceAll(",", "");
    const scale = match[2] === "万" ? 10000 : match[2] === "%" ? 0.01 : 1;
    const actual = Number(digits) * scale;
    if (kind === "count" && scale === 1 && actual === target) return true;
    if (kind === "count" || (kind === "amount" && scale === 0.01)) continue;
    const precision = digits.split(".")[1]?.length ?? 0;
    const limit = kind === "rate" ? 0.00005 : Math.abs(target) * 0.0005;
    const tolerance = Math.min(scale * 0.5 * 10 ** -precision, limit);
    if (Math.abs(actual - target) <= tolerance + 1e-8) return true;
  }
  return false;
}

const regions = {
  "Central South": /\bcentral\s+south\b|中南/i,
  East: /\beast\b|华东|东部/i,
  Northeast: /\bnorth\s*east\b|东北/i,
  Southwest: /\bsouth\s*west\b|西南/i
};

function regionalRows(text, rows, { sales = false, margin = false, orders = false } = {}) {
  const lines = text.split(/[\n；;]/);
  return rows.every((row) => lines.some((line) =>
    regions[row.region]?.test(line) &&
    (!row.regional_manager || line.toLowerCase().includes(row.regional_manager.toLowerCase())) &&
    (!orders || matches(line, row.order_count, "count")) &&
    (!sales || matches(line, row.total_sales)) &&
    (!margin || matches(line, row.profit_margin, "rate"))
  ));
}

// Claude-compatible adapters emit either a tool_result block, its content
// (array of text chunks), or the JSON string itself.
function queryPayloads(value) {
  if (Array.isArray(value)) return value.flatMap(queryPayloads);
  if (typeof value === "string") {
    try { return queryPayloads(JSON.parse(value)); } catch { return []; }
  }
  if (value == null || typeof value !== "object" || value.is_error || value.isError) return [];
  if (value.type === "text") return queryPayloads(value.text);
  if (value.content) return queryPayloads(value.content);
  return value.connectionId && Array.isArray(value.headers) && Array.isArray(value.rows) &&
    value.rows.length && value.rows.every(row => Array.isArray(row) && row.length === value.headers.length) ? [value] : [];
}

// Aliases affect the displayed column label only. Keep the connection,
// shape and exact independent value checks in the shared MCP oracle.
function canonicalResult(payload) {
  const headers = payload.headers.map((header) => {
    if (["sales_total", "sales_sum"].includes(header)) return "total_sales";
    return typeof header === "string" ? header.replace(/^(order_count|call_count)_(val|value)$/, "$1") : header;
  });
  return { ...payload, headers };
}

function checkDual(text, payloads, context) {
  if (!context || payloads.length !== 2) return unknown("two independent connections required");
  const ordered = ["demo-mysql", "lucy-ops"].map((id) => payloads.find((p) => p.connectionId === id));
  if (!ordered.every(Boolean)) return checked(false);
  const journey = {
    outcome: "correct", correctness: "unknown",
    mcpCalls: ordered.map(canonicalResult).map((payload) => ({ tool: "lucy_query", payload, parsed: { ok: true } }))
  };
  reconcileOpsJourney(journey, context);
  if (journey.oracle?.status === "mismatched") return checked(false);
  if (journey.oracle?.status !== "matched") return unknown("ops snapshot unavailable");
  return checked(ordered.every((p) => matches(text, Number(p.rows[0][0]), "count")));
}

export function createFormalAgentOracle({ container, readOpsSnapshot } = {}) {
  const check = ({ testCase, turnIndex = 0, toolResults = [], finalAnswer, oracleContext }) => {
    const text = String(finalAnswer ?? "").trim();
    if (!text) return checked(false);
    const payloads = queryPayloads(toolResults);
    if (!turnIndex && !payloads.length) return unknown("missing initial Lucy query result");
    const { id, oracle } = testCase;
    if (id === "QB-DB-01") return checkDual(text, payloads, oracleContext);
    if (id === "QB-BIZ-01" && oracle?.kind === "exact") {
      return checked(matches(text, oracle.expect?.order_count, "count") && matches(text, oracle.expect?.total_sales));
    }
    let truth;
    try { truth = getDemoReference(oracle?.ref); }
    catch { return unknown("demo fixture unavailable"); }
    const rows = truth?.[turnIndex];
    if (!rows?.length) return unknown("unresolved independent query");
    switch (id) {
      case "QB-BIZ-02a": return checked(regionalRows(text, rows, { orders: true, margin: true }));
      case "QB-BIZ-02c": return checked(matches(text, rows[0].total_sales));
      case "QB-BIZ-02d": return checked(matches(text, rows[0].order_count, "count"));
      case "QB-JOIN-01": return checked(regionalRows(text, rows, { sales: true }));
      case "QB-FOLLOW-01": {
        if (turnIndex < 2) return checked(matches(text, rows[0].total_sales));
        const nov = truth[0][0].total_sales, dec = truth[1][0].total_sales;
        const decrease = /降|减少|跌|下滑|decreas|declin|drop|[-−]\s*\d/i.test(text);
        return checked(decrease === (dec < nov) &&
          (matches(text, Math.abs(dec - nov)) || matches(text, dec - nov) ||
            matches(text, Math.abs((dec - nov) / nov), "rate") || matches(text, (dec - nov) / nov, "rate")));
      }
      case "QB-FOLLOW-02":
        if (!turnIndex) return checked(matches(text, rows[0].total_sales));
        return checked(regionalRows(text, rows, { sales: turnIndex === 1, margin: turnIndex === 2 }));
      case "QB-FOLLOW-03":
        if (!turnIndex) return checked(matches(text, rows[0].total_sales));
        if (turnIndex === 1) {
          const returned = rows.filter((row) => row.returned != null);
          const total = returned.reduce((sum, row) => sum + row.total_sales, 0);
          return checked(matches(text, total) || regionalRows(text, returned, { sales: true }));
        }
        // The final follow-up groups the previous returns by manager.
        // A manager can own multiple regions, and the answer need not
        // repeat the region column. Recompute the subtotal per manager.
        {
          const managers = new Map();
          for (const { returned, regional_manager, total_sales } of rows) {
            if (returned == null) continue;
            if (!regional_manager) return unknown("missing manager mapping");
            managers.set(regional_manager, (managers.get(regional_manager) ?? 0) + total_sales);
          }
          const lines = text.split(/[\n；;]/);
          return checked(managers.size > 0 && [...managers].every(([name, sales]) =>
            lines.some(line => line.toLowerCase().includes(name.toLowerCase()) && matches(line, sales))));
        }
      default: return unknown("unrecognized P1-54 question");
    }
  };
  // Only a complete, correctly named query result supplies the optional
  // firstCorrectResultMs milestone. A partial answer or a split query can
  // still be verified from the final text without inventing this time.
  check.result = ({ testCase, turnIndex, toolResult }) => {
    let rows;
    try {
      rows = testCase.oracle?.kind === "exact" ? [testCase.oracle.expect]
        : getDemoReference(testCase.oracle?.ref)?.[turnIndex];
    } catch { return null; }
    if (!rows?.[0]) return null;
    return queryPayloads(toolResult).some((payload) => {
      let expected = rows;
      if (testCase.id === "QB-JOIN-01" && !payload.headers.includes("order_count")) {
        expected = rows.map(({ order_count, ...rest }) => rest);
      }
      return compareRows(canonicalResult(payload), expected, "demo-mysql") === "matched";
    });
  };
  // Bracket the actual request with the read-only audit snapshots. This
  // setup must run before the per-turn clocks, not inside the measured CLI.
  check.prepare = ({ testCase }) => testCase.id === "QB-DB-01"
    ? prepareOpsControl({ oracle: testCase.oracle, control: testCase.mcpControls[0] }, container, readOpsSnapshot)
    : null;
  return check;
}
