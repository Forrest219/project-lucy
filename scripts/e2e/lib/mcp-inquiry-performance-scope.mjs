// REQ-0349. Only a versioned PR run can use these decisions for its live gate.
import assert from "node:assert/strict";
import { fact, inspectReceipts, checkQuery } from "./mcp-inquiry-performance-agent-oracle.mjs";
import { demoBreakdown } from "./mcp-inquiry-performance-demo-oracle.mjs";

const firstVersion = "uat-scope-v1";
export const scopeVersion = "uat-scope-v2";
export function checkVersion(version, traces) {
  assert(version === undefined || version === firstVersion || version === scopeVersion);
  for (const t of traces) {
    assert.equal(Object.hasOwn(t.verdict, "axes"), version !== undefined);
    for (const e of t.events ?? [])
      if (e.type === "discovery") {
        assert.equal(Object.hasOwn(e, "listed"), version === scopeVersion);
      }
  }
  return version !== undefined;
}

const required = ["data_catalog_list", "data_schema_get", "data_query_run"].map((n) => "mcp__lucy__" + n);
function listError(events, calls, version) {
  if (version === firstVersion)
    return calls.some((c) => !required.includes(c.name)) ? "unverified_tool" : null;
  const snapshots = events.filter((e) => e.type === "discovery");
  const snapshot = snapshots[0];
  const names = snapshot?.listed;
  if (
    snapshots.length !== 1 ||
    !Array.isArray(names) ||
    names.length !== snapshot.count ||
    new Set(names).size !== names.length ||
    !required.every((n) => names.includes(n)) ||
    names.some((n) => typeof n !== "string" || !/^mcp__lucy__[a-zA-Z0-9_.-]+$/.test(n))
  )
    return "inventory_unverified";
  // A listed auxiliary operation cannot substitute for a verified query or definition.
  return calls.some((c) => !names.includes(c.name)) ? "unverified_tool" : null;
}

// Display policy is for declared display contracts only. No fallback from raw JSON.
function decimal(value) {
  if (!["string", "number"].includes(typeof value)) return null;
  const match = /^(-?)(\d{1,32})(?:\.(\d{1,32}))?$/.exec(String(value));
  if (!match) return null;
  const fraction = match[3] ?? "";
  return [BigInt(match[1] + match[2] + fraction), 10n ** BigInt(fraction.length)];
}

export function displayMatches(text, reference, { unit, digits, mode }) {
  const rules = new Map([
    ["yuan", ["", 1n, 1n]],
    ["wan", ["万", 1n, 10000n]],
    ["percent", ["%", 100n, 1n]],
  ]);
  const ref = decimal(reference);
  if (
    !ref ||
    !rules.has(unit) ||
    !Number.isInteger(digits) ||
    digits < 0 ||
    digits > 12 ||
    !["half-up", "truncate"].includes(mode) ||
    typeof text !== "string"
  )
    return false;
  const [suffix, mul, div] = rules.get(unit);
  if (!text.endsWith(suffix)) return false;
  const actual = decimal(text.slice(0, text.length - suffix.length));
  const scale = 10n ** BigInt(digits);
  if (!actual || actual[1] !== scale) return false;
  const n = ref[0] * scale * mul,
    d = ref[1] * div;
  const magnitude = n < 0n ? -n : n;
  const rounded = magnitude / d + (mode === "half-up" && 2n * (magnitude % d) >= d ? 1n : 0n);
  return actual[0] === (n < 0n ? -rounded : rounded);
}

const pass = "PASS",
  fail = "FAIL",
  blocked = "BLOCKED";
function equal(key, actual, expected) {
  if (!Number.isFinite(expected)) return false;
  const a = decimal(actual);
  if (!a) return false;
  const tolerance = key === "profit_margin" ? 1e-8 : key === "changeRatio" ? 0.00005 : 0;
  if (tolerance) return Math.abs(Number(actual) - expected) <= tolerance;
  const b = decimal(expected);
  return !!b && a[0] * b[1] === b[0] * a[1];
}
const marginTurn = (tc, i) => tc.id === "QB-FOLLOW-02" && i === 2;
function month(tc, i) {
  if (tc.id === "QB-FOLLOW-02") return "2025-11";
  if (tc.id === "QB-FOLLOW-01") return i === 0 ? "2025-11" : "2025-12";
  return null;
}
const dimensions = ["region", "returned", "regional_manager"];
const measures = ["total_sales", "order_count", "total_profit", "profit_margin"];
const invalid = { numbers: blocked, semantics: blocked, reason: "unstructured_answer" };

