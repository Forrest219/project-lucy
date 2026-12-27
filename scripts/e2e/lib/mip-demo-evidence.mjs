/**
 * Semantic evidence verifier for the demo-business Agent journeys
 * (QB-FOLLOW-01/02/03, QB-JOIN-01). Only successful session queries are
 * checked against the independent fixed-SQL truth; final answers stay in the
 * answer oracle. Exact anomalies on target facts are `wrong`, and missing or
 * incomplete evidence is `unknown`; earlier missing evidence is never
 * overridden by a later complete-looking turn.
 */
import { loadDemoReference, PATH_RETURN_ORDER_SALES } from "./mcp-inquiry-performance-demo-oracle.mjs";
import { recognizeReturnAggregate } from "./mip-return-proof.mjs";

const CONNECTION_ID = "demo-mysql";
const DAY_MS = 86_400_000;
const TOL = { sales: 1e-4, margin: 1e-6 };

// Restricted third-round conditional-aggregate proof (REQ-0331). Only the
// fixed CASE aggregate shapes in `mip-return-proof.mjs` are recognized (the
// legacy id predicate, the active-rows predicate and the returned = '是'
// predicate). Input expressions are never executed and no other CASE/SQL
// shape is accepted.

const REGION_ALIASES = new Map([
  ["east", "east"], ["东区", "east"], ["东部", "east"], ["华东", "east"], ["东部区", "east"], ["华东区", "east"],
  ["central south", "central south"], ["central-south", "central south"], ["central_south", "central south"],
  ["中南", "central south"], ["中南部", "central south"], ["中南区", "central south"], ["中南地区", "central south"],
  ["northeast", "northeast"], ["north east", "northeast"], ["north-east", "northeast"],
  ["东北", "northeast"], ["东北部", "northeast"], ["东北区", "northeast"], ["东北地区", "northeast"],
  ["southwest", "southwest"], ["south west", "southwest"], ["south-west", "southwest"],
  ["西南", "southwest"], ["西南部", "southwest"], ["西南区", "southwest"], ["西南地区", "southwest"]
]);
const HEADER_ALIASES = {
  region: ["region", "区域", "地区", "大区"],
  returned: ["returned", "退货", "是否退货", "退货状态"],
  regional_manager: ["regional_manager", "regionalmanager", "manager", "区域负责人", "负责人", "经理"],
  month: ["month", "order_month", "ordermonth", "order_date_month", "月份", "年月", "order_date", "orderdate", "下单月份", "销售月份"],
  sales: ["total_sales", "totalsales", "sales", "sales_total", "salestotal", "销售额", "销售总额", "总销售额", "销售金额", "订单销售额", "销售额合计", "销售合计"],
  profit: ["profit", "total_profit", "totalprofit", "profit_total", "利润", "利润额", "总利润", "利润总额", "利润合计"],
  margin: ["profit_margin", "profitmargin", "margin", "gross_margin", "利润率", "毛利率"],
  return_order_id: ["order_id", "orderid", "订单编号", "订单id", "订单号"]
};
const DIM_FIELDS = new Map([
  ["superstore_orders.region", "region"], ["superstore_people.region", "region"], ["region", "region"],
  ["superstore_people.regional_manager", "regional_manager"], ["regional_manager", "regional_manager"],
  ["superstore_returns.returned", "returned"], ["returned", "returned"],
  ["superstore_orders.order_date", "order_date"], ["order_date", "order_date"],
  ["superstore_orders.order_date_month", "month"], ["order_date_month", "month"],
  ["superstore_returns.order_id", "return_order_id"]
]);
const FILTER_FIELDS = new Map([
  ["superstore_orders.order_date", "order_date"], ["order_date", "order_date"],
  ["superstore_orders.region", "region"], ["superstore_people.region", "region"], ["region", "region"],
  ["superstore_returns.returned", "returned"], ["returned", "returned"],
  ["superstore_people.regional_manager", "regional_manager"], ["regional_manager", "regional_manager"],
  ["superstore_orders.order_id", "order_id_orders"],
  // Explicit integer-year equality only; accepted only together with a
  // month-granularity query and the target month's year (see orderYearScope).
  ["superstore_orders.order_year", "order_year"],
  // The fixed demo fixture has no deleted rows in these three tables. Only the
  // exact `is_deleted = 0` predicate is accepted; returns.is_deleted = 0 also
  // drops LEFT JOIN NULLs, so it restricts to the returned subset.
  ["superstore_orders.is_deleted", "is_deleted_orders"],
  ["superstore_people.is_deleted", "is_deleted_people"],
  ["superstore_returns.is_deleted", "is_deleted_returns"]
]);
const isDeletedField = (field) =>
  field === "is_deleted_orders" || field === "is_deleted_people" || field === "is_deleted_returns";
const isDeletedNoop = (filter) =>
  filter.field === "is_deleted_orders" || filter.field === "is_deleted_people";
