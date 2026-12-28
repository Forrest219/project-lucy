import assert from "node:assert/strict";
import test from "node:test";
import { loadQuestionBank, parseCli } from "../run-mcp-inquiry-performance.mjs";
import { demoTurnTruth, followControl } from "../lib/mcp-inquiry-performance-demo-oracle.mjs";

const { cases } = loadQuestionBank(parseCli(["--trigger", "pr"]).options.questionBankPath);
const table = (rows) => ({ headers: Object.keys(rows[0]), rows: rows.map((row) => Object.values(row)) });

function inputs(id) {
  const testCase = cases.find((c) => c.id === id);
  const control = followControl(testCase.mcpControls[0], testCase.oracle, testCase.turns);
  return testCase.turns.map((_, turnIndex) => {
    const truth =
      id === "QB-BIZ-01" ? [testCase.oracle.expect] : demoTurnTruth(testCase.oracle.ref, turnIndex);
    const answer = Array.isArray(truth) ? table(truth) : truth;
    const input = structuredClone(control.query.steps?.[turnIndex] ?? control.query);
    return {
      testCase,
      attemptId: "A",
      turnIndex,
      sameHostSession: true,
      finalAnswer: JSON.stringify(answer),
      events: Array.isArray(truth)
        ? [
            { type: "tool", name: "mcp__lucy__data_query_run", hostToolId: "one", input },
            {
              type: "tool_result",
              hostToolId: "one",
              result: [{ type: "text", text: JSON.stringify({ ...answer, connectionId: "demo-mysql" }) }],
            },
            ...(turnIndex
              ? []
              : [
                  {
                    type: "tool",
                    name: "mcp__lucy__data_schema_get",
                    hostToolId: "schema",
                    input: { connectionId: "demo-mysql", sourceName: "superstore_orders" },
                  },
                  {
                    type: "tool_result",
                    hostToolId: "schema",
                    result: { sourceName: "superstore_orders", yaml: "name: superstore_orders" },
                  },
                ]),
          ]
        : [],
    };
  });
}

import {
  createScopedJudge,
  scopedFirstQuery,
  displayMatches,
  scopeVersion,
  checkVersion,
} from "../lib/mcp-inquiry-performance-scope.mjs";
const snapshot = (extra = []) => ({
  type: "discovery",
  count: 3 + extra.length,
  listed: ["data_catalog_list", "data_schema_get", "data_query_run", ...extra].map((n) => "mcp__lucy__" + n),
});
const run = (rows) => {
  const judge = createScopedJudge();
  return rows.map((r) =>
    judge({
      ...r,
      ready: true,
      hostOk: true,
      duration: 100,
      startedAt: 0,
      answerMs: 90,
      events: [snapshot(), ...r.events].map((e, i) => ({ ...e, atMs: i + 10 })),
    }),
  );
};
function margin() {
  const rows = inputs("QB-FOLLOW-02"),
    r = rows[2];
  const a = JSON.parse(r.finalAnswer);
  const slim = { headers: ["region", "profit_margin"], rows: a.rows.map(([key, , ratio]) => [key, ratio]) };
  r.events[0].input.measures = ["superstore_orders.profit_margin"];
  r.events[1].result = JSON.stringify({ ...slim, connectionId: "demo-mysql" });
  r.finalAnswer = JSON.stringify(slim);
  return rows;
}
test("signed half, percent conversion, truncation and units are fixed before scoring", () => {
  const policy = { unit: "percent", digits: 1, mode: "half-up" };
  assert(displayMatches("-12.3%", "-0.1225", policy));
  assert(!displayMatches("-12.2%", "-0.1225", policy));
  assert(displayMatches("-12.2%", "-0.1225", { ...policy, mode: "truncate" }));
  assert(!displayMatches("12.3", "0.1225", policy));
  assert(!displayMatches("12.30%", "0.1225", policy));
  assert(displayMatches("1.01", "1.005", { unit: "yuan", digits: 2, mode: "half-up" }));
  assert(displayMatches("1.5万", "14500", { unit: "wan", digits: 1, mode: "half-up" }));
  assert(!displayMatches("Infinity", "1.005", policy));
});
test("version cannot be missing on a scoped trace, forged or mixed with earlier verdicts", () => {
  assert.equal(checkVersion(undefined, [{ verdict: {} }]), false);
  assert.throws(() => checkVersion(undefined, [{ verdict: { axes: {} } }]));
  assert.throws(() => checkVersion("stale", []));
  assert.throws(() => checkVersion(scopeVersion, [{ verdict: {} }]));
});
test("profit rate alone is a verified tool result and a complete answer", () => {
  const rows = margin();
  assert(scopedFirstQuery({ ...rows[2], event: rows[2].events[1] }));
  assert.deepEqual(
    run(rows).map((v) => v.verdict),
    ["correct", "correct", "correct"],
  );
  assert.equal(run(inputs("QB-FOLLOW-02"))[2].verdict, "correct");
});
test("no credit for a false optional amount, wrong rate, missing group or duplicate", () => {
  for (const mutate of [
    (a) => (a.rows[0][1] += 1),
    (a) => (a.rows[0][2] += 0.00004),
    (a) => a.rows.pop(),
    (a) => (a.rows[0] = a.rows[1]),
    (a) => (a.rows[1][2] = null),
  ]) {
    const rows = inputs("QB-FOLLOW-02"),
      r = rows[2],
      a = JSON.parse(r.finalAnswer);
    mutate(a);
    r.finalAnswer = JSON.stringify(a);
    assert.notEqual(run(rows)[2].verdict, "correct");
  }
});
test("metadata or a tool failure cannot turn a matching amount into a numeric error", () => {
  const rows = inputs("QB-BIZ-01"),
    r = rows[0];
  r.finalAnswer = JSON.stringify({ ...JSON.parse(r.finalAnswer), note: "extra" });
  const v = run(rows)[0];
  assert.equal(v.axes.numbers, "PASS");
  assert.equal(v.reason, "output_contract");
  r.events[1].isError = true;
  const err = run(rows)[0];
  assert.equal(err.axes.numbers, "PASS");
  assert.notEqual(err.axes.tools, "PASS");
});
test("partial join, correct figures and missing receipt are independent", () => {
  const rows = inputs("QB-FOLLOW-03"),
    r = rows[1],
    a = JSON.parse(r.finalAnswer);
  a.rows = a.rows.filter((row) => row[1] !== null);
  r.finalAnswer = JSON.stringify(a);
  r.events = [];
  const v = run(rows)[1];
  assert.equal(v.axes.numbers, "PASS");
  assert.equal(v.axes.semantics, "FAIL");
  assert.equal(v.axes.tools, "BLOCKED");
  assert.notEqual(v.verdict, "correct");
});
test("unchanged coverage, time and prerequisites", () => {
  const rows = inputs("QB-FOLLOW-01");
  assert(run(rows).every((v) => v.verdict === "correct"));
  rows[0].events = [];
  const res = run(rows);
  assert.equal(res[0].axes.numbers, "PASS");
  assert.equal(res[0].axes.tools, "FAIL");
  assert.notEqual(res[2].verdict, "correct");
  const v = createScopedJudge()({ ...inputs("QB-BIZ-01")[0], hostOk: true, ready: true, duration: 120001 });
  assert.equal(v.axes.performance, "FAIL");
  assert.notEqual(v.verdict, "correct");
});