// Do not stop measuring the answer when its request or its predecessor failed.
function scoreTable(answer, truth, tc, i) {
  const h = answer?.headers,
    rows = answer?.rows;
  if (
    !Array.isArray(h) ||
    !Array.isArray(rows) ||
    !h.length ||
    !rows.length ||
    h.some((k) => typeof k !== "string" || !k.trim()) ||
    new Set(h).size !== h.length ||
    rows.some((r) => !Array.isArray(r) || r.length !== h.length)
  )
    return invalid;
  const dims = dimensions.filter((k) => h.includes(k));
  const metrics = measures.filter((k) => h.includes(k));
  const required = Object.keys(truth[0]).filter((k) => !(marginTurn(tc, i) && k === "total_sales"));
  const expected = demoBreakdown(month(tc, i), dims);
  const seen = new Set();
  let missing = false,
    mismatch = false,
    duplicate = false;
  for (const row of rows) {
    const key = JSON.stringify(dims.map((k) => row[h.indexOf(k)]));
    if (seen.has(key)) duplicate = true;
    seen.add(key);
    const ref = expected.get(key);
    if (!ref) {
      missing = true;
      continue;
    }
    for (const k of metrics) if (!equal(k, row[h.indexOf(k)], ref[k])) mismatch = true;
  }
  const numbers = mismatch ? fail : missing || !metrics.length ? blocked : pass;
  const complete =
    required.every((k) => h.includes(k)) &&
    !duplicate &&
    !missing &&
    dims.every((k) => Object.hasOwn(truth[0], k)) &&
    rows.length === truth.length &&
    seen.size === expected.size;
  const reason = !complete
    ? tc.id === "QB-FOLLOW-03" && i > 0
      ? "incomplete_join_groups"
      : "incomplete_business_result"
    : mismatch
      ? "incorrect_final_answer"
      : null;
  return { numbers, semantics: complete ? pass : fail, reason };
}

function parseAnswer(text) {
  // Preserve the earlier single JSON fence normalization. Never strip trailing commentary.
  const source = text.trim().replace(/^\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60$/i, "$1");
  // Each JSON object member contributes one unquoted colon. JSON.parse alone
  // silently discards earlier values of a duplicate (including escaped names).
  let keys = 0;
  const answer = JSON.parse(source, (_, v) => {
    if (v && typeof v === "object" && !Array.isArray(v)) keys += Object.keys(v).length;
    return v;
  });
  const members = source.replace(/"(?:[^"\\]|\\.)*"/g, "").split(":").length - 1;
  if (keys !== members) throw new Error("duplicate member");
  return answer;
}
function scoreAnswer(text, truth, tc, i) {
  let answer;
  try {
    answer = parseAnswer(text);
  } catch {
    return { ...invalid, format: fail };
  }
  if (!answer || typeof answer !== "object" || Array.isArray(answer)) return { ...invalid, format: fail };
  if (answer.unavailable)
    return { numbers: blocked, semantics: fail, format: blocked, reason: "no_answer_on_legal_path" };
  if (!Array.isArray(truth)) {
    const keys = Object.keys(truth);
    const complete = keys.every((k) => Object.hasOwn(answer, k));
    const valid =
      complete && keys.every((k) => typeof answer[k] === "number" && equal(k, answer[k], truth[k]));
    return {
      numbers: !complete ? blocked : valid ? pass : fail,
      semantics: complete ? pass : fail,
      format: complete && Object.keys(answer).length === 3 ? pass : fail,
      reason: valid ? null : "incorrect_comparison",
    };
  }
  const extraProfit = marginTurn(tc, i) || (tc.id === "QB-FOLLOW-03" && i > 0);
  const format =
    Object.keys(answer).length === 2 &&
    Array.isArray(answer.headers) &&
    answer.headers.length > 0 &&
    new Set(answer.headers).size === answer.headers.length &&
    Array.isArray(answer.rows) &&
    answer.rows.every((r) => Array.isArray(r) && r.length === answer.headers.length) &&
    answer.headers.every(
      (k) => typeof k === "string" && (Object.hasOwn(truth[0], k) || (extraProfit && k === "total_profit")),
    )
      ? pass
      : fail;
  return { ...scoreTable(answer, truth, tc, i), format };
}

function receiptError(q) {
  const raw = Array.isArray(q.event.result) ? q.event.result[0]?.text : q.event.result;
  if (typeof raw === "string") {
    try {
      parseAnswer(raw);
    } catch {
      return "query_not_bound";
    }
  }
  const { headers, rows } = q.payload;
  if (
    !Array.isArray(headers) ||
    !headers.length ||
    headers.some((k) => typeof k !== "string" || !k.trim()) ||
    new Set(headers).size !== headers.length ||
    rows.some((r) => !Array.isArray(r) || r.length !== headers.length)
  )
    return "query_not_bound";
  return null;
}

function queryError(q, tc, i) {
  if (receiptError(q)) return "query_not_bound";
  let truth = fact(tc, i);
  if (!Array.isArray(truth)) return "unexpected_query";
  const h = q.payload?.headers;
  if (!Array.isArray(h)) return "unverified_measure";
  // A verified predefined regional rate needs no duplicate display of its denominator.
  if (
    marginTurn(tc, i) &&
    !h.includes("profit_margin") &&
    !(h.includes("total_sales") && h.includes("total_profit"))
  )
    return "unverified_measure";
  if (marginTurn(tc, i) && !h.includes("total_sales")) {
    truth = truth.map(({ region, profit_margin }) => ({ region, profit_margin }));
  }
  const ratioParts =
    marginTurn(tc, i) &&
    h.includes("total_sales") &&
    h.includes("total_profit") &&
    !h.includes("profit_margin");
  if (ratioParts) truth = truth.map(({ region, total_sales }) => ({ region, total_sales }));
  const error = checkQuery(q, truth, tc, i, { scopedMargin: marginTurn(tc, i) });
  if (error) return error;
  const { numbers, semantics } = scoreTable(q.payload, truth, tc, i);
  return numbers === pass && semantics === pass ? null : "incorrect_tool_result";
}

