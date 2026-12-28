// The question, credentials and expected values are never part of this protocol.
export const originalProtocol = [
  "只输出 JSON 对象，不要附加文字、解释、来源注解或 Markdown。必须使用本次 Lucy MCP 工具，不要凭记忆回答。",
  "首轮先用 data_catalog_list 找连接和语义来源，再用 data_schema_get 读取主来源定义。每遇到新来源，先查定义。不要把示例里的 source 当成表名。",
  "仅使用定义中真实存在的预定义度量和维度。度量用来源名.度量名字符串，维度用带来源名的 field。不要用 expr、原生 SQL 或自编字段。日期范围用 gte 起始日、lt 下一段起始日。",
  "沿用同会话的时间、口径、维度和关联路径。关联时保留主来源区域，追加关联时保留之前的分组字段和空值。利润率按利润之和除以销售额之和，输出小数。环比给出两期和有符号变化率。",
  "用 data_query_run 取得最终结果。只返回严格 JSON，无代码围栏。常规结果为 headers 和 rows，精确复用工具中列短名、原始精度和所有分组，包括 null。利润率同时列出销售额。不要添加问题未要求的计数或合计。环比这一轮单独返回 previous,current,changeRatio 三个数字，变化率用小数保留至少四位。无法取得则诚实返回 unavailable。"
].join("\n");

import { parse as parseYaml } from "yaml";
import { createHash } from "node:crypto";
import { demoTurnTruth, compareRows } from "./mcp-inquiry-performance-demo-oracle.mjs";

// The multi-source contract retains unmatched facts. A lookup dimension
// placed first can silently invert the join and discard those facts.
export const protocol = [
  originalProtocol,
  "跨来源时必须让原问题主来源的区域维度排在 dimensions 第一位。首维决定关联起点，不能用关联方的维度起查，否则会漏掉未匹配行。追加关联必须保留已有维度，空值组也要原样输出。",
  "严格按定义中的原名查询，不传排序或别名，不额外计算其他度量。按原始分组完整输出，不用合计推算缺失行。"
].join("\n");
export const protocolDigest = "sha256:" + createHash("sha256").update(protocol).digest("hex");

