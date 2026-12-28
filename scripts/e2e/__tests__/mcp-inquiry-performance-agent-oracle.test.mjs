import assert from "node:assert/strict";
import test from "node:test";
import { loadQuestionBank, parseCli } from "../run-mcp-inquiry-performance.mjs";
import { demoTurnTruth, followControl } from "../lib/mcp-inquiry-performance-demo-oracle.mjs";
import { createDemoAgentJudge, firstVerifiedQuery } from "../lib/mcp-inquiry-performance-agent-oracle.mjs";

const { cases } = loadQuestionBank(parseCli(["--trigger", "pr"]).options.questionBankPath);
const table = rows => ({ headers: Object.keys(rows[0]), rows: rows.map(row => Object.values(row)) });

function inputs(id) {
  const testCase = cases.find(c => c.id === id);
  const control = followControl(testCase.mcpControls[0], testCase.oracle, testCase.turns);
  return testCase.turns.map((_, turnIndex) => {
    const truth = id === "QB-BIZ-01" ? [testCase.oracle.expect] : demoTurnTruth(testCase.oracle.ref, turnIndex);
    const answer = Array.isArray(truth) ? table(truth) : truth;
    const input = structuredClone(control.query.steps?.[turnIndex] ?? control.query);
    return { testCase, attemptId: "A", turnIndex, sameHostSession: true, finalAnswer: JSON.stringify(answer),
      events: Array.isArray(truth) ? [
        { type: "tool", name: "mcp__lucy__data_query_run", hostToolId: "one", input },
        { type: "tool_result", hostToolId: "one", result: [{ type: "text",
          text: JSON.stringify({ ...answer, connectionId: "demo-mysql" }) }] },
        ...(turnIndex ? [] : [
          { type: "tool", name: "mcp__lucy__data_schema_get", hostToolId: "schema",
            input: { connectionId: "demo-mysql", sourceName: "superstore_orders" } },
          { type: "tool_result", hostToolId: "schema",
            result: { sourceName: "superstore_orders", yaml: "name: superstore_orders" } }
        ])
      ] : [] };
  });
}

for (const id of ["QB-BIZ-01", "QB-FOLLOW-01", "QB-FOLLOW-02", "QB-FOLLOW-03", "QB-JOIN-01"]) {
  test(id + " checks the whole sequence against the owner fixture", () => {
    const judge = createDemoAgentJudge();
    for (const turn of inputs(id)) assert.equal(judge(turn).verdict, "correct");
  });
}

test("tool evidence must be real, paired, same session and separate from the answer", () => {
  const [r] = inputs("QB-BIZ-01");
  for (const changes of [{ events: [] }, { sameHostSession: false },
    { events: [r.events[0], { ...r.events[1], hostToolId: "unrelated" }] }]) {
    assert.equal(createDemoAgentJudge()({ ...r, ...changes }).verdict, "unknown");
  }
  assert.equal(createDemoAgentJudge()({ ...r, finalAnswer: '{"headers":["total_sales"],"rows":[[0]]}' }).verdict, "wrong");
  r.events[1].result = { connectionId: "demo-mysql", headers: ["order_count","total_sales"], rows: [[1000,0]] };
  assert.equal(createDemoAgentJudge()(r).reason, "incorrect_tool_result");
});

test("month, session and signed comparison cannot be inferred from matching totals", () => {
  const [a,b,c] = inputs("QB-FOLLOW-01");
  const judge = createDemoAgentJudge();
  assert.equal(judge(b).verdict, "unknown");
  assert.equal(judge(a).verdict, "correct");
  assert.equal(judge({ ...b, attemptId: "B" }).verdict, "unknown");
  const previous = structuredClone(b);
  previous.events[0].input.filters = a.events[0].input.filters;
  assert.equal(judge(previous).reason, "unverified_window");
  assert.equal(judge(b).verdict, "correct");
  const answer = JSON.parse(c.finalAnswer);
  answer.changeRatio *= -1;
  assert.equal(judge({ ...c, finalAnswer: JSON.stringify(answer) }).verdict, "wrong");
});