export function scopedFirstQuery({ testCase, turnIndex, event, events }) {
  const evidence = inspectReceipts(events);
  return (
    !evidence.reason &&
    !evidence.queries.some(receiptError) &&
    evidence.queries.some((q) => q.event === event && !queryError(q, testCase, turnIndex))
  );
}

function evidenceError(input, truth, version) {
  const { events, testCase, turnIndex, finalAnswer } = input;
  if (!input.ready) return "discovery_unverified";
  if (!input.hostOk) return "host_failed";
  if (!input.sameHostSession || !input.attemptId) return "missing_or_changed_session";
  const calls = events.filter((e) => e.type === "tool");
  const inventory = listError(events, calls, version);
  if (inventory) return inventory;
  if (!turnIndex && !calls.length) return "no_tool_on_legal_path";
  const { reason, queries, schemas } = inspectReceipts(events);
  if (reason) return reason;
  if (queries.some(receiptError)) return "query_not_bound";
  if (!turnIndex && !schemas.includes("superstore_orders")) return "no_source_receipt";
  if (!Array.isArray(truth)) return queries.length ? "unexpected_query" : null;
  const q = queries.at(-1);
  if (!q) return "no_query_receipt";
  // Earlier exploratory grains need not match the task. A contradictory
  // receipt for the very same query remains an observed error after recovery.
  for (const earlier of queries.slice(0, -1)) {
    if (queryError(earlier, testCase, turnIndex) === "incorrect_tool_result") return "incorrect_tool_result";
  }
  const issue = queryError(q, testCase, turnIndex);
  if (issue) return issue;
  let h;
  try {
    h = parseAnswer(finalAnswer)?.headers;
  } catch {
    return null;
  }
  const derived =
    marginTurn(testCase, turnIndex) &&
    ["total_sales", "total_profit"].every((k) => q.payload.headers.includes(k));
  if (
    Array.isArray(h) &&
    h.some(
      (k) => measures.includes(k) && !q.payload.headers.includes(k) && !(derived && k === "profit_margin"),
    )
  )
    return "unverified_measure";
  return null;
}

function performanceStatus(input, truth) {
  const { duration, answerMs, startedAt, events } = input;
  if (duration > 120000) return fail;
  if (
    !input.ready ||
    !input.hostOk ||
    !input.sameHostSession ||
    ![duration, answerMs, startedAt].every(Number.isFinite) ||
    answerMs < 0 ||
    answerMs > duration
  )
    return blocked;
  if (!Array.isArray(truth)) return pass; // Only the calculation turn needs no new result.
  const evidence = inspectReceipts(events);
  if (evidence.reason || evidence.queries.some(receiptError)) return blocked;
  const first = evidence.queries.find((q) => !queryError(q, input.testCase, input.turnIndex));
  const latency = first?.event.atMs - startedAt;
  return Number.isFinite(latency) && latency >= 0 && latency <= answerMs ? pass : blocked;
}

export function createScopedJudge(version = scopeVersion) {
  assert(version === scopeVersion || version === firstVersion);
  const progress = new Map();
  return (input) => {
    const { testCase, turnIndex: i } = input;
    const key = JSON.stringify([testCase.id, input.attemptId]);
    const prior = (progress.get(key) ?? 0) === i;
    const truth = fact(testCase, i);
    assert(truth, "unknown PR task");
    const a = scoreAnswer(input.finalAnswer, truth, testCase, i);
    const error = evidenceError(input, truth, version);
    const toolFault = [
      "tool_error",
      "no_tool_on_legal_path",
      "incorrect_tool_result",
      "unverified_tool",
    ].includes(error);
    const tools = !error ? pass : toolFault ? fail : blocked;
    const performance = performanceStatus(input, truth);
    const axes = { numbers: a.numbers, semantics: a.semantics, tools, performance, format: a.format, prior };
    const reason =
      error ||
      a.reason ||
      (a.format !== pass
        ? "output_contract"
        : !prior
          ? "previous_turn_unverified"
          : performance !== pass
            ? "turn_clock"
            : null);
    if (reason) {
      const wrong = [a.numbers, a.semantics, tools, performance, a.format].includes(fail);
      return { verdict: wrong ? "wrong" : "unknown", reason, axes };
    }
    assert([a.numbers, a.semantics, tools, performance, a.format].every((v) => v === pass) && prior);
    progress.set(key, i + 1);
    return { verdict: "correct", reason: "independent_tool_and_answer_match", axes };
  };
}