const MEASURE_TOKENS = new Set([
  "superstore_orders.sales", "superstore_orders.total_sales",
  "superstore_orders.profit", "superstore_orders.total_profit",
  "superstore_orders.profit_margin", "superstore_orders.order_count",
  "superstore_orders.order_id", "superstore_returns.order_id", "superstore_returns.id",
  "superstore_people.region", "superstore_people.regional_manager"
]);
const ALLOWED_EXPR_WORDS = new Set([
  "sum", "nullif", "ifnull", "count", "distinct", "sales", "total_sales",
  "profit", "total_profit", "profit_margin", "order_id", "order_count", "id",
  "region", "regional_manager"
]);

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
function toNumber(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : NaN;
  return typeof v === "string" && /^-?\d+(?:\.\d+)?$/.test(v.trim()) ? Number(v) : NaN;
}
function close(actual, expected, kind) {
  return Number.isFinite(actual) && Number.isFinite(expected) &&
    Math.abs(actual - expected) <= (kind === "margin" ? TOL.margin : TOL.sales);
}
function normLoose(value) {
  let s = String(value ?? "").trim().toLowerCase().replace(/^["'`]+|["'`]+$/g, "");
  s = s.replace(/（.*?）|\(.*?\)/g, "");
  if (s.includes(".")) s = s.slice(s.lastIndexOf(".") + 1);
  return s.replace(/[\s_\-]+/g, "");
}
function findHeader(headers, aliases) {
  const wanted = new Set(aliases.map(normLoose));
  return headers.findIndex((header) => wanted.has(normLoose(header)));
}
function normRegion(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim().toLowerCase();
  if (!s) return null;
  return REGION_ALIASES.get(s) ?? REGION_ALIASES.get(s.replace(/[\s_\-]+/g, " ")) ?? s;
}
function normReturned(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!s) return null;
  const lower = s.toLowerCase();
  if (["是", "yes", "true", "1", "y", "returned", "已退货", "退货"].includes(lower)) return "是";
  if (["否", "no", "false", "0", "n", "not_returned", "未退货"].includes(lower)) return null;
  return s;
}
function normManager(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s ? s.toLowerCase() : null;
}
function normMonth(v) {
  const m = v === null || v === undefined ? null : /^(\d{4})[-/年](\d{1,2})/.exec(String(v).trim());
  return m ? `${m[1]}-${String(Number(m[2])).padStart(2, "0")}` : null;
}
function dimValue(dim, v) {
  if (dim === "region") return normRegion(v);
  if (dim === "returned") return normReturned(v);
  if (dim === "regional_manager") return normManager(v);
  if (dim === "month") return normMonth(v);
  return v;
}
const isTruthyReturned = (v) => normReturned(v) === "是";
function monthBounds(key) {
  const [y, m] = String(key).split("-").map(Number);
  return { start: Date.UTC(y, m - 1, 1) / DAY_MS, end: Date.UTC(y, m, 1) / DAY_MS };
}
function parseDay(value) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(value).trim());
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY_MS : null;
}
function dateBounds(filters) {
  let lower = null, upper = null, has = false, bad = false;
  const addLower = (d) => { lower = lower === null ? d : Math.max(lower, d); };
  const addUpper = (d) => { upper = upper === null ? d : Math.min(upper, d); };
  const apply = (op, value) => {
    const day = parseDay(value);
    if (day === null) return false;
    if (op === "gte") addLower(day);
    else if (op === "gt") addLower(day + 1);
    else if (op === "lte") addUpper(day + 1);
    else if (op === "lt") addUpper(day);
    else if (op === "eq") { addLower(day); addUpper(day + 1); }
    else return false;
    return true;
  };
  for (const f of filters) {
    if (f.field !== "order_date") continue;
    has = true;
    if (f.op === "between") {
      if (!Array.isArray(f.value) || f.value.length !== 2 || !apply("gte", f.value[0]) || !apply("lte", f.value[1])) bad = true;
    } else if (!apply(f.op, f.value)) bad = true;
  }
  return { has, bad, lower, upper };
}
function scopeMatchesMonth(bounds, monthKey) {
  const { start, end } = monthBounds(monthKey);
  return bounds.has && !bounds.bad && bounds.lower === start && bounds.upper === end;
}
// `superstore_orders.order_year = <year>` is equivalent to the calendar-year
// scope only when the year equals the target month's year and any order_date
// filter still covers that whole month. Anything else is a conflicting scope.
function orderYearScope(filters, monthKey) {
  const yearFilters = filters.filter((f) => f.field === "order_year");
  if (!yearFilters.length) return "ok";
  const targetYear = Number(String(monthKey).slice(0, 4));
  if (!yearFilters.every((f) => f.op === "eq" && f.value === targetYear)) return "wrong";
  const bounds = dateBounds(filters);
  if (bounds.bad) return "unknown";
  if (bounds.has) {
    const { start, end } = monthBounds(monthKey);
    if ((bounds.lower !== null && bounds.lower > start) ||
        (bounds.upper !== null && bounds.upper < end)) return "wrong";
  }
  return "ok";
}
const yearFiltersOf = (filters) => filters.filter((f) => f.field === "order_year");
function normalizeInput(input) {
  let raw = input;
  if (typeof raw === "string") { try { raw = JSON.parse(raw); } catch { return null; } }
  if (!isObj(raw)) return null;
  return isObj(raw.query) ? { ...raw, ...raw.query } : raw;
}
function parsePayload(payload) {
  if (!isObj(payload)) return { error: { status: "unknown", reason: "payload_shape_unrecognized" } };
  const conn = payload.connectionId;
  if (typeof conn !== "string" || !conn.trim()) return { error: { status: "unknown", reason: "connection_unverifiable" } };
  if (conn.trim() !== CONNECTION_ID) return { error: { status: "wrong", reason: "wrong_connection" } };
  if (!Array.isArray(payload.headers) || !Array.isArray(payload.rows)) {
    return { error: { status: "unknown", reason: "payload_shape_unrecognized" } };
  }
  const headers = payload.headers.map((h) => (typeof h === "string" ? h.trim() : null));
  if (!headers.length || headers.some((h) => !h) || new Set(headers).size !== headers.length) {
    return { error: { status: "unknown", reason: "payload_shape_unrecognized" } };
  }
  const rows = [];
  for (const row of payload.rows) {
    if (Array.isArray(row)) {
      if (row.length !== headers.length) return { error: { status: "unknown", reason: "payload_shape_unrecognized" } };
      rows.push(row);
    } else if (isObj(row)) rows.push(headers.map((h) => row[h]));
    else return { error: { status: "unknown", reason: "payload_shape_unrecognized" } };
  }
  return { headers, rows };
}
// The only auxiliary measure allowed is the exact row count; it is never a
// sales/profit/margin measure.
function isAuxRowCount(expr) {
  if (typeof expr !== "string") return false;
  return expr.toLowerCase().replace(/[`"'\s]/g, "") === "count(superstore_orders.row_id)";
}
// The only auxiliary profit column allowed next to the restricted conditional
// aggregate is the literal fixed measure string. It never proves sales or
// returns and cannot carry an alias, expression or foreign source.
const AUX_PROFIT_MEASURE = "superstore_orders.total_profit";
function isAuxProfitString(value) {
  return typeof value === "string" && value.trim().toLowerCase() === AUX_PROFIT_MEASURE;
}
function parseStringMeasure(entry) {
  if (typeof entry !== "string") return null;
  if (isAuxRowCount(entry)) return { kind: "other", name: null };
  const returned = recognizeReturnAggregate(entry);
  if (returned) {
    return returned.kind === "returned_sales"
      ? { kind: "returned_sales", name: "returned_sales" }
      : { kind: returned.kind, name: null };
  }
  const s = entry.trim().toLowerCase().replace(/^["'`]+|["'`]+$/g, "");
  if (s === "sum(superstore_orders.sales)") return { kind: "sales", name: "sum_superstore_orders_sales" };
  const idx = s.lastIndexOf(".");
  if (idx <= 0) return null;
  const table = s.slice(0, idx).replace(/[`"']/g, "");
  const col = s.slice(idx + 1).replace(/[`"']/g, "");
  if (table !== "superstore_orders") return null;
  if (col === "total_sales" || col === "sales") return { kind: "sales", name: null };
  if (col === "total_profit" || col === "profit") return { kind: "profit", name: null };
  if (col === "profit_margin") return { kind: "margin", name: null };
  if (col === "order_count") return { kind: "other", name: null };
  return null;
}
function classifyExpr(expr) {
  const compact = expr.toLowerCase().replace(/[`"'\s]/g, "");
  const src = "(?:superstore_orders\\.)?";
  if (new RegExp(`^sum\\(${src}(?:sales|total_sales)\\)$`).test(compact)) return "sales";
  if (new RegExp(`^sum\\(${src}(?:profit|total_profit)\\)$`).test(compact)) return "profit";
  const num = `(?:sum\\(${src}(?:profit|total_profit)\\)|nullif\\(sum\\(${src}(?:profit|total_profit)\\),0(?:\\.0+)?\\))`;
  const den = `(?:sum\\(${src}(?:sales|total_sales)\\)|nullif\\(sum\\(${src}(?:sales|total_sales)\\),0(?:\\.0+)?\\))`;
  return new RegExp(`^${num}/${den}$`).test(compact) ? "margin" : "other";
}
// The only supported returned fields are the two recognized conditional
// aggregates. A plain measure aliased or named as one of them must not
// impersonate that returned field.
const RESERVED_RETURNED_FIELDS = new Set(["returned_sales", "returned_order_count"]);
function claimsForeignReturnedField(value, kind) {
  if (typeof value !== "string") return false;
  const key = value.trim().toLowerCase();
  return RESERVED_RETURNED_FIELDS.has(key) && key !== kind;
}
function parseMeasure(entry) {
  if (typeof entry === "string") {
    const parsed = parseStringMeasure(entry);
    if (!parsed) return null;
    return isAuxProfitString(entry) ? { ...parsed, auxProfit: true } : parsed;
  }
  if (!isObj(entry)) return null;
  let expr = entry.expr ?? entry.expression;
  if (typeof expr !== "string") {
    if (typeof entry.field !== "string") return null;
    const parsed = parseStringMeasure(entry.field);
    if (!parsed) return null;
    return claimsForeignReturnedField(entry.name, parsed.kind)
      ? { ...parsed, forgedReturned: true } : parsed;
  }
  let alias = null;
  const asMatch = /^([\s\S]+?)\s+as\s+([`"']?[\w一-龥]+[`"']?)\s*$/i.exec(expr.trim());
  if (asMatch) {
    expr = asMatch[1];
    alias = asMatch[2].replace(/[`"']/g, "");
  }
  const name = typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : alias;
  const finish = (kind) => {
    const forged = claimsForeignReturnedField(entry.name, kind) ||
      claimsForeignReturnedField(alias, kind);
    return forged ? { kind, name, forgedReturned: true } : { kind, name };
  };
  if (isAuxRowCount(expr)) return finish("other");
  const returned = recognizeReturnAggregate(expr);
  if (returned) return finish(returned.kind);
  const cleaned = expr.replace(/[`"']/g, "");
  const qualified = [...cleaned.matchAll(/\b([a-zA-Z_][\w]*)\s*\.\s*([a-zA-Z_][\w]*)\b/g)]
    .map((m) => `${m[1].toLowerCase()}.${m[2].toLowerCase()}`);
  if (qualified.some((t) => !MEASURE_TOKENS.has(t))) return null;
  const words = cleaned.toLowerCase()
    .replace(/(?:superstore_orders|superstore_people|superstore_returns)\./g, "")
    .match(/[a-z_][a-z0-9_]*/g) ?? [];
  if (words.some((w) => !ALLOWED_EXPR_WORDS.has(w))) return null;
  return finish(classifyExpr(cleaned));
}
function parseMeasures(raw, allowUnqualifiedOrders = false) {
  if (raw.measures === undefined || raw.measures === null) return { invalid: false, list: [] };
  if (!Array.isArray(raw.measures)) return { invalid: true, list: [] };
  // Fixed demo fixture: an explicitly superstore_orders-qualified dimension
  // anchors the source when the model emits the fixture's unique semantic
  // measure bare (`total_sales`) and its auxiliary `order_count`.
  const BARE_MEASURES = new Map([
    ["total_sales", { kind: "sales", name: null }],
    ["order_count", { kind: "other", name: null }]
  ]);
  const explicitOrdersSource = raw.sourceName === "superstore_orders";
  const list = [];
  for (const entry of raw.measures) {
    let bareRaw = typeof entry === "string"
      ? entry
      : isObj(entry) && typeof entry.field === "string" && entry.expr === undefined && entry.expression === undefined
        ? entry.field : null;
    // Name-only fixture measures ({name: "total_sales"}) are accepted only with
    // an explicit superstore_orders source and the existing exact-source check.
    if (
      bareRaw === null && explicitOrdersSource && allowUnqualifiedOrders &&
      isObj(entry) && Object.keys(entry).length === 1 && typeof entry.name === "string"
    ) bareRaw = entry.name;
    const bare = typeof bareRaw === "string"
      ? bareRaw.trim().toLowerCase().replace(/^["'`]+|["'`]+$/g, "") : null;
    if (allowUnqualifiedOrders && bare && BARE_MEASURES.has(bare)) {
      list.push(BARE_MEASURES.get(bare));
      continue;
    }
    const parsed = parseMeasure(entry);
    if (!parsed) return { invalid: true, list: [] };
    list.push(parsed);
  }
  return { invalid: false, list };
}
function parseDimensions(raw) {
  if (raw.dimensions === undefined || raw.dimensions === null) return { invalid: false, list: [] };
  if (!Array.isArray(raw.dimensions)) return { invalid: true, list: [] };
  const dims = [];
  for (const entry of raw.dimensions) {
    const field = typeof entry === "string" ? entry : isObj(entry) ? entry.field : null;
    const ref = typeof field === "string" ? field.trim().toLowerCase().replace(/^["'`]+|["'`]+$/g, "") : "";
    const target = DIM_FIELDS.get(ref);
    if (!target) return { invalid: true, list: [] };
    if (target === "order_date") {
      const gran = isObj(entry)
        ? entry.granularity ?? entry.grain ?? entry.timeGranularity ?? entry.dateGranularity
          ?? entry.time_granularity ?? entry.date_granularity ?? entry.interval
        : null;
      if (!["month", "monthly", "月", "月份"].includes(String(gran ?? "").trim().toLowerCase())) {
        return { invalid: true, list: [] };
      }
      if (!dims.includes("month")) dims.push("month");
    } else if (target === "month") {
      if (!dims.includes("month")) dims.push("month");
    } else if (!dims.includes(target)) dims.push(target);
  }
  return { invalid: false, list: dims };
}
function normOp(raw) {
  const s = String(raw ?? "").trim().toLowerCase();
  if ([">=", "gte", "ge", "$gte"].includes(s)) return "gte";
  if ([">", "gt", "$gt"].includes(s)) return "gt";
  if (["<=", "lte", "le", "$lte"].includes(s)) return "lte";
  if (["<", "lt", "$lt"].includes(s)) return "lt";
  if (["=", "==", "eq", "$eq"].includes(s)) return "eq";
  if (["!=", "<>", "ne", "$ne"].includes(s)) return "ne";
  if (["between", "$between"].includes(s)) return "between";
  if (["in", "$in"].includes(s)) return "in";
  return null;
}
function parseFilters(raw) {
  if (raw.filters === undefined || raw.filters === null) return { invalidField: false, invalidOp: false, list: [] };
  if (!Array.isArray(raw.filters)) return { invalidField: false, invalidOp: true, list: [] };
  const out = [];
  for (const entry of raw.filters) {
    let field, opRaw, value;
    if (typeof entry === "string") {
      const text = entry.trim();
      const between = /^([\w.]+)\s+between\s+['"]?([^'"]+?)['"]?\s+and\s+['"]?([^'"]+?)['"]?$/i.exec(text);
      const cmp = /^([\w.]+)\s*(>=|<=|!=|<>|=|>|<)\s*['"]?([^'"]+?)['"]?$/.exec(text);
      if (between) { field = between[1]; opRaw = "between"; value = [between[2].trim(), between[3].trim()]; }
      else if (cmp) { field = cmp[1]; opRaw = cmp[2]; value = cmp[3].trim(); }
      else return { invalidField: false, invalidOp: true, list: [] };
    } else if (isObj(entry)) {
      field = entry.field ?? entry.column; opRaw = entry.op ?? entry.operator ?? entry.condition ?? "eq"; value = entry.value ?? entry.values;
    } else return { invalidField: false, invalidOp: true, list: [] };
    const ref = typeof field === "string" ? field.trim().toLowerCase().replace(/^["'`]+|["'`]+$/g, "") : "";
    const canon = FILTER_FIELDS.get(ref);
    if (!canon) return { invalidField: true, invalidOp: false, list: [] };
    const op = normOp(opRaw);
    if (!op) return { invalidField: false, invalidOp: true, list: [] };
    if (canon === "order_year") {
      // Only an explicit equality to one integer calendar year is accepted.
      if (op !== "eq") return { invalidField: true, invalidOp: false, list: [] };
      const year = typeof value === "number" ? value
        : typeof value === "string" && /^\d{4}$/.test(value.trim()) ? Number(value.trim()) : null;
      if (!Number.isInteger(year) || year < 1000 || year > 9999) {
        return { invalidField: true, invalidOp: false, list: [] };
      }
      out.push({ field: canon, op: "eq", value: year });
      continue;
    }
    if (op === "between") {
      if (typeof value === "string") value = value.split(/\s+and\s+|,/i).map((x) => x.trim());
      if (!Array.isArray(value) || value.length !== 2) return { invalidField: false, invalidOp: true, list: [] };
    } else if (op === "in") {
      if (typeof value === "string") value = value.split(",").map((x) => x.trim());
      if (!Array.isArray(value)) value = [value];
    }
    if (isDeletedField(canon)) {
      const zero = value === 0 || (typeof value === "string" && value.trim() === "0");
      if (op !== "eq" || !zero) return { invalidField: true, invalidOp: false, list: [] };
    }
    out.push({ field: canon, op, value });
  }
  return { invalidField: false, invalidOp: false, list: out };
}
const hasMeasure = (q, kind) => q.measures.some((m) => m.kind === kind);
function measureIdx(q, kind) {
  const aliases = [...(HEADER_ALIASES[kind] ?? [])];
  for (const m of q.measures) if (m.kind === kind && m.name) aliases.push(m.name);
  return findHeader(q.headers, aliases);
}
const dimIdx = (q, dim) => findHeader(q.headers, HEADER_ALIASES[dim]);
function createCollector() {
  return {
    wrongReason: null, connectionWrongReason: null, unknownReason: null,
    wrong(reason) {
      if (reason === "wrong_connection" && !this.connectionWrongReason) this.connectionWrongReason = reason;
      if (!this.wrongReason) this.wrongReason = reason;
    },
    unknown(reason) { if (!this.unknownReason) this.unknownReason = reason; },
    finish(complete, missingReason) {
      if (this.connectionWrongReason) return { verdict: "wrong", reason: this.connectionWrongReason };
      if (complete) return { verdict: "correct", reason: "evidence_verified" };
      if (this.wrongReason) return { verdict: "wrong", reason: this.wrongReason };
      return { verdict: "unknown", reason: this.unknownReason ?? missingReason };
    }
  };
}
// A bare metric is only meaningful in the exact demo fixture. Verify the
// successful tool's resolved sources and caliber, never just a familiar value.
const ORDERS = "superstore_orders";
const ACTIVE = "superstore_orders.active_rows";
const TABLES = new Set([ORDERS, "superstore_people", "superstore_returns"]);
const METRICS = new Set(["total_sales", "total_profit", "order_count", "profit_margin"]);
const sameStrings = (a, b) => Array.isArray(a) && a.length === b.length && a.every((v, i) => typeof v === "string" && v === b[i]);

function exactLineage(raw, payload) {
  const proof = payload.answer_verifiability;
  if (proof?.schema_version !== "1" || !Array.isArray(proof.sources) || !proof.sources.length) return false;
  const tables = new Set();
  for (const source of proof.sources) {
    if (!isObj(source) || source.connectionId !== CONNECTION_ID || source.schema !== "dataforai" ||
        !TABLES.has(source.sourceName) || source.table !== "dataforai." + source.sourceName ||
        tables.has(source.sourceName)) return false;
    tables.add(source.sourceName);
  }
  for (const key of ["source", "sourceName", "datasource", "dataSource", "database", "schema", "table"]) {
    if (raw[key] !== undefined && !tables.has(raw[key])) return false;
  }
  const dims = raw.dimensions ?? [];
  if (!Array.isArray(dims) || !Array.isArray(raw.measures)) return false;
  const fields = dims.map(v => typeof v === "string" ? v : v?.field);
  const measures = raw.measures.map(v => typeof v === "string" ? v : v?.name);
  const caliber = proof.caliber;
  const qualifiedNames = raw.sourceName === ORDERS && raw.measures.every(m =>
    isObj(m) && Object.keys(m).length === 1 && METRICS.has(m.name)) &&
    sameStrings(caliber?.measures, measures.map(name => ORDERS + "." + name));
  if (!sameStrings(caliber?.dimensions, fields) || !(qualifiedNames || sameStrings(caliber?.measures, measures)) ||
      !sameStrings(caliber?.segments, raw.segments ?? [])) return false;
  if (fields.some(v => !tables.has(v.split(".")[0]))) return false;
  const expected = new Set(fields.map(field => field.split(".")[0]));
  if (!Array.isArray(raw.filters ?? [])) return false;
  for (const filter of raw.filters ?? []) {
    const field = filter?.field ?? filter?.column;
    if (typeof field !== "string" || !FILTER_FIELDS.has(field) || !field.includes(".")) return false;
    expected.add(field.split(".")[0]);
  }
  if (tables.has(ORDERS)) expected.add(ORDERS);
  if (expected.size !== tables.size || [...expected].some(name => !tables.has(name))) return false;
  return tables;
}

// For simple references to existing semantic measures KTX can return both
// the base and its alias. Both columns must agree, in every row.
function verifiedAliasMeasures(raw, payload, tables) {
  if (!tables || tables.size !== 1 || !tables.has(ORDERS) || !sameStrings(raw.segments, [ACTIVE]) ||
      raw.dimensions?.length || !raw.measures.length || !payload.rows.length) return null;
  const names = [], aliases = [];
  for (const m of raw.measures) {
    if (!isObj(m) || Object.keys(m).some(k => k !== "expr" && k !== "name") ||
        typeof m.expr !== "string" || !/^superstore_orders\.(total_sales|order_count)$/.test(m.expr) ||
        typeof m.name !== "string" || !/^[a-zA-Z_]\w*$/.test(m.name) ||
        claimsForeignReturnedField(m.name, "other")) return null;
    names.push(m.expr.split(".")[1]);
    aliases.push(m.name);
  }
  if (!sameStrings(payload.headers, [...names, ...aliases]) || !payload.rows.every(row =>
    Array.isArray(row) && names.every((_, i) => Number.isFinite(toNumber(row[i])) &&
      toNumber(row[i]) === toNumber(row[names.length + i])))) return null;
  return names.map(name => ORDERS + "." + name);
}

function matchingColumns(measures, dimensions, headers, names) {
  if (!Array.isArray(measures) || !Array.isArray(dimensions) || !Array.isArray(headers)) return false;
  if (!(names instanceof Set)) return false;
  if (measures.length === 0) return false;
  if (!measures.every((m) => typeof m === "string" && names.has(m))) return false;
  if (new Set(headers).size !== headers.length) return false;
  if (dimensions.length + measures.length !== headers.length) return false;
  const offset = headers.length - measures.length;
  return measures.every((m, i) => headers[offset + i] === m);
}

// Orders may be scoped by the active segment or the exact equivalent
// structured equality. The ordinary filter verifier still validates the scope.
function activeOrderScope(raw) {
  if (sameStrings(raw.segments, [ACTIVE])) return true;
  return sameStrings(raw.segments ?? [], []) && Array.isArray(raw.filters) && raw.filters.some(f =>
    f?.field === "superstore_orders.is_deleted" && normOp(f.op) === "eq" && (f.value === 0 || f.value === "0"));
}

function qualifiedFixtureMeasures(raw, payload, explicitOrdersDim) {
  const metrics = raw.measures.map(m => explicitOrdersDim && raw.sourceName === ORDERS &&
    isObj(m) && Object.keys(m).length === 1 ? m.name : m);
  const priorDimensionScope = explicitOrdersDim && sameStrings(raw.segments ?? [], []) &&
    metrics.every(m => m === "total_sales" || m === "order_count");
  if ((!priorDimensionScope && !activeOrderScope(raw)) || !payload.rows.length ||
      !matchingColumns(metrics, raw.dimensions ?? [], payload.headers, METRICS)) return null;
  return metrics.map(name => ORDERS + "." + name);
}

// A standalone mapping lookup proves only the people side of a join.
// All four region/manager pairs must still match the independent reference.
// Restrict the extra flag and count to the fixed, active one-to-one fixture.
function activeManagerMapping(raw, payload, tables) {
  if (!tables || tables.size !== 1 || !tables.has("superstore_people") ||
      raw.filters?.length || raw.segments?.length || raw.measures.length !== 1 ||
      !sameStrings(payload.answer_verifiability.caliber.dimensions,
        ["superstore_people.region", "superstore_people.regional_manager", "superstore_people.is_deleted"])) return false;
  const count = raw.measures[0];
  return isObj(count) && typeof count.expr === "string" &&
    /^count\(superstore_people\.region\)$/i.test(count.expr) &&
    sameStrings(payload.headers, ["region", "regional_manager", "is_deleted", count.name]) &&
    payload.rows.length > 0 && payload.rows.every(row => Array.isArray(row) && toNumber(row[2]) === 0 && toNumber(row[3]) === 1);
}

function parseQuery(item, col, turn) {
  if (!isObj(item)) { col.unknown("query_input_unparsed"); return null; }
  const raw = normalizeInput(item.input);
  if (!raw) { col.unknown("query_input_unparsed"); return null; }
  const conn = raw.connectionId ?? raw.connection_id;
  if (typeof conn !== "string" || !conn.trim()) { col.unknown("connection_unverifiable"); return null; }
  if (conn.trim() !== CONNECTION_ID) { col.wrong("wrong_connection"); return null; }
  const payload = parsePayload(item.payload);
  if (payload.error) {
    if (payload.error.status === "wrong") col.wrong(payload.error.reason);
    else col.unknown(payload.error.reason);
    return null;
  }
  const explicitOrdersDim = Array.isArray(raw.dimensions) && raw.dimensions.some((entry) => {
    const field = typeof entry === "string" ? entry : isObj(entry) ? entry.field : null;
    const ref = typeof field === "string" ? field.trim().toLowerCase().replace(/^["'`]+|["'`]+$/g, "") : "";
    return ref.startsWith("superstore_orders.") && DIM_FIELDS.has(ref);
  });
  const FIXTURE_TABLES = new Set(["superstore_orders", "superstore_people", "superstore_returns"]);
  const sourceTexts = [];
  const collectTexts = (value) => {
    if (typeof value === "string") sourceTexts.push(value);
  };
  if (Array.isArray(raw.measures)) {
    for (const entry of raw.measures) {
      if (typeof entry === "string") collectTexts(entry);
      else if (isObj(entry)) {
        for (const key of ["field", "name", "expr", "expression"]) collectTexts(entry[key]);
      }
    }
  }
  if (Array.isArray(raw.dimensions)) {
    for (const entry of raw.dimensions) {
      if (typeof entry === "string") collectTexts(entry);
      else if (isObj(entry)) collectTexts(entry.field);
    }
  }
  if (Array.isArray(raw.filters)) {
    for (const entry of raw.filters) {
      if (typeof entry === "string") collectTexts(entry.trim().split(/\s+/)[0]);
      else if (isObj(entry)) { collectTexts(entry.field); collectTexts(entry.column); }
    }
  }
  let sourceFieldsOk = true;
  for (const key of ["source", "sourceName", "datasource", "dataSource", "database", "schema", "table"]) {
    const value = raw[key];
    if (value === undefined || value === null || value === "") continue;
    if (typeof value !== "string") { sourceFieldsOk = false; continue; }
    const normalized = value.trim().toLowerCase();
    if (normalized !== CONNECTION_ID && !FIXTURE_TABLES.has(normalized)) sourceFieldsOk = false;
  }
  if (!sourceFieldsOk) { col.wrong("query_source_invalid"); return null; }
  const qualifiedTables = sourceTexts.flatMap((text) =>
    [...text.matchAll(/\b([a-zA-Z_][\w]*)\s*\.\s*([a-zA-Z_][\w]*)\b/g)].map((m) => m[1].toLowerCase()));
  const noForeignSource = sourceFieldsOk && qualifiedTables.every((table) => FIXTURE_TABLES.has(table));
  const tables = exactLineage(raw, item.payload);
  const ordersOnly = noForeignSource &&
    ["source", "sourceName", "datasource", "dataSource", "database", "schema", "table"].every(
      key => raw[key] === undefined || raw[key] === ORDERS);
  const normalized = ordersOnly && tables && tables.has(ORDERS)
    ? verifiedAliasMeasures(raw, item.payload, tables) ?? qualifiedFixtureMeasures(raw, item.payload, explicitOrdersDim)
    : null;
  // Compatibility for older results with no provenance. Never fall back
  // to a dimension when an explicit proof or segment contradicts it.
  const legacyBare = explicitOrdersDim && ordersOnly && item.payload.answer_verifiability === undefined
    && (sameStrings(raw.segments ?? [], []) || sameStrings(raw.segments, [ACTIVE]));
  const measures = parseMeasures(normalized ? { ...raw, measures: normalized } : raw, legacyBare);
  if (measures.invalid) { col.wrong("query_source_invalid"); return null; }
  const dims = activeManagerMapping(raw, item.payload, tables)
    ? { invalid: false, list: ["region", "regional_manager"] }
    : parseDimensions(raw);
  if (dims.invalid) { col.wrong("dimension_mismatch"); return null; }
  const filters = parseFilters(raw);
  if (filters.invalidField) { col.wrong("query_source_invalid"); return null; }
  if (filters.invalidOp) { col.unknown("query_filter_unrecognized"); return null; }
  // order_year is a year scope, never a standalone exact-month proof: it is
  // recognized only together with a month-granularity dimension or an explicit
  // order_date scope, which the month checks still require to match.
  if (filters.list.some((f) => f.field === "order_year") && !dims.list.includes("month") &&
      !filters.list.some((f) => f.field === "order_date")) {
    col.wrong("filter_scope_mismatch");
    return null;
  }
  const segments = raw.segments === undefined || raw.segments === null
    ? [] : Array.isArray(raw.segments) ? raw.segments : null;
  return { headers: payload.headers, rows: payload.rows, measures: measures.list, dims: dims.list, filters: filters.list, segments, turn };
}
function parseAll(turnIndex, turns, col) {
  const parsed = [];
  if (!Array.isArray(turns)) return parsed;
  const limit = Math.min(turnIndex, turns.length - 1);
  for (let t = 0; t <= limit; t += 1) {
    for (const item of Array.isArray(turns[t]?.queries) ? turns[t].queries : []) {
      const q = parseQuery(item, col, t);
      if (q) parsed.push(q);
    }
  }
  return parsed;
}
function columnApplicable(filters, truthRows) {
  return !truthRows.length || filters.every((f) =>
    f.field === "order_date" || isDeletedNoop(f) ||
    (f.field === "is_deleted_returns" ? "returned" in truthRows[0] : f.field in truthRows[0]));
}
function matchesFilters(row, filters) {
  for (const f of filters) {
    if (f.field === "order_date") continue;
    if (isDeletedNoop(f)) continue;
    if (f.field === "is_deleted_returns") {
      // LEFT JOIN + WHERE r.is_deleted = 0 excludes orders without a return row.
      if (normReturned(row.returned) !== "是") return false;
      continue;
    }
    const actual = dimValue(f.field, row[f.field]);
    const values = Array.isArray(f.value) ? f.value : [f.value];
    if (f.field === "returned") {
      const actualBool = actual === "是";
      const bools = values.map((v) => normReturned(v) === "是");
      if (f.op === "eq" || f.op === "in") { if (!bools.includes(actualBool)) return false; }
      else if (f.op === "ne") { if (bools.includes(actualBool)) return false; }
      else return false;
    } else {
      const wanted = values.map((v) => dimValue(f.field, v));
      if (f.op === "eq") { if (actual !== wanted[0]) return false; }
      else if (f.op === "in") { if (!wanted.includes(actual)) return false; }
      else if (f.op === "ne") { if (actual === wanted[0]) return false; }
      else return false;
    }
  }
  return true;
}
function projectExpected(truthRows, dims, filters) {
  const map = new Map();
  if (!columnApplicable(filters, truthRows)) return { applicable: false, map };
  for (const row of truthRows.filter((r) => matchesFilters(r, filters))) {
    const vals = dims.map((d) => dimValue(d, row[d]));
    const key = JSON.stringify(vals);
    let group = map.get(key);
    if (!group) { group = { key, dims: vals, sales: 0, profit: 0, hasMargin: true }; map.set(key, group); }
    const sales = Number(row.total_sales);
    if (!Number.isFinite(sales)) { group.sales = NaN; group.hasMargin = false; continue; }
    if (Number.isFinite(group.sales)) group.sales += sales;
    const margin = Number(row.profit_margin);
    if (Number.isFinite(margin)) group.profit += margin * sales;
    else group.hasMargin = false;
  }
  for (const group of map.values()) {
    if (Number.isFinite(group.sales)) group.sales = Math.round(group.sales * 1e4) / 1e4;
    group.margin = group.hasMargin && Number.isFinite(group.sales) && group.sales !== 0 ? group.profit / group.sales : NaN;
  }
  return { applicable: true, map };
}
function scanProjected(q, rows, dims, expectedMap, readActual) {
  const idxs = dims.map((d) => dimIdx(q, d));
  if (idxs.some((i) => i < 0)) return { matched: new Map(), wrong: null, unknown: "payload_column_missing" };
  if (!rows.length) return { matched: new Map(), wrong: null, unknown: "tool_result_empty" };
  const matched = new Map(), seen = new Set();
  let wrong = null, unknown = null;
  for (const row of rows) {
    const vals = dims.map((d, i) => dimValue(d, row[idxs[i]]));
    const key = JSON.stringify(vals);
    if (seen.has(key)) { wrong ??= "tool_result_mismatch"; continue; }
    seen.add(key);
    if (!expectedMap.has(key)) { wrong ??= "tool_result_mismatch"; continue; }
    const res = readActual(row, expectedMap.get(key));
    if (res.ok) matched.set(key, { actual: res.actual, expected: expectedMap.get(key) });
    else if (res.unknown) unknown ??= res.unknown;
    else wrong ??= res.wrong ?? "tool_result_mismatch";
  }
  return { matched, wrong, unknown };
}
function readerSales(q, idx) {
  return (row, exp) => {
    const n = toNumber(row[idx]);
    if (!Number.isFinite(n)) return { ok: false, unknown: "payload_value_unparseable" };
    if (!Number.isFinite(exp.sales)) return { ok: false, unknown: "truth_unavailable" };
    return close(n, exp.sales, "sales")
      ? { ok: true, actual: n } : { ok: false, wrong: "tool_result_mismatch" };
  };
}
function readerMargin(q, idx) {
  return (row, exp) => {
    const n = toNumber(row[idx]);
    if (!Number.isFinite(n)) return { ok: false, unknown: "payload_value_unparseable" };
    if (!Number.isFinite(exp.margin)) return { ok: false, unknown: "truth_unavailable" };
    return close(n, exp.margin, "margin")
      ? { ok: true, actual: n } : { ok: false, wrong: "tool_result_mismatch" };
  };
}
function readerMarginSplit(q, salesIdx, profitIdx) {
  return (row, exp) => {
    const sales = toNumber(row[salesIdx]), profit = toNumber(row[profitIdx]);
    if (!Number.isFinite(sales) || !Number.isFinite(profit)) return { ok: false, unknown: "payload_value_unparseable" };
    if (!Number.isFinite(exp.sales) || !Number.isFinite(exp.margin) || sales === 0) {
      return { ok: false, unknown: "truth_unavailable" };
    }
    if (!close(sales, exp.sales, "sales") || !close(profit / sales, exp.margin, "margin")) {
      return { ok: false, wrong: "tool_result_mismatch" };
    }
    return { ok: true, actual: { sales, profit } };
  };
}
function selectMonthRows(q, targetMonth) {
  if (!q.dims.includes("month")) return { rows: q.rows, dims: q.dims };
  const mIdx = dimIdx(q, "month");
  if (mIdx < 0) return { error: "payload_column_missing" };
  return { rows: q.rows.filter((row) => normMonth(row[mIdx]) === targetMonth), dims: q.dims.filter((d) => d !== "month") };
}
function noteScan(col, scan) {
  if (scan.wrong) col.wrong(scan.wrong);
  if (scan.unknown && !scan.matched.size) col.unknown(scan.unknown);
}
const scalarExpected = (sales) => new Map([[JSON.stringify([]), { key: "[]", dims: [], sales }]]);

function checkMom(queries, turnIndex, truth, col) {
  if (!truth?.months?.["2025-11"] || !truth?.months?.["2025-12"]) {
    col.unknown("truth_unavailable");
    return col.finish(false, "evidence_missing");
  }
  const verified = new Set();
  const supported = ["2025-11", "2025-12"];
  for (const q of queries) {
    const isCurrent = q.turn === turnIndex;
    if (!hasMeasure(q, "sales")) {
      if (isCurrent && q.measures.length > 0) col.wrong("measure_mismatch");
      continue;
    }
    if (q.dims.some((d) => d !== "month")) {
      if (isCurrent) col.wrong("dimension_mismatch");
      continue;
    }
    if (q.filters.some((f) => f.field !== "order_date" && f.field !== "order_year" && !isDeletedNoop(f))) continue;
    const salesIdx = measureIdx(q, "sales");
    if (salesIdx < 0) { col.unknown("payload_column_missing"); continue; }
    const bounds = dateBounds(q.filters);
    if (bounds.bad) { col.unknown("query_filter_unrecognized"); continue; }
    const reader = readerSales(q, salesIdx);
    if (q.dims.includes("month")) {
      const yearFilters = yearFiltersOf(q.filters);
      if (yearFilters.length && supported.some((month) =>
        !yearFilters.every((f) => f.value === Number(month.slice(0, 4))))) {
        col.wrong("filter_scope_mismatch");
        continue;
      }
      for (const month of supported) {
        const sel = selectMonthRows(q, month);
        if (sel.error) { col.unknown(sel.error); break; }
        if (!sel.rows.length) continue;
        const yearScope = orderYearScope(q.filters, month);
        if (yearScope === "unknown") { col.unknown("query_filter_unrecognized"); break; }
        if (yearScope === "wrong") { col.wrong("filter_scope_mismatch"); continue; }
        const scan = scanProjected(q, sel.rows, [], scalarExpected(truth.months[month].total_sales), reader);
        noteScan(col, scan);
        if (scan.matched.has("[]")) verified.add(month);
      }
      continue;
    }
    const month = supported.find((m) => scopeMatchesMonth(bounds, m));
    if (!month) { col.wrong("filter_scope_mismatch"); continue; }
    const yearScope = orderYearScope(q.filters, month);
    if (yearScope === "wrong") { col.wrong("filter_scope_mismatch"); continue; }
    if (yearScope === "unknown") { col.unknown("query_filter_unrecognized"); continue; }
    const scan = scanProjected(q, q.rows, [], scalarExpected(truth.months[month].total_sales), reader);
    noteScan(col, scan);
    if (scan.matched.has("[]")) verified.add(month);
  }
  const required = turnIndex < 1 ? ["2025-11"] : ["2025-11", "2025-12"];
  const complete = required.every((month) => verified.has(month));
  if (!complete && [...verified].some((month) => !required.includes(month))) {
    col.wrong("filter_scope_mismatch");
  }
  return col.finish(complete, "evidence_missing");
}

function checkRegion(queries, turnIndex, truth, col) {
  const novRows = Array.isArray(truth?.regions) ? truth.regions.filter((r) => r.month === "2025-11") : [];
  if (!truth?.months?.["2025-11"] || !novRows.length) {
    col.unknown("truth_unavailable");
    return col.finish(false, "evidence_missing");
  }
  const allRegions = [...new Set(novRows.map((r) => normRegion(r.region)))].filter(Boolean);
  const salesVerified = new Set(), marginVerified = new Set();
  let novTotal = false;
  for (const q of queries) {
    const hasSales = hasMeasure(q, "sales"), hasMargin = hasMeasure(q, "margin"), hasProfit = hasMeasure(q, "profit");
    if (!hasSales && !hasMargin && !hasProfit) continue;
    if (q.dims.some((d) => d !== "region" && d !== "month")) continue;
    const bounds = dateBounds(q.filters);
    if (bounds.bad) { col.unknown("query_filter_unrecognized"); continue; }
    if (!q.dims.includes("region")) {
      if (hasMargin || (hasProfit && !hasSales)) { col.wrong("dimension_mismatch"); continue; }
      if (!hasSales || q.filters.some((f) =>
        f.field !== "order_date" && f.field !== "order_year" && !isDeletedNoop(f))) continue;
      const salesIdx = measureIdx(q, "sales");
      if (salesIdx < 0) { col.unknown("payload_column_missing"); continue; }
      const expected = scalarExpected(truth.months["2025-11"].total_sales);
      const yearScope = orderYearScope(q.filters, "2025-11");
      if (yearScope === "wrong") { col.wrong("filter_scope_mismatch"); continue; }
      if (yearScope === "unknown") { col.unknown("query_filter_unrecognized"); continue; }
      let rows = q.rows;
      if (q.dims.includes("month")) {
        const sel = selectMonthRows(q, "2025-11");
        if (sel.error) { col.unknown(sel.error); continue; }
        if (!sel.rows.length) continue;
        rows = sel.rows;
      } else if (!scopeMatchesMonth(bounds, "2025-11")) { col.wrong("filter_scope_mismatch"); continue; }
      const scan = scanProjected(q, rows, [], expected, readerSales(q, salesIdx));
      noteScan(col, scan);
      if (scan.matched.has("[]")) novTotal = true;
      continue;
    }
    const yearScope = orderYearScope(q.filters, "2025-11");
    if (yearScope === "wrong") { col.wrong("filter_scope_mismatch"); continue; }
    if (yearScope === "unknown") { col.unknown("query_filter_unrecognized"); continue; }
    let rows = q.rows, dims = q.dims;
    if (q.dims.includes("month")) {
      const sel = selectMonthRows(q, "2025-11");
      if (sel.error) { col.unknown(sel.error); continue; }
      if (!sel.rows.length) { col.unknown("tool_result_incomplete"); continue; }
      rows = sel.rows; dims = sel.dims;
    } else if (!scopeMatchesMonth(bounds, "2025-11")) { col.wrong("filter_scope_mismatch"); continue; }
    const projection = projectExpected(novRows, dims, q.filters.filter((f) => f.field !== "order_year"));
    if (!projection.applicable) continue;
    const expectedMap = projection.map;
    const salesIdx = measureIdx(q, "sales"), marginIdx = measureIdx(q, "margin"), profitIdx = measureIdx(q, "profit");
    const regionDimIdx = dims.indexOf("region");
    if (hasMargin || (hasProfit && hasSales)) {
      let reader = null;
      if (hasMargin && marginIdx >= 0) {
        const marginReader = readerMargin(q, marginIdx);
        if (salesIdx >= 0) {
          const salesReader = readerSales(q, salesIdx);
          reader = (row, exp) => {
            const m = marginReader(row, exp);
            if (!m.ok) return m;
            const s = salesReader(row, exp);
            return s.ok ? { ok: true, actual: { margin: m.actual, sales: s.actual } } : s;
          };
        } else reader = marginReader;
      } else if (hasProfit && hasSales && salesIdx >= 0 && profitIdx >= 0) {
        reader = readerMarginSplit(q, salesIdx, profitIdx);
      }
      if (!reader) {
        if (q.turn === turnIndex && turnIndex >= 2) col.wrong("payload_column_missing");
        else col.unknown("payload_column_missing");
        continue;
      }
      const scan = scanProjected(q, rows, dims, expectedMap, reader);
      noteScan(col, scan);
      for (const item of scan.matched.values()) {
        const region = item.expected.dims[regionDimIdx];
        if (!region) continue;
        marginVerified.add(region);
        if (salesIdx >= 0) salesVerified.add(region);
      }
    } else if (hasSales) {
      if (q.turn === turnIndex && turnIndex >= 2) { col.wrong("measure_mismatch"); continue; }
      if (salesIdx < 0) { col.unknown("payload_column_missing"); continue; }
      const scan = scanProjected(q, rows, dims, expectedMap, readerSales(q, salesIdx));
      noteScan(col, scan);
      for (const item of scan.matched.values()) {
        const region = item.expected.dims[regionDimIdx];
        if (region) salesVerified.add(region);
      }
    }
  }
  const covers = (set) => allRegions.length > 0 && allRegions.every((r) => set.has(r));
  const complete = (novTotal || covers(salesVerified)) && (turnIndex < 1 || covers(salesVerified)) &&
    (turnIndex < 2 || covers(marginVerified));
  return col.finish(complete, "evidence_missing");
}

function returnedFilterOnlyTruthy(filter) {
  if (!filter || (filter.op !== "eq" && filter.op !== "in")) return false;
  const values = Array.isArray(filter.value) ? filter.value : [filter.value];
  return values.length > 0 && values.every((v) => normReturned(v) === "是");
}
function returnedTruthyScope(filters) {
  const returned = filters.filter((f) => f.field === "returned" || f.field === "is_deleted_returns");
  return returned.length > 0 &&
    returned.every((f) => f.field === "is_deleted_returns" || returnedFilterOnlyTruthy(f));
}
function onlyReturnedTruthyFilters(filters) {
  return filters.every((f) =>
    f.field === "is_deleted_returns" || isDeletedNoop(f) ||
    (f.field === "returned" && returnedFilterOnlyTruthy(f)));
}

function returnOrderSalesTruth() {
  try {
    const rows = loadDemoReference()[PATH_RETURN_ORDER_SALES];
    if (!Array.isArray(rows) || !rows.length) return null;
    const map = new Map();
    for (const row of rows) {
      const id = typeof row?.order_id === "string" ? row.order_id.trim() : "";
      const sales = toNumber(row?.total_sales);
      if (!id || !Number.isFinite(sales) || map.has(id)) return null;
      map.set(id, sales);
    }
    return { map, ids: new Set(map.keys()) };
  } catch {
    return null;
  }
}

// Only the second-round returns path: a complete superstore_returns.order_id
// list plus in-batches of superstore_orders.sales that partition exactly.
function noteReturnBatchQuery(q, states, col, ref) {
  const bounds = dateBounds(q.filters);
  if (bounds.bad) { col.unknown("query_filter_unrecognized"); return; }
  if (bounds.has) { col.wrong("filter_scope_mismatch"); return; }
  const nonDate = q.filters.filter((f) => f.field !== "order_date");
  const orderFilters = nonDate.filter((f) => f.field === "order_id_orders");
  const state = states.get(q.turn) ?? { idsVerified: false, batches: new Map() };
  states.set(q.turn, state);
  if (q.dims.includes("return_order_id")) {
    if (q.dims.length !== 1 || orderFilters.length || !onlyReturnedTruthyFilters(nonDate)) {
      col.unknown("query_structure_unrecognized");
      return;
    }
    const idx = dimIdx(q, "return_order_id");
    if (idx < 0) { col.unknown("payload_column_missing"); return; }
    if (!q.rows.length) { col.unknown("tool_result_empty"); return; }
    const ids = new Set();
    for (const row of q.rows) {
      const raw = row[idx];
      const id = typeof raw === "string" ? raw.trim() : "";
      if (!id) { col.unknown("payload_value_unparseable"); return; }
      if (ids.has(id)) { col.wrong("tool_result_mismatch"); return; }
      ids.add(id);
    }
    for (const id of ids) {
      if (!ref.ids.has(id)) { col.wrong("tool_result_mismatch"); return; }
    }
    if (ids.size === ref.ids.size) state.idsVerified = true;
    else col.unknown("evidence_incomplete");
    return;
  }
  const extraFilters = nonDate.filter((f) => f.field !== "order_id_orders");
  if (q.dims.length !== 0 || !hasMeasure(q, "sales") || orderFilters.length !== 1 ||
      extraFilters.some((f) => !isDeletedField(f.field))) {
    col.unknown("query_structure_unrecognized");
    return;
  }
  const filter = orderFilters[0];
  if (filter.op !== "in" || !Array.isArray(filter.value) || !filter.value.length) {
    col.unknown("query_structure_unrecognized");
    return;
  }
  const seen = new Set();
  let validIds = true;
  for (const raw of filter.value) {
    const id = typeof raw === "string" ? raw.trim() : "";
    if (!id || seen.has(id)) { validIds = false; break; }
    seen.add(id);
  }
  if (!validIds) { col.unknown("evidence_incomplete"); return; }
  const salesIdx = measureIdx(q, "sales");
  if (salesIdx < 0) { col.unknown("payload_column_missing"); return; }
  let expected = 0;
  for (const id of seen) if (ref.map.has(id)) expected += ref.map.get(id);
  expected = Math.round(expected * 1e4) / 1e4;
  const scan = scanProjected(q, q.rows, [], scalarExpected(expected), readerSales(q, salesIdx));
  noteScan(col, scan);
  if (!scan.matched.has("[]")) return;
  if ([...seen].some((id) => !ref.map.has(id))) { col.unknown("evidence_incomplete"); return; }
  const ids = [...seen];
  state.batches.set([...ids].sort().join("\u0000"), ids);
}

function returnBatchProofComplete(state, ref) {
  if (!state?.idsVerified || !state.batches.size) return false;
  const union = new Set();
  let total = 0;
  for (const ids of state.batches.values()) {
    total += ids.length;
    for (const id of ids) union.add(id);
  }
  return total === union.size && union.size === ref.ids.size &&
    [...ref.ids].every((id) => union.has(id));
}

// Restricted proof shape: one season-standard active_rows query pairing the
// fixed full-sales and fixed returned-sales CASE aggregates over region and
// manager. Anything else keeps the original mapping-only treatment.
const CONDITIONAL_SEGMENT = "superstore_orders.active_rows";
function auxProfitHeaderUnique(q, measure) {
  if (!Array.isArray(q.headers)) return false;
  const wanted = new Set((HEADER_ALIASES.profit ?? []).map(normLoose));
  if (measure.name) wanted.add(normLoose(measure.name));
  let matches = 0;
  for (const header of q.headers) {
    if (typeof header === "string" && wanted.has(normLoose(header))) matches += 1;
  }
  return matches === 1;
}
function conditionalProofShape(q) {
  if (!Array.isArray(q.segments)) return false;
  const segmentsOk = q.segments.every((entry) => typeof entry === "string" &&
    entry.trim().toLowerCase().replace(/[`"']/g, "") === CONDITIONAL_SEGMENT);
  if (!segmentsOk) return false;
  const sales = q.measures.filter((m) => m.kind === "sales");
  const returned = q.measures.filter((m) => m.kind === "returned_sales");
  if (sales.length !== 1 || returned.length !== 1) return false;
  const auxProfit = q.measures.filter((m) => m.auxProfit === true);
  if (auxProfit.length > 1) return false;
  if (auxProfit.length === 1) {
    if (auxProfit[0].forgedReturned || auxProfit[0].name) return false;
    if (!auxProfitHeaderUnique(q, auxProfit[0])) return false;
  }
  return q.measures.every((m) => m.kind === "sales" || m.kind === "returned_sales" ||
    m.kind === "returned_order_count" || m.kind === "other" || m.auxProfit === true);
}

function checkPath(queries, turnIndex, truth, col) {
  if (!truth?.total || !Array.isArray(truth?.returns) || !Array.isArray(truth?.managers)) {
    col.unknown("truth_unavailable");
    return col.finish(false, "evidence_missing");
  }
  const returnsRows = truth.returns, managerRows = truth.managers;
  const truthRegions = new Set(returnsRows.map((r) => normRegion(r.region)).filter(Boolean));
  const requiredManagers = new Set(
    managerRows.filter((r) => isTruthyReturned(r.returned)).map((r) => normManager(r.regional_manager)).filter(Boolean)
  );
  if (!requiredManagers.size) {
    for (const m of truth.managerByRegion?.values?.() ?? []) {
      const nm = normManager(m);
      if (nm) requiredManagers.add(nm);
    }
  }
  let totalVerified = false, returnsAggregate = false;
  const returnsRegions = new Set(), managerReturned = new Set();
  // Complete region -> manager mapping proven by a full (unfiltered, all-row,
  // amount-verified) region/manager query in the same session. It only feeds
  // the third-round managers proof together with returned-region evidence.
  const managerByRegionVerified = new Map();
  const batchStates = new Map();
  const returnRef = turnIndex >= 1 ? returnOrderSalesTruth() : null;
  for (const q of queries) {
    const branchRelated = q.dims.includes("return_order_id") ||
      q.filters.some((f) => f.field === "order_id_orders");
    if (branchRelated && turnIndex >= 1 && q.turn >= 1) {
      if (!returnRef) col.unknown("truth_unavailable");
      else noteReturnBatchQuery(q, batchStates, col, returnRef);
      continue;
    }
    if (!hasMeasure(q, "sales")) continue;
    if (q.dims.some((d) => !["region", "returned", "regional_manager"].includes(d))) continue;
    const bounds = dateBounds(q.filters);
    if (bounds.bad) { col.unknown("query_filter_unrecognized"); continue; }
    if (bounds.has) { col.wrong("filter_scope_mismatch"); continue; }
    const salesIdx = measureIdx(q, "sales");
    if (salesIdx < 0) { col.unknown("payload_column_missing"); continue; }
    const dims = q.dims, nonDate = q.filters.filter((f) => f.field !== "order_date");
    const returnedFilter = nonDate.find((f) => f.field === "returned" || f.field === "is_deleted_returns");
    const returnedTruthy = returnedTruthyScope(nonDate);
    if (dims.length === 0) {
      if (nonDate.every(isDeletedNoop)) {
        const scan = scanProjected(q, q.rows, [], scalarExpected(truth.total.total_sales), readerSales(q, salesIdx));
        noteScan(col, scan);
        if (scan.matched.has("[]")) totalVerified = true;
        if (q.turn === turnIndex && turnIndex >= 1) col.wrong("dimension_mismatch");
        continue;
      }
      if (returnedTruthy && nonDate.every((f) =>
        f.field === "returned" || f.field === "region" || f.field === "is_deleted_returns" || isDeletedNoop(f))) {
        const projection = projectExpected(returnsRows, [], nonDate);
        if (!projection.applicable || !projection.map.has("[]")) continue;
        const scan = scanProjected(q, q.rows, [], projection.map, readerSales(q, salesIdx));
        noteScan(col, scan);
        if (!scan.matched.has("[]")) continue;
        const regionFilter = nonDate.find((f) => f.field === "region");
        if (!regionFilter) returnsAggregate = true;
        else {
          for (const v of Array.isArray(regionFilter.value) ? regionFilter.value : [regionFilter.value]) {
            const r = normRegion(v);
            if (r) returnsRegions.add(r);
          }
        }
      }
      continue;
    }
    if (dims.includes("regional_manager")) {
      const hasReturnedDim = dims.includes("returned");
      if (!hasReturnedDim && !returnedFilter) {
        // Split-proof group 1: full region/manager totals. Accept it as
        // mapping evidence only when this single query returns every
        // truth (region, manager) pair with matching amounts, one-to-one,
        // with no duplicate, missing or mismatched row, and no narrowing
        // filter. Alone it never satisfies the returned or total proof.
        if (!dims.includes("region") || dims.length !== 2) {
          if (q.turn === turnIndex && turnIndex >= 1) col.wrong("dimension_mismatch");
          continue;
        }
        if (!nonDate.every(isDeletedNoop)) continue;
        if (!columnApplicable(nonDate, managerRows)) continue;
        const projection = projectExpected(managerRows, dims, nonDate);
        if (!projection.applicable || !projection.map.size) continue;
        const conditional = !q.measures.some((m) => m.forgedReturned) &&
          hasMeasure(q, "returned_sales");
        if (conditional && !conditionalProofShape(q)) {
          col.unknown("query_structure_unrecognized");
          continue;
        }
        let reader = readerSales(q, salesIdx);
        let expectedReturned = null;
        if (conditional) {
          const retIdx = measureIdx(q, "returned_sales");
          if (retIdx < 0) { col.unknown("payload_column_missing"); continue; }
          const returnedProjection = projectExpected(
            managerRows.filter((r) => isTruthyReturned(r.returned)), dims, nonDate);
          if (!returnedProjection.applicable) continue;
          expectedReturned = returnedProjection.map;
          const fullReader = readerSales(q, salesIdx);
          reader = (row, exp) => {
            const full = fullReader(row, exp);
            if (!full.ok) return full;
            const rawRet = row[retIdx];
            const hasReturned = expectedReturned.has(exp.key);
            const ret = rawRet === null || rawRet === undefined || rawRet === ""
              ? (hasReturned ? NaN : 0) : toNumber(rawRet);
            if (!Number.isFinite(ret)) return { ok: false, unknown: "payload_value_unparseable" };
            const expRet = hasReturned ? expectedReturned.get(exp.key).sales : 0;
            if (!Number.isFinite(expRet)) return { ok: false, unknown: "truth_unavailable" };
            if (!close(ret, expRet, "sales")) return { ok: false, wrong: "tool_result_mismatch" };
            return { ok: true, actual: { sales: full.actual, returnedSales: ret } };
          };
        }
        const scan = scanProjected(q, q.rows, dims, projection.map, reader);
        noteScan(col, scan);
        if (scan.wrong || scan.unknown) continue;
        if (scan.matched.size !== projection.map.size) {
          col.unknown("evidence_incomplete");
          continue;
        }
        const regionDimIdx = dims.indexOf("region"), managerDimIdx = dims.indexOf("regional_manager");
        for (const item of scan.matched.values()) {
          const region = item.expected.dims[regionDimIdx];
          const manager = item.expected.dims[managerDimIdx];
          if (region && manager) managerByRegionVerified.set(region, manager);
          if (expectedReturned?.has(item.expected.key)) {
            if (region) returnsRegions.add(region);
            if (manager) managerReturned.add(manager);
          }
        }
        continue;
      }
      if (!columnApplicable(nonDate, managerRows)) continue;
      const projection = projectExpected(managerRows, dims, nonDate);
      if (!projection.applicable) continue;
      const scan = scanProjected(q, q.rows, dims, projection.map, readerSales(q, salesIdx));
      noteScan(col, scan);
      const returnedDimIdx = dims.indexOf("returned"), managerDimIdx = dims.indexOf("regional_manager");
      const filterTruthy = returnedTruthy;
      for (const item of scan.matched.values()) {
        const truthy = hasReturnedDim ? item.expected.dims[returnedDimIdx] === "是" : filterTruthy;
        const manager = item.expected.dims[managerDimIdx];
        if (truthy && manager) managerReturned.add(manager);
      }
      continue;
    }
    if (dims.includes("returned")) {
      if (!columnApplicable(nonDate, returnsRows)) continue;
      const projection = projectExpected(returnsRows, dims, nonDate);
      if (!projection.applicable) continue;
      const scan = scanProjected(q, q.rows, dims, projection.map, readerSales(q, salesIdx));
      noteScan(col, scan);
      const returnedDimIdx = dims.indexOf("returned"), regionDimIdx = dims.indexOf("region");
      for (const item of scan.matched.values()) {
        if (item.expected.dims[returnedDimIdx] !== "是") continue;
        if (regionDimIdx >= 0) {
          const region = item.expected.dims[regionDimIdx];
          if (region) returnsRegions.add(region);
        } else returnsAggregate = true;
      }
      continue;
    }
    if (dims.includes("region") && returnedTruthy) {
      const projection = projectExpected(returnsRows, dims, nonDate);
      if (!projection.applicable) continue;
      const scan = scanProjected(q, q.rows, dims, projection.map, readerSales(q, salesIdx));
      noteScan(col, scan);
      for (const item of scan.matched.values()) {
        const region = item.expected.dims[dims.indexOf("region")];
        if (region) returnsRegions.add(region);
      }
      continue;
    }
    if (q.turn === turnIndex && turnIndex >= 1 && dims.includes("region")) {
      col.wrong("dimension_mismatch");
    }
  }
  if (turnIndex >= 1 && returnRef) {
    for (const state of batchStates.values()) {
      if (returnBatchProofComplete(state, returnRef)) { returnsAggregate = true; break; }
    }
  }
  for (const region of returnsRegions) {
    const manager = managerByRegionVerified.get(region);
    if (manager) managerReturned.add(manager);
  }
  const regionReturnsVerified = truthRegions.size > 0 && [...truthRegions].every((r) => returnsRegions.has(r));
  const returnsVerified = returnsAggregate || regionReturnsVerified;
  const managersVerified = requiredManagers.size > 0 && [...requiredManagers].every((m) => managerReturned.has(m));
  // On the third turn, a full region/manager rollup proves the manager mapping
  // but not the per-region returns path. When region-level returns evidence is
  // missing, the required managers proof cannot be satisfied: that is a wrong
  // dimension (not merely unverifiable) even though step proofs stay intact.
  const verifiedManagers = new Set(managerByRegionVerified.values());
  const managerRollupVerified = managerByRegionVerified.size > 0 && truthRegions.size > 0 &&
    [...truthRegions].every((r) => managerByRegionVerified.has(r)) &&
    [...requiredManagers].every((m) => verifiedManagers.has(m));
  if (turnIndex === 2 && managerRollupVerified && !regionReturnsVerified && !managersVerified &&
    returnsAggregate && returnsRegions.size === 0) {
    col.wrong("dimension_mismatch");
  }
  const complete = totalVerified && (turnIndex < 1 || returnsVerified) && (turnIndex < 2 || managersVerified);
  return col.finish(complete, "evidence_missing");
}

function checkJoin(queries, truth, col) {
  const joinRows = Array.isArray(truth?.join) ? truth.join : [];
  if (!joinRows.length) {
    col.unknown("truth_unavailable");
    return col.finish(false, "evidence_incomplete");
  }
  const salesFacts = new Set(), managerVerified = new Map();
  for (const q of queries) {
    const dims = q.dims;
    if (!dims.length || dims.some((d) => !["region", "regional_manager"].includes(d))) continue;
    const bounds = dateBounds(q.filters);
    if (bounds.bad) { col.unknown("query_filter_unrecognized"); continue; }
    if (bounds.has) { col.wrong("filter_scope_mismatch"); continue; }
    if (!columnApplicable(q.filters, joinRows)) continue;
    const projection = projectExpected(joinRows, dims, q.filters);
    if (!projection.applicable) continue;
    const expectedMap = projection.map;
    const hasSales = hasMeasure(q, "sales"), salesIdx = hasSales ? measureIdx(q, "sales") : -1;
    if (dims.includes("regional_manager")) {
      if (!dims.includes("region")) continue;
      const idxs = dims.map((d) => dimIdx(q, d));
      if (idxs.some((i) => i < 0)) { col.unknown("payload_column_missing"); continue; }
      if (!q.rows.length) { col.unknown("tool_result_empty"); continue; }
      const seen = new Set(), matchedRows = [];
      let wrongReason = null;
      for (const row of q.rows) {
        const vals = dims.map((d, i) => dimValue(d, row[idxs[i]]));
        const key = JSON.stringify(vals);
        if (seen.has(key)) { wrongReason ??= "tool_result_mismatch"; continue; }
        seen.add(key);
        if (!expectedMap.has(key)) { wrongReason ??= "tool_result_mismatch"; continue; }
        matchedRows.push({
          row, expected: expectedMap.get(key),
          region: vals[dims.indexOf("region")], manager: vals[dims.indexOf("regional_manager")]
        });
      }
      if (hasSales && salesIdx < 0) col.unknown("payload_column_missing");
      const reader = hasSales && salesIdx >= 0 ? readerSales(q, salesIdx) : null;
      for (const item of matchedRows) {
        if (item.region) managerVerified.set(item.region, item.manager);
        if (!reader) continue;
        const res = reader(item.row, item.expected);
        if (res.ok) { if (item.region) salesFacts.add(item.region); }
        else if (res.unknown) col.unknown(res.unknown);
        else wrongReason ??= res.wrong ?? "tool_result_mismatch";
      }
      if (wrongReason) col.wrong(wrongReason);
      continue;
    }
    if (dims.includes("region")) {
      if (!hasSales) continue;
      if (salesIdx < 0) { col.unknown("payload_column_missing"); continue; }
      const scan = scanProjected(q, q.rows, ["region"], expectedMap, readerSales(q, salesIdx));
      noteScan(col, scan);
      for (const item of scan.matched.values()) {
        const region = item.expected.dims[0];
        if (region) salesFacts.add(region);
      }
    }
  }
  let complete = true;
  for (const row of joinRows) {
    const region = normRegion(row.region), manager = normManager(row.regional_manager);
    if (!salesFacts.has(region) || managerVerified.get(region) !== manager) { complete = false; break; }
  }
  return col.finish(complete, "evidence_incomplete");
}

function checkThrough(turnIndex, turns, kind, truth) {
  const col = createCollector();
  const queries = parseAll(turnIndex, turns, col);
  if (kind === "mom") return checkMom(queries, turnIndex, truth, col);
  if (kind === "region") return checkRegion(queries, turnIndex, truth, col);
  if (kind === "path") return checkPath(queries, turnIndex, truth, col);
  if (kind === "join") return checkJoin(queries, truth, col);
  return { verdict: "unknown", reason: "kind_unrecognized" };
}

export function checkEvidence(turnIndex, turns, kind, truth) {
  if (!Number.isInteger(turnIndex) || turnIndex < 0 || !Array.isArray(turns)) {
    return { verdict: "unknown", reason: "history_incomplete" };
  }
  let wrong = null, unknown = null;
  for (let t = 0; t <= turnIndex; t += 1) {
    const result = checkThrough(t, turns.slice(0, t + 1), kind, truth);
    if (result.verdict === "wrong" && !wrong) wrong = result;
    else if (result.verdict === "unknown" && !unknown) unknown = result;
  }
  return wrong ?? unknown ?? { verdict: "correct", reason: "evidence_verified" };
}