test("rejects a dropped join key and permuted managers even with the same grand total", () => {
  const [a,b,c] = inputs("QB-FOLLOW-03");
  const judge = createDemoAgentJudge();
  judge(a); judge(b);
  const dropped = structuredClone(c);
  dropped.events[0].input.dimensions.splice(1,1);
  assert.equal(judge(dropped).reason, "unverified_dimension");
  const answer = JSON.parse(c.finalAnswer);
  answer.rows[0][answer.headers.indexOf("regional_manager")] = "other";
  assert.equal(judge({ ...c, finalAnswer: JSON.stringify(answer) }).verdict, "wrong");
});

test("missing formula evidence and duplicate regions fail closed", () => {
  const [a,b,c] = inputs("QB-FOLLOW-02");
  const judge = createDemoAgentJudge();
  judge(a); judge(b);
  const missing = structuredClone(c);
  missing.events[0].input.measures.pop();
  assert.equal(judge(missing).reason, "unverified_measure");
  const answer = JSON.parse(c.finalAnswer);
  answer.rows[0] = answer.rows[1];
  assert.equal(judge({ ...c, finalAnswer: JSON.stringify(answer) }).verdict, "wrong");
});

test("accepts the documented serialized filters envelope only for the exact date window", () => {
  const [r] = inputs("QB-FOLLOW-01");
  const args = r.events[0].input;
  args.filters = JSON.stringify(args.filters);
  assert.equal(createDemoAgentJudge()(r).verdict, "correct");
  for (const invalid of [JSON.stringify(args.filters), "[invalid", "[]", [null, null],
    args.filters.replace("2025-11-01", "2025-10-31")]) {
    args.filters = invalid;
    assert.equal(createDemoAgentJudge()(r).verdict, "unknown");
  }
});

test("later failures, duplicates, incomplete pairing and wrong paths cannot reuse good rows", () => {
  const [r] = inputs("QB-BIZ-01");
  const [query, result] = r.events;
  const later = { ...query, hostToolId: "later" };
  for (const tail of [[result], [query], [later], [later, { ...result, hostToolId: "later", isError: true }],
    [later, { ...result, hostToolId: "later", result: { connectionId: "wrong", rows: [] } }]]) {
    assert.equal(createDemoAgentJudge()({ ...r, events: [...r.events, ...tail] }).verdict, "unknown");
  }
  assert.equal(createDemoAgentJudge()({ ...r, hostOk: false }).reason, "host_failed");
  assert.equal(createDemoAgentJudge()({ ...r, events: [query, result] }).reason, "no_source_receipt");
  query.input.filters = [{ field: "superstore_orders.order_date", op: "gte", value: "2025-11-01" }];
  assert.equal(createDemoAgentJudge()(r).reason, "unverified_window");
});

test("supplemental numerator must itself match the independent aggregate", () => {
  const [a,b,c] = inputs("QB-FOLLOW-02");
  const judge = createDemoAgentJudge();
  judge(a); judge(b);
  const answer = table(demoTurnTruth(c.testCase.oracle.ref, 2, true));
  c.events[0].input.measures.push("superstore_orders.total_profit");
  c.events[1].result = { connectionId: "demo-mysql", ...structuredClone(answer) };
  answer.rows[0][answer.headers.indexOf("total_profit")] += 1;
  assert.equal(judge({ ...c, finalAnswer: JSON.stringify(answer) }).reason, "incorrect_final_answer");
  assert.equal(judge(c).verdict, "correct");
});

test("a successful schema receipt is distinct from a first correct query", () => {
  const [r] = inputs("QB-FOLLOW-01");
  assert.equal(firstVerifiedQuery({ ...r, event: r.events[3] }), false);
  assert.equal(firstVerifiedQuery({ ...r, event: r.events[1] }), true);
  r.events[0].input.filters[0].value = "2025-11-20";
  assert.equal(firstVerifiedQuery({ ...r, event: r.events[1] }), false);
});

test("fact-side anchor and null groups are mandatory on both returns turns", () => {
  const [a,b,c] = inputs("QB-FOLLOW-03");
  const judge = createDemoAgentJudge();
  judge(a);
  const swapped = structuredClone(b);
  swapped.events[0].input.dimensions.reverse();
  assert.equal(judge(swapped).reason, "unverified_dimension");
  for (const turn of [b,c]) {
    const answer = JSON.parse(turn.finalAnswer);
    answer.rows = answer.rows.filter(row => !row.includes(null));
    turn.finalAnswer = JSON.stringify(answer);
    turn.events[1].result = { connectionId: "demo-mysql", ...answer };
    assert.equal(judge(turn).reason, "incomplete_join_groups");
  }
});