test("verified same-window numerator and denominator support a derived rate", () => {
  const rows = margin(),
    r = rows[2];
  const ref = demoTurnTruth(r.testCase.oracle.ref, 2, true);
  const data = table(
    ref.map(({ region, total_sales, total_profit }) => ({ region, total_sales, total_profit })),
  );
  r.events[0].input.measures = ["superstore_orders.total_profit", "superstore_orders.total_sales"];
  const set = () => {
    r.events[1].result = JSON.stringify({ ...data, connectionId: "demo-mysql" });
  };
  set();
  assert.equal(run(rows)[2].verdict, "correct");
  assert(scopedFirstQuery({ ...r, event: r.events[1] }));
  data.rows[1][2] += 0.001;
  set();
  assert.notEqual(run(rows)[2].verdict, "correct");
  assert(!scopedFirstQuery({ ...r, event: r.events[1] }));
});
test("array keys, unseen tools and missing first result never qualify", () => {
  const rows = inputs("QB-BIZ-01"),
    r = rows[0];
  const a = JSON.parse(r.finalAnswer);
  a.headers.push(["total_sales"]);
  a.rows[0].push(0);
  const original = r.finalAnswer;
  r.finalAnswer = JSON.stringify(a);
  assert.notEqual(run(rows)[0].verdict, "correct");
  r.finalAnswer = original;
  r.events.push(
    { type: "tool", name: "mcp__lucy__not_listed", hostToolId: "extra" },
    { type: "tool_result", hostToolId: "extra", result: {} },
  );
  assert.equal(run(rows)[0].axes.tools, "FAIL");
  r.events = [];
  assert.equal(run(rows)[0].axes.performance, "BLOCKED");
  assert.equal(run(inputs("QB-FOLLOW-01"))[2].axes.performance, "PASS");
});
test("the original protocol still accepts a single JSON fence and rejects trailing text", () => {
  const rows = inputs("QB-BIZ-01"),
    r = rows[0];
  r.finalAnswer = "```json\n" + r.finalAnswer + "\n```";
  assert.equal(run(rows)[0].verdict, "correct");
  r.finalAnswer += "more";
  assert.notEqual(run(rows)[0].verdict, "correct");
});
test("unverified discovery, broken session, late receipt and wrong month cannot pass", () => {
  const row = inputs("QB-BIZ-01")[0];
  const first = {
    ...row,
    ready: true,
    hostOk: true,
    startedAt: 0,
    duration: 100,
    answerMs: 90,
    events: row.events.map((e, i) => ({ ...e, atMs: 10 + i })),
  };
  for (const delta of [
    { ready: false },
    { sameHostSession: false },
    { answerMs: 1 },
    { answerMs: null },
    { hostOk: false },
  ]) {
    const v = createScopedJudge()({ ...first, ...delta });
    assert.notEqual(v.verdict, "correct");
    assert.equal(v.axes.performance, "BLOCKED");
  }
  const rows = margin();
  rows[2].events[0].input.filters = [];
  assert.equal(run(rows)[2].reason, "unverified_window");
});

