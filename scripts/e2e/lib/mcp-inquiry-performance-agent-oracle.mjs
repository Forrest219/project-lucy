/**
 * Independent per-turn adapter for the Agent lane of the demo-business
 * follow-up / declared-join question-bank cases:
 *
 *   QB-FOLLOW-01 / QB-FOLLOW-02 / QB-FOLLOW-03 / QB-JOIN-01
 *
 * The truth is recomputed from the fixed demo fixture SQL exposed by
 * `loadDemoReference()` (never from tool SQL or hard-coded answer numbers).
 * Final-answer and same-session-evidence decisions are delegated to
 * `mip-demo-answer.mjs` (`checkAnswer`) and `mip-demo-evidence.mjs`
 * (`checkEvidence`); this module only builds truth and adapts one turn.
 *
 * Each call returns `{ verdict: "correct" | "wrong" | "unknown", reason }`.
 * - wrong   : explicit non-answer/empty answer, wrong answer, or wrong evidence.
 * - unknown : history missing, fixture unavailable, or evidence not verifiable.
 * - correct : answer and tool evidence both verified.
 * Other question-bank cases return null.
 */

import { loadDemoReference } from "./mcp-inquiry-performance-demo-oracle.mjs";
import { checkAnswer, isExplicitNonAnswer } from "./mip-demo-answer.mjs";
import { checkEvidence } from "./mip-demo-evidence.mjs";

const REF_MOM = "sql:demo-mysql.superstore_orders.sales_2025_11_12_mom";
const REF_REGION = "sql:demo-mysql.superstore_orders.sales_2025_11_by_region_margin";
const REF_PATH = "sql:demo-mysql.superstore_declared_joins_path";
const REF_JOIN = "sql:demo-mysql.superstore_orders_people_by_region";

const CASES = {
  "QB-FOLLOW-01": { kind: "mom", ref: REF_MOM, turns: 3 },
  "QB-FOLLOW-02": { kind: "region", ref: REF_REGION, turns: 3 },
  "QB-FOLLOW-03": { kind: "path", ref: REF_PATH, turns: 3 },
  "QB-JOIN-01": { kind: "join", ref: REF_JOIN, turns: 1 }
};

const REF_TO_CASE = new Map(Object.entries(CASES).map(([id, def]) => [def.ref, id]));

const CORRECT = "agent_oracle_correct";

const REF_KEYS = {
  month: "sql:demo-mysql.superstore_orders.agent_month_stats",
  total: "sql:demo-mysql.superstore_orders.agent_total_stats",
  region: "sql:demo-mysql.superstore_orders.agent_region_month_stats",
  returns: "sql:demo-mysql.superstore_declared_joins_path.agent_returns_stats",
  manager: "sql:demo-mysql.superstore_declared_joins_path.agent_manager_stats",
  path: REF_PATH,
  join: REF_JOIN
};

function isObj(v) {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function num(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : NaN;
  if (typeof v === "string" && /^-?\d+(?:\.\d+)?$/.test(v.trim())) return Number(v);
  return NaN;
}

function normalizeDimensionValue(column, value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text) return column === "returned" ? null : "";
  return column === "returned" ? text : text.toLowerCase();
}

function failTruth() {
  const err = new Error("demo_fixture_invalid");
  err.code = "demo_fixture_invalid";
  throw err;
}