test("a host that returned unavailable without trying a tool failed a legal path", () => {
  const [r] = inputs("QB-BIZ-01");
  const call = { ...r, events: [], hostOk: true, finalAnswer: '{"unavailable":true}' };
  assert.equal(createDemoAgentJudge()(call).reason, "no_tool_on_legal_path");
  assert.equal(createDemoAgentJudge()({ ...call, hostOk: false }).reason, "host_failed");
});

test("extra joined profit needs an independently verified value in every group", () => {
  const [a,b,c] = inputs("QB-FOLLOW-03");
  const judge = createDemoAgentJudge();
  judge(a);
  for (const turn of [b,c]) {
    const answer = table(demoTurnTruth(turn.testCase.oracle.ref, turn.turnIndex, true));
    turn.events[0].input.measures.push("superstore_orders.total_profit");
    turn.events[1].result = { connectionId: "demo-mysql", ...structuredClone(answer) };
    turn.finalAnswer = JSON.stringify(answer);
    answer.rows[0][answer.headers.indexOf("total_profit")] -= 1;
    assert.equal(judge({ ...turn, finalAnswer: JSON.stringify(answer) }).reason, "incorrect_final_answer");
    assert.equal(judge(turn).verdict, "correct");
  }
});

test("unexpected profit on an exact question cannot crash the batch", () => {
  const [r] = inputs("QB-BIZ-01");
  const payload = JSON.parse(r.events[1].result[0].text);
  payload.headers.push("total_profit");
  payload.rows[0].push(0);
  r.events[1].result = payload;
  assert.equal(firstVerifiedQuery({ ...r, event: r.events[1] }), false);
  assert.equal(createDemoAgentJudge()(r).reason, "unverified_measure");
});

test("schema batches only credit a complete ordered list of paired definitions", () => {
  const [base] = inputs("QB-BIZ-01");
  const names = ["superstore_orders", "superstore_returns"];
  const block = (sourceName, extra = {}) => ({
    type: "text", text: JSON.stringify({ sourceName, yaml: "name: " + sourceName, ...extra })
  });
  const run = (args, result, name = "data_schema_get") => {
    const t = structuredClone(base);
    t.events[2].input = { connectionId: "demo-mysql", ...args };
    t.events[2].name = "mcp__lucy__" + name;
    t.events[3].result = result;
    return createDemoAgentJudge()(t);
  };
  const [a, b] = names.map(n => block(n));
  for (const key of ["sources", "sourceNames", "source_names"]) {
    assert.equal(run({ [key]: names }, [a, b]).verdict, "correct");
    assert.equal(run({ [key]: [names[0]] }, [a], "lucy_read_source").verdict, "correct");
  }
  for (const result of [[a], [b, a], [a, b, b], [a, a], [a, { type: "text", text: "{" }],
    [a, block(names[1], { yaml: "name: [" })], [a, block(names[1], { yaml: "plain" })],
    [a, block(names[1], { yaml: "name: superstore_orders" })],
    [a, block(names[1], { yaml: "name: superstore_returns\nname: superstore_returns" })],
    [a, block(names[1], { error: true })], [a, block(names[1], { yaml: " " })],
    [a, block(names[1], { connectionId: "other" })], [a, { ...b, type: "image" }]]) {
    assert.equal(run({ sources: names }, result).reason, "unverified_schema");
  }
  for (const extra of [{ sourceName: names[0] }, { source: names[0] }, { source_names: names },
    { view: "freshness_only" }, { connectionId: "other" }, { connection_id: "other" }, { connection: "other" }]) {
    assert.equal(run({ sources: names, ...extra }, [a, b]).reason, "unverified_schema");
  }
  assert.equal(run({ sources: [names[0], names[0]] }, [a, a]).reason, "unverified_schema");
  assert.equal(run({ sources: [names[1]] }, [b]).reason, "no_source_receipt");
  const four = [...names, "a", "b"];
  assert.equal(run({ sources: four }, four.map(n => block(n))).verdict, "correct");
  const five = [...four, "c"];
  assert.equal(run({ sources: five }, five.map(n => block(n))).reason, "unverified_schema");
});
