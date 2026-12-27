// One Claude-compatible stream-json turn, with --strict-mcp-config pointing
// only at Lucy. Never infer provenance from model output, timing or a tool
// name alone. The caller still verifies the host, session, rows and answer.
import { isDeepStrictEqual } from "node:util";

export function isLucyQuery(name) {
  return name === "mcp__lucy__data_query_run" || name === "mcp__lucy__lucy_query";
}

function toolKind(name) {
  if (isLucyQuery(name)) return "query";
  if (name === "DeferredToolPlaceholder") return "placeholder";
  if (typeof name !== "string" || !name.trim()) return "unknown";
  return /^mcp__lucy__[a-z][a-z0-9_]*$/.test(name) ? "lucy" : "external";
}

const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const validId = value => typeof value === "string" && !!value.trim();
const connectionKeys = ["connectionId", "connection_id"];
const queryAliases = [["source", "sourceName", "source_name"],
  ["order_by", "orderBy"], ["follow_up", "followUp"]];

function conflicting(object, keys) {
  const values = keys.filter(k => Object.hasOwn(object, k)).map(k => object[k]);
  return values.some(value => !isDeepStrictEqual(value, values[0]));
}

function checkSource(object, connectionId) {
  if (conflicting(object, connectionKeys)) return "connection_alias_conflict";
  if (connectionKeys.some(k => Object.hasOwn(object, k) && object[k] !== connectionId)) return "foreign_connection";
  return null;
}

function failed(object) {
  return object.is_error === true || object.isError === true || object.ok === false ||
    object.success === false || !!object.error || object.status === "error" || object.status === "failed";
}

function errorClass(kind, content) {
  if (kind !== "query") return "other_tool";
  const text = JSON.stringify(content ?? "");
  if (/字段与度量须带来源前缀/.test(text)) return "unqualified";
  if (/activated definition/.test(text)) return "generation";
  if (/参数合同/.test(text)) return "input";
  return "other_query";
}