export function buildAgentTruth(reference) {
  const rowsOf = (key) => {
    const value = reference?.[key];
    if (!Array.isArray(value)) failTruth();
    return value;
  };
  const totalRow = rowsOf(REF_KEYS.total)[0];
  if (!totalRow) failTruth();
  const truth = {
    total: {
      total_sales: num(totalRow.total_sales),
      order_count: num(totalRow.order_count),
      profit_margin: num(totalRow.profit_margin)
    },
    months: {},
    regions: [],
    returns: rowsOf(REF_KEYS.returns).map((r) => ({
      region: normalizeDimensionValue("region", r.region),
      returned: normalizeDimensionValue("returned", r.returned),
      total_sales: num(r.total_sales),
      order_count: num(r.order_count)
    })),
    managers: rowsOf(REF_KEYS.manager).map((r) => ({
      returned: normalizeDimensionValue("returned", r.returned),
      region: normalizeDimensionValue("region", r.region),
      regional_manager: normalizeDimensionValue("regional_manager", r.regional_manager),
      total_sales: num(r.total_sales),
      order_count: num(r.order_count)
    })),
    // The join fixture is stored as batches of rows (2D); other SQL refs are 1D.
    join: rowsOf(REF_KEYS.join).flat().map((r) => ({
      region: normalizeDimensionValue("region", r.region),
      regional_manager: normalizeDimensionValue("regional_manager", r.regional_manager),
      total_sales: num(r.total_sales),
      order_count: num(r.order_count)
    }))
  };
  for (const key of ["total_sales", "order_count", "profit_margin"]) {
    if (!Number.isFinite(truth.total[key])) failTruth();
  }
  for (const r of rowsOf(REF_KEYS.month)) {
    const month = String(r.month ?? r[Object.keys(r).find((k) => /month/i.test(k))] ?? "").trim();
    truth.months[month] = {
      total_sales: num(r.total_sales),
      order_count: num(r.order_count),
      profit_margin: num(r.profit_margin)
    };
    if (!Number.isFinite(truth.months[month].total_sales)) failTruth();
  }
  for (const r of rowsOf(REF_KEYS.region)) {
    const month = String(r.month ?? "").trim();
    truth.regions.push({
      month,
      region: normalizeDimensionValue("region", r.region),
      total_sales: num(r.total_sales),
      order_count: num(r.order_count),
      profit_margin: num(r.profit_margin)
    });
  }
  for (const list of [truth.returns, truth.managers, truth.join]) {
    for (const r of list) {
      if (!Number.isFinite(r.total_sales)) failTruth();
      if (!Number.isFinite(r.order_count)) failTruth();
    }
  }
  for (const r of truth.regions) {
    if (!Number.isFinite(r.total_sales) || !Number.isFinite(r.profit_margin)) failTruth();
  }
  if (!truth.months["2025-11"] || !truth.months["2025-12"]) failTruth();
  truth.regionMap = new Map();
  for (const r of truth.regions.filter((x) => x.month === "2025-11")) truth.regionMap.set(r.region, r);
  truth.managerByRegion = new Map(truth.join.map((r) => [r.region, r.regional_manager]));
  truth.managerRegions = new Map(truth.join.map((r) => [r.regional_manager, r.region]));
  return truth;
}

function resolveCase(testCase) {
  if (!isObj(testCase)) return null;
  const id = typeof testCase.id === "string" ? testCase.id : null;
  const ref = testCase?.oracle?.ref ?? null;
  if (id) {
    const def = CASES[id];
    if (!def) return null;
    if (ref !== null && ref !== def.ref) return null;
    return { id, ...def, ref: def.ref };
  }
  if (typeof ref === "string" && REF_TO_CASE.has(ref)) {
    const caseId = REF_TO_CASE.get(ref);
    return { id: caseId, ...CASES[caseId] };
  }
  return null;
}

/**
 * Judge one turn of an Agent demo-business journey against the independent
 * fixed-SQL oracle.
 *
 * @param {{
 *   testCase?: object,
 *   turnIndex?: number,
 *   finalAnswer?: string,
 *   history?: Array<{
 *     finalAnswer?: string,
 *     queries?: Array<{ input: unknown, payload: unknown }>,
 *     toolResultCount?: number
 *   }>
 * }} params
 * @returns {{ verdict: "correct" | "wrong" | "unknown", reason: string } | null}
 */
export function checkAgentDemoTurn({ testCase, turnIndex, finalAnswer, history } = {}) {
  const resolved = resolveCase(testCase);
  if (!resolved) return null;

  if (!Number.isInteger(turnIndex) || turnIndex < 0 || turnIndex >= resolved.turns) {
    return { verdict: "unknown", reason: "turn_index_invalid" };
  }
  if (!Array.isArray(history) || history.length < turnIndex + 1) {
    return { verdict: "unknown", reason: "history_incomplete" };
  }
  const turns = history.slice(0, turnIndex + 1);
  if (turns.some((turn) => !isObj(turn))) {
    return { verdict: "unknown", reason: "history_incomplete" };
  }

  const answerText =
    typeof finalAnswer === "string" ? finalAnswer : finalAnswer === null || finalAnswer === undefined ? "" : String(finalAnswer);
  if (!answerText.trim()) {
    return { verdict: "wrong", reason: "empty_final_answer" };
  }
  // Explicit refusal / "no data" is always wrong and can never mask missing evidence.
  if (isExplicitNonAnswer(answerText)) {
    return { verdict: "wrong", reason: "explicit_non_answer" };
  }

  let truth;
  try {
    truth = buildAgentTruth(loadDemoReference());
  } catch {
    return { verdict: "unknown", reason: "demo_fixture_unavailable" };
  }

  const answerCheck = checkAnswer(turnIndex, answerText, resolved.kind, truth);
  if (answerCheck?.status === "wrong") return { verdict: "wrong", reason: answerCheck.reason };
  if (answerCheck?.status === "unknown") return { verdict: "unknown", reason: answerCheck.reason };
  if (answerCheck?.status !== "ok") {
    return { verdict: "unknown", reason: answerCheck?.reason ?? "answer_unverifiable" };
  }

  const evidence = checkEvidence(turnIndex, turns, resolved.kind, truth);
  if (evidence?.verdict !== "correct") {
    return evidence ?? { verdict: "unknown", reason: "evidence_unverifiable" };
  }
  return { verdict: "correct", reason: CORRECT };
}