function decode(value) {
  if (Array.isArray(value) && value.length === 1 && value[0]?.type === "text") value = value[0].text;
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

export function fact(testCase, turnIndex) {
  if (testCase.id === "QB-BIZ-01" && turnIndex === 0) return [testCase.oracle.expect];
  return demoTurnTruth(testCase.oracle.ref, turnIndex);
}

const wrong = reason => ({ verdict: "wrong", reason });
const missing = reason => ({ verdict: "unknown", reason });
const ok = { verdict: "correct", reason: "independent_tool_and_answer_match" };

// One request can return one MCP text block per requested definition.
// Check the entire batch before crediting any source, including the first.
function schemaReceipts(args, result) {
  if (args?.connectionId !== "demo-mysql" || ["connection", "connection_id", "source", "source_name", "table", "view"]
      .some(k => Object.hasOwn(args, k))) return null;
  const selectors = ["sourceName", "sources", "sourceNames", "source_names"].filter(k => Object.hasOwn(args, k));
  if (selectors.length !== 1) return null;
  const single = selectors[0] === "sourceName";
  const names = single ? [args.sourceName] : args[selectors[0]];
  if (!Array.isArray(names) || names.length < 1 || names.length > 4 ||
      new Set(names).size !== names.length || names.some(n => typeof n !== "string" || !n.trim())) return null;
  if (!single && (!Array.isArray(result) || result.length !== names.length)) return null;
  for (const [index, name] of names.entries()) {
    const block = single ? result : result[index];
    if (!single && (block?.type !== "text" || typeof block.text !== "string" || block.isError || block.error)) return null;
    if (single && Array.isArray(block) && (block[0]?.isError || block[0]?.error)) return null;
    const value = decode(single ? block : block.text);
    if (value?.sourceName !== name || value.isError || value.error ||
        (Object.hasOwn(value, "connectionId") && value.connectionId !== args.connectionId) ||
        typeof value.yaml !== "string" || !value.yaml.trim()) return null;
    try {
      const definition = parseYaml(value.yaml, { maxAliasCount: 0, strict: true, uniqueKeys: true });
      if (definition?.name !== name) return null;
    } catch {
      return null;
    }
  }
  return names;
}

// Keep every attempt, including failures. A later unpaired call, cross-connection
// result, or error must never fall back to an earlier matched result.
export function inspectReceipts(events) {
  const calls = new Map(), done = new Set(), queries = [], schemas = [];
  const invalid = reason => ({ queries, schemas, reason });
  for (const event of events) {
    if (!["tool", "tool_result"].includes(event.type)) continue;
    const id = event.hostToolId;
    if (!id) return invalid("missing_tool_id");
    if (event.type === "tool") {
      if (calls.has(id)) return invalid("duplicate_request");
      calls.set(id, event);
      continue;
    }
    if (done.has(id) || !calls.has(id)) return invalid("unpaired_receipt");
    done.add(id);
    const { name, input: args } = calls.get(id);
    const payload = decode(event.result);
    if (event.isError || payload?.isError || payload?.error) return invalid("tool_error");
    if (/^mcp__lucy__(?:data_query_run|lucy_query)$/.test(name)) {
      if (args?.connectionId !== "demo-mysql" || payload?.connectionId !== "demo-mysql" ||
          !Array.isArray(payload.rows)) return invalid("query_not_bound");
      queries.push({ args, payload, event });
    }
    if (/^mcp__lucy__(?:data_schema_get|lucy_read_source)$/.test(name)) {
      const verified = schemaReceipts(args, event.result);
      if (!verified) return invalid("unverified_schema");
      schemas.push(...verified);
    }
  }
  return invalid(calls.size === done.size ? null : "unpaired_request");
}

function supportsProfit(testCase, index) {
  return (testCase.id === "QB-FOLLOW-02" && index === 2) ||
    (testCase.id === "QB-FOLLOW-03" && (index === 1 || index === 2));
}

function hasProfit(table) {
  return Array.isArray(table?.headers) && table.headers.includes("total_profit");
}

export function checkQuery({ args, payload }, truth, testCase, turnIndex, { scopedMargin = false } = {}) {
  if (hasProfit(payload)) {
    if (!supportsProfit(testCase, turnIndex)) return "unverified_measure";
    truth = demoTurnTruth(testCase.oracle.ref, turnIndex, true);
    if (scopedMargin && testCase.id === "QB-FOLLOW-02" && turnIndex === 2) {
      truth = truth.map(row => Object.fromEntries(Object.entries(row).filter(([k]) => payload.headers.includes(k))));
    }
  }
  if (args.segments != null && (!Array.isArray(args.segments) || args.segments.length > 1 ||
      args.segments.some(v => v !== "superstore_orders.active_rows"))) return "unverified_segment";
  if (!Array.isArray(args.measures) || !Array.isArray(args.dimensions ?? [])) return "invalid_query";
  const fields = new Set(args.measures);
  const required = Object.keys(truth[0]).filter(k => ["order_count", "total_sales", "profit_margin", "total_profit"].includes(k));
  if (!required.every(k => fields.has("superstore_orders." + k)) ||
      fields.size !== args.measures.length ||
      [...fields].some(k => ![...required, "order_count"].some(m => k === "superstore_orders." + m))) {
    return "unverified_measure";
  }
  const month = testCase.id === "QB-FOLLOW-01" ? (turnIndex === 0 ? 11 : 12) :
    testCase.id === "QB-FOLLOW-02" ? 11 : null;
  // Match the server's single serialized JSON envelope. Never double decode.
  let filters = args.filters ?? [];
  if (typeof filters === "string" && filters.trimStart().startsWith("[")) {
    try { filters = JSON.parse(filters); } catch { return "unverified_window"; }
  }
  if (args.where != null || !Array.isArray(filters) || filters.length !== (month ? 2 : 0)) return "unverified_window";
  if (month) {
    const has = (op, value) => filters.some(f =>
      f?.field === "superstore_orders.order_date" && f.op === op && f.value === value);
    if (!has("gte", "2025-" + month + "-01") ||
        !has("lt", month === 11 ? "2025-12-01" : "2026-01-01")) return "unverified_window";
  }
  const dims = { region: "superstore_orders.region", returned: "superstore_returns.returned",
    regional_manager: "superstore_people.regional_manager" };
  const keys = Object.keys(dims).filter(k => Object.hasOwn(truth[0], k));
  const dimensions = (args.dimensions ?? []).map(d => d?.field);
  if (keys.includes("region") && dimensions[0] !== dims.region) return "unverified_dimension";
  if (dimensions.length !== keys.length || keys.some(k => !dimensions.includes(dims[k]))) return "unverified_dimension";
  return matches(payload, truth, ["order_count"]) ? null : "incorrect_tool_result";
}

export function firstVerifiedQuery({ testCase, turnIndex, events, event }) {
  let truth;
  try { truth = fact(testCase, turnIndex); } catch { return false; }
  if (!Array.isArray(truth)) return false;
  const evidence = inspectReceipts(events);
  return !evidence.reason && evidence.queries.some(q =>
    q.event === event && !checkQuery(q, truth, testCase, turnIndex));
}


// Accumulate only verified prior turns, keyed by attempt rather than user/session.
// Never infer query correctness from an answer, or vice versa.
export function createDemoAgentJudge() {
  const progress = new Map();
  return ({ testCase, turnIndex, attemptId, events, sameHostSession, hostOk, finalAnswer }) => {
    if (hostOk === false) return missing("host_failed");
    if (!attemptId || !sameHostSession) return missing("missing_or_changed_session");
    const key = JSON.stringify([attemptId, testCase.id]);
    const priorValid = (progress.get(key) ?? 0) === turnIndex;
    let truth;
    try { truth = fact(testCase, turnIndex); }
    catch { return missing("independent_truth_unavailable"); }
    if (!truth) return missing("unsupported_turn");
    // A completed first turn with no Lucy call cannot be a successful
    // answer on these legal paths, even if it declares itself unavailable.
    if (turnIndex === 0 && hostOk === true && events.every(e => e.type !== "tool") &&
        typeof finalAnswer === "string" && finalAnswer.trim()) return wrong("no_tool_on_legal_path");
    const answer = decode(finalAnswer);
    if (!answer) return missing("unstructured_answer");
    const { queries, schemas, reason } = inspectReceipts(events);
    if (reason) return missing(reason);
    if (!turnIndex && !schemas.includes("superstore_orders")) return missing("no_source_receipt");
    if (answer.unavailable) return wrong("no_answer_on_legal_path");
    if (!Array.isArray(truth)) {
      // Both months must already have matched the independent fixture in this session.
      const numeric = v => typeof v === "number" && Number.isFinite(v);
      if (Object.keys(answer).length !== 3 || !Object.keys(truth).every(k => numeric(answer[k]))) {
        return missing("comparison_shape");
      }
      if (answer.previous !== truth.previous || answer.current !== truth.current ||
          Math.abs(answer.changeRatio - truth.changeRatio) > 0.00005) return wrong("incorrect_comparison");
      if (!priorValid) return missing("previous_turn_unverified");
    } else {
      if (!queries.length) return missing("no_query_receipt");
      if (testCase.id === "QB-FOLLOW-03" && turnIndex > 0 && Array.isArray(answer.rows) &&
          answer.rows.length < truth.length && queries.every(q => q.payload.rows.length < truth.length)) {
        return wrong("incomplete_join_groups");
      }
      const error = checkQuery(queries.at(-1), truth, testCase, turnIndex);
      if (error) return error === "incorrect_tool_result" ? wrong(error) : missing(error);
      if (hasProfit(answer)) {
        if (!supportsProfit(testCase, turnIndex) || !hasProfit(queries.at(-1).payload)) return missing("unverified_measure");
        truth = demoTurnTruth(testCase.oracle.ref, turnIndex, true);
      }
      if (!matches({ ...answer, connectionId: "demo-mysql" }, truth) ||
          Object.keys(answer).some(k => !["headers", "rows"].includes(k))) return wrong("incorrect_final_answer");
      if (!priorValid) return missing("previous_turn_unverified");
    }
    progress.set(key, turnIndex + 1);
    return ok;
  };
}
