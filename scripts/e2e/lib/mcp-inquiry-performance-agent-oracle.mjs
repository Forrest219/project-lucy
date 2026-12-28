// The question, credentials and expected values are never part of this protocol.
export const protocol = [
  "只输出 JSON 对象，不要附加文字、解释、来源注解或 Markdown。必须使用本次 Lucy MCP 工具，不要凭记忆回答。",
  "首轮先用 data_catalog_list 找连接和语义来源，再用 data_schema_get 读取主来源定义。每遇到新来源，先查定义。不要把示例里的 source 当成表名。",
  "仅使用定义中真实存在的预定义度量和维度。度量用来源名.度量名字符串，维度用带来源名的 field。不要用 expr、原生 SQL 或自编字段。日期范围用 gte 起始日、lt 下一段起始日。",
  "沿用同会话的时间、口径、维度和关联路径。关联时保留主来源区域，追加关联时保留之前的分组字段和空值。利润率按利润之和除以销售额之和，输出小数。环比给出两期和有符号变化率。",
  "用 data_query_run 取得最终结果。只返回严格 JSON，无代码围栏。常规结果为 headers 和 rows，精确复用工具中列短名、原始精度和所有分组，包括 null。利润率同时列出销售额。不要添加问题未要求的计数或合计。环比这一轮单独返回 previous,current,changeRatio 三个数字，变化率用小数保留至少四位。无法取得则诚实返回 unavailable。"
].join("\n");

import { createHash } from "node:crypto";
import { demoTurnTruth, compareRows } from "./mcp-inquiry-performance-demo-oracle.mjs";

export const protocolDigest = "sha256:" + createHash("sha256").update(protocol).digest("hex");

function decode(value) {
  if (Array.isArray(value) && value.length === 1 && value[0].type === "text") value = value[0].text;
  if (typeof value !== "string") return value;
  try { return JSON.parse(value.trim().replace(/^\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60$/i, "$1")); }
  catch { return null; }
}

// Match columns by name. Only explicitly allowed additional metrics are ignored
// for the tool control. The final answer must contain exactly the requested set.
function matches(table, truth, optional = []) {
  if (!Array.isArray(table?.headers) || !Array.isArray(table?.rows)) return false;
  const headers = Object.keys(truth[0]);
  const indices = headers.map(key => table.headers.indexOf(key));
  if (indices.includes(-1) || new Set(table.headers).size !== table.headers.length ||
      table.headers.some(key => !headers.includes(key) && !optional.includes(key)) ||
      table.rows.some(row => !Array.isArray(row) || row.length !== table.headers.length)) return false;
  const rows = table.rows.map(row => indices.map(i => row[i]));
  return compareRows({ ...table, headers, rows }, truth, "demo-mysql") === "matched";
}

function fact(testCase, turnIndex) {
  if (testCase.id === "QB-BIZ-01" && turnIndex === 0) return [testCase.oracle.expect];
  return demoTurnTruth(testCase.oracle.ref, turnIndex);
}

const wrong = reason => ({ verdict: "wrong", reason });
const missing = reason => ({ verdict: "unknown", reason });
const ok = { verdict: "correct", reason: "independent_tool_and_answer_match" };

// Accumulate only verified prior turns, keyed by attempt rather than user/session.
// Never infer query correctness from an answer, or vice versa.
export function createDemoAgentJudge() {
  const progress = new Map();
  return ({ testCase, turnIndex, attemptId, events, sameHostSession, finalAnswer }) => {
    if (!attemptId || !sameHostSession) return missing("missing_or_changed_session");
    const key = JSON.stringify([attemptId, testCase.id]);
    if ((progress.get(key) ?? 0) !== turnIndex) return missing("previous_turn_unverified");
    let truth;
    try { truth = fact(testCase, turnIndex); }
    catch { return missing("independent_truth_unavailable"); }
    if (!truth) return missing("unsupported_turn");
    const answer = decode(finalAnswer);
    if (!answer) return missing("unstructured_answer");
    const calls = new Map();
    const queries = [];
    for (const event of events) {
      if (!event.hostToolId) continue;
      if (event.type === "tool") calls.set(event.hostToolId, event);
      if (event.type !== "tool_result") continue;
      const request = calls.get(event.hostToolId);
      if (!request || !/^mcp__lucy__(?:data_query_run|lucy_query)$/.test(request.name)) continue;
      const payload = decode(event.result);
      if (payload?.connectionId !== "demo-mysql" || !Array.isArray(payload.rows)) continue;
      queries.push({ args: request.input, payload });
    }
    if (answer.unavailable) return wrong("no_answer_on_legal_path");
    if (!Array.isArray(truth)) {
      // Both months must already have matched the independent fixture in this session.
      const numeric = v => typeof v === "number" && Number.isFinite(v);
      if (Object.keys(answer).length !== 3 || !Object.keys(truth).every(k => numeric(answer[k]))) {
        return missing("comparison_shape");
      }
      if (answer.previous !== truth.previous || answer.current !== truth.current ||
          Math.abs(answer.changeRatio - truth.changeRatio) > 0.00005) return wrong("incorrect_comparison");
    } else {
      if (!queries.length) return missing("no_query_receipt");
      const { args, payload } = queries.at(-1);
      if (!args || args.connectionId !== "demo-mysql") return missing("query_not_bound");
      if (!Array.isArray(args.measures) || !Array.isArray(args.dimensions ?? [])) return missing("invalid_query");
      const fields = new Set(args.measures.filter(v => typeof v === "string"));
      const required = Object.keys(truth[0]).filter(k => ["order_count", "total_sales", "profit_margin"].includes(k));
      if (!required.every(k => fields.has("superstore_orders." + k))) return missing("unverified_measure");
      const month = testCase.id === "QB-FOLLOW-01" ? (turnIndex === 0 ? 11 : 12) :
        testCase.id === "QB-FOLLOW-02" ? 11 : null;
      if (month) {
        const filters = args.filters;
        const has = (op, value) => Array.isArray(filters) && filters.some(f =>
          f.field === "superstore_orders.order_date" && f.op === op && f.value === value);
        if (!has("gte", "2025-" + month + "-01") ||
            !has("lt", month === 11 ? "2025-12-01" : "2026-01-01")) return missing("unverified_window");
      }
      const dimensions = new Set((args.dimensions ?? []).map(d => d?.field));
      for (const [name, field] of Object.entries({ region: "superstore_orders.region",
        returned: "superstore_returns.returned", regional_manager: "superstore_people.regional_manager" })) {
        if (Object.hasOwn(truth[0], name) && !dimensions.has(field)) return missing("unverified_dimension");
      }
      if (!matches(payload, truth, ["order_count"])) return wrong("incorrect_tool_result");
      if (!matches({ ...answer, connectionId: "demo-mysql" }, truth) ||
          Object.keys(answer).some(k => !["headers", "rows"].includes(k))) return wrong("incorrect_final_answer");
    }
    progress.set(key, turnIndex + 1);
    return ok;
  };
}