test("duplicate members cannot hide a wrong result, and rows are required", () => {
  const rows = inputs("QB-BIZ-01"),
    r = rows[0];
  const original = r.finalAnswer;
  for (const v of [original.replace("{", '{"rows":[[0,0]],'), original.replace('"rows":', '"unrelated":')]) {
    r.finalAnswer = v;
    assert.equal(run(rows)[0].axes.format, "FAIL");
  }
  r.finalAnswer = original;
  r.events[1].result[0].text = r.events[1].result[0].text.replace("{", '{"rows":[[0,0]],');
  assert.notEqual(run(rows)[0].verdict, "correct");
});
test("matching retry cannot erase a contradictory first query result", () => {
  const rows = inputs("QB-BIZ-01"),
    r = rows[0];
  const [call, result] = structuredClone(r.events.slice(0, 2));
  call.hostToolId = result.hostToolId = "initial";
  const parsed = JSON.parse(result.result[0].text);
  parsed.rows[0][0] += 1;
  result.result[0].text = JSON.stringify(parsed);
  r.events.unshift(call, result);
  const v = run(rows)[0];
  assert.equal(v.reason, "incorrect_tool_result");
  assert.equal(v.axes.numbers, "PASS");
});
test("rate plus verified profit does not require a sales column", () => {
  const rows = margin(),
    r = rows[2];
  const data = table(
    demoTurnTruth(r.testCase.oracle.ref, 2, true).map(({ region, total_profit, profit_margin }) => ({
      region,
      total_profit,
      profit_margin,
    })),
  );
  r.events[0].input.measures.push("superstore_orders.total_profit");
  r.events[1].result = JSON.stringify({ ...data, connectionId: "demo-mysql" });
  r.finalAnswer = JSON.stringify(data);
  assert.equal(run(rows)[2].verdict, "correct");
  data.rows[0][1] += 1;
  r.finalAnswer = JSON.stringify(data);
  assert.equal(run(rows)[2].axes.numbers, "FAIL");
});

test("an ambiguous intermediate receipt is not repaired by a successful retry", () => {
  const rows = inputs("QB-BIZ-01"),
    r = rows[0];
  const [call, result] = structuredClone(r.events.slice(0, 2));
  call.hostToolId = result.hostToolId = "first";
  result.result[0].text = result.result[0].text.replace("{", '{"rows":[[0,0]],');
  const valid = r.events[1];
  r.events.unshift(call, result);
  const v = run(rows)[0];
  assert.equal(v.reason, "query_not_bound");
  assert.equal(v.axes.performance, "BLOCKED");
  assert(!scopedFirstQuery({ ...r, event: valid }));
});

import { readinessEvent } from "../lib/mcp-inquiry-performance-readiness.mjs";
test("the mandatory three do not exhaust the real session inventory", () => {
  const row = inputs("QB-BIZ-01")[0];
  const extra = [
    { type: "tool", name: "mcp__lucy__data_query_explain", hostToolId: "help" },
    { type: "tool_result", hostToolId: "help", result: { ok: true } },
  ];
  const event = {
    type: "system",
    subtype: "init",
    session_id: "a",
    mcp_servers: [{ name: "lucy", status: "connected" }],
    tools: [...snapshot(["data_query_explain"]).listed, "mcp__other__tool"],
  };
  const full = readinessEvent(event, { captureList: true });
  assert.equal(full.listed.length, 4);
  const assess = (discovery, tools = row.events, version = scopeVersion) =>
    createScopedJudge(version)({
      ...row,
      ready: true,
      hostOk: true,
      startedAt: 0,
      duration: 100,
      answerMs: 90,
      events: [discovery, ...extra, ...tools].map((e, i) => ({ ...e, atMs: 10 + i })),
    });
  assert.equal(assess(full).verdict, "correct");
  assert.equal(assess(snapshot()).reason, "unverified_tool");
  assert.equal(assess({ ...full, count: 2 }).reason, "inventory_unverified");
  assert.equal(
    assess({ ...full, listed: [...full.listed.slice(1), full.listed[1]] }).reason,
    "inventory_unverified",
  );
  assert.equal(assess(full, row.events.slice(2)).reason, "no_query_receipt");
  const old = readinessEvent(event);
  assert.equal(assess(old).reason, "inventory_unverified");
  assert.equal(assess(old, row.events, "uat-scope-v1").reason, "unverified_tool");
  assert.throws(() => checkVersion(scopeVersion, [{ events: [old], verdict: { axes: {} } }]));
  assert.throws(() => checkVersion("uat-scope-v1", [{ events: [full], verdict: { axes: {} } }]));
});