// Only explicit result carriers can contain query evidence. In particular,
// do not descend into rows, source descriptions, arbitrary metadata or prose.
function readResult(block, connectionId, query, companion) {
  let invalid = null;
  let error = false;
  let data = null;
  const visit = (value, depth) => {
    if (depth > 6) { invalid = "invalid_result"; return; }
    if (typeof value === "string") {
      if (/^\s*<tool_use_error>/.test(value)) error = true;
      try { value = JSON.parse(value); } catch { return; }
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    if (!record(value)) return;
    invalid ??= checkSource(value, connectionId);
    if (conflicting(value, ["is_error", "isError"]) ||
        ["is_error", "isError"].some(k => Object.hasOwn(value, k) && typeof value[k] !== "boolean")) {
      invalid = "invalid_error_flag";
    }
    if (failed(value)) error = true;
    if (query && Object.hasOwn(value, "rows")) {
      if (!connectionKeys.some(k => value[k] === connectionId)) {
        invalid ??= "missing_connection";
      } else if (!Array.isArray(value.rows) || !Array.isArray(value.headers)) {
        invalid ??= "invalid_result";
      } else {
        const packet = { ...value, connectionId };
        delete packet.connection_id;
        if (data && !isDeepStrictEqual(data, packet)) invalid ??= "conflicting_results";
        data = packet;
      }
    }
    // Rows and schema payloads are business data. Only unwrap protocol
    // envelopes or direct query packets, never arbitrary data/content fields.
    if (Object.hasOwn(value, "rows")) return;
    if (value.type === "text" || (typeof value.text === "string" && Object.keys(value).length === 1)) {
      visit(value.text, depth + 1);
    }
    if (value.type === "tool_result" || (Array.isArray(value.content) && value.content.some(item => item?.type === "text"))) {
      visit(value.content, depth + 1);
    }
    if (value.structuredContent != null) visit(value.structuredContent, depth + 1);
    if (query && record(value.data) && Object.hasOwn(value.data, "rows")) visit(value.data, depth + 1);
    if (value.jsonrpc === "2.0" && record(value.result)) visit(value.result, depth + 1);
  };
  visit(block, 0);
  // Some hosts mirror the same MCP receipt outside the user content. It can
  // contradict the paired block, but must never supply missing evidence.
  const pairedData = data;
  if (companion != null) visit(companion, 0);
  if (query && !error && !pairedData) invalid ??= "missing_query_payload";
  return { invalid, error, data: pairedData };
}

/**
 * Observe newline-delimited host events for ONE turn. Call finish() once the
 * stream is drained. Only queries contains raw data and must remain in memory.
 * ok is a provenance gate, not an answer verdict. A same-session calculation
 * can legitimately have no calls. Enforce required queries in the case oracle.
 */
export function createHostToolProof({ connectionId } = {}) {
  if (!validId(connectionId)) throw new TypeError("an expected connectionId is required");
  const calls = new Map();
  const partials = new Map();
  const receipts = [];
  const issues = new Set();
  const queries = [];
  const errors = [];
  let queryCount = 0;
  let hostError = false;
  let finished = null;

  function reject(tool, reason, status = "unverified") {
    receipts.push({ tool, status, reason });
    issues.add(reason);
  }

  function call(block) {
    const { id, name, input } = block;
    const tool = toolKind(name);
    if (!validId(id)) return reject(tool, "invalid_call_id");
    if (calls.has(id)) return reject(tool, "duplicate_call");
    if (partials.has(id) && partials.get(id) !== name) issues.add("conflicting_call");
    partials.delete(id);
    const entry = { tool, input, name, paired: false, invalid: null };
    calls.set(id, entry);
    if (tool === "query") queryCount++;
    if (tool === "unknown") issues.add("unknown_tool");
    if (tool === "external") issues.add("external_tool");
    if (tool === "lucy" || tool === "query") {
      entry.invalid = record(input) ? checkSource(input, connectionId) : "invalid_input";
      if (!entry.invalid && tool === "query" && queryAliases.some(keys => conflicting(input, keys))) {
        entry.invalid = "query_alias_conflict";
      }
      if (entry.invalid) issues.add(entry.invalid);
    }
  }

  function result(block, companion) {
    const entry = calls.get(block.tool_use_id);
    if (!entry) return reject("unknown", "unpaired_result");
    const { tool, input, name } = entry;
    if (entry.paired) return reject(tool, "duplicate_result");
    entry.paired = true;
    if ((block.name != null && block.name !== name) || conflicting(block, ["tool_use_id", "toolUseId"])) {
      return reject(tool, "conflicting_result_identity");
    }
    if (entry.invalid) return reject(tool, entry.invalid);
    if (tool === "external") return reject(tool, "external_tool", "external");
    if (tool === "unknown") return reject(tool, "unknown_tool");
    // A name or a generic error alone never proves the host skipped dispatch.
    if (tool === "placeholder") return reject(tool, "placeholder_execution_unverified");
    const { invalid, error, data } = readResult(block, connectionId, tool === "query", companion);
    if (invalid) return reject(tool, invalid);
    if (error) {
      const reason = errorClass(tool, block.content);
      errors.push(reason);
      receipts.push({ tool, status: "tool_error", reason });
      return;
    }
    if (tool === "query") queries.push({ input, data });
    receipts.push({ tool, status: "verified", reason: null });
  }

  function observe(line) {
    if (finished) throw new Error("host proof already sealed");
    if (typeof line === "string" && !line.trim()) return;
    let event;
    try { event = JSON.parse(line); } catch { issues.add("malformed_event"); return; }
    if (!record(event) || !validId(event.type)) { issues.add("malformed_event"); return; }
    if (event.type === "error" || (event.type === "assistant" && event.error) ||
        (event.type === "result" && (failed(event) || event.api_error_status >= 400 ||
          (event.subtype != null && event.subtype !== "success")))) hostError = true;
    if (event.type === "stream_event" && event.event?.type === "content_block_start") {
      const block = event.event.content_block;
      if (block?.type === "tool_use") {
        if (!validId(block.id) || partials.has(block.id) || calls.has(block.id)) issues.add("invalid_partial_call");
        else partials.set(block.id, block.name);
      }
    }
    const blocks = event.message?.content;
    if (!Array.isArray(blocks)) {
      if (event.tool_use_result != null) issues.add("unpaired_result");
      return;
    }
    const results = blocks.filter(block => block?.type === "tool_result");
    if (event.tool_use_result != null && results.length !== 1) issues.add("ambiguous_companion");
    for (const block of blocks) {
      if (block?.type === "tool_use" && event.type === "assistant") call(block);
      else if (block?.type === "tool_result" && event.type === "user") result(block, event.tool_use_result);
      else if (block?.type === "tool_use" || block?.type === "tool_result") issues.add("unexpected_tool_role");
      else if (typeof block?.type === "string" && block.type.endsWith("_tool_use")) reject("external", "external_tool", "external");
    }
  }

  function finish() {
    if (finished) return finished;
    for (const name of partials.values()) reject(toolKind(name), "incomplete_call", "missing_result");
    for (const { paired, tool } of calls.values()) {
      if (!paired) reject(tool, "missing_result", "missing_result");
    }
    const sourceVerified = issues.size === 0;
    finished = {
      ok: sourceVerified && errors.length === 0 && !hostError,
      reason: issues.values().next().value ?? (errors.length ? "lucy_tool_error" : hostError ? "host_error" : null),
      sourceVerified, hostError, issues: [...issues], receipts, queryCount, queries: sourceVerified ? queries : [],
      errors, toolErrorCount: errors.length, unexecutedCount: 0
    };
    return finished;
  }

  return { observe, finish };
}

// Apply after the answer check. This gate can veto success but can never
// manufacture an answer, upgrade a verdict or substitute for an SQL oracle.
export function gateHostTurn(proof, answer, turnIndex) {
  const { queries, ...receipt } = proof;
  const summary = { ...receipt, verifiedQueries: queries.length, answerVerdict: answer?.verdict ?? "unknown" };
  const reject = (verdict, reason) => ({
    verdict: answer?.verdict === "wrong" ? "wrong" : verdict, reason, summary
  });
  if (proof.toolErrorCount) return reject("wrong", "lucy_tool_error");
  if (!proof.ok) {
    const wrong = proof.issues.some(code => ["foreign_connection", "external_tool"].includes(code));
    return reject(wrong ? "wrong" : "unknown", proof.reason);
  }
  if (turnIndex === 0 && !queries.length) return reject("unknown", "missing_initial_query");
  return { verdict: answer?.verdict ?? "unknown", reason: answer?.reason ?? null, summary };
}
