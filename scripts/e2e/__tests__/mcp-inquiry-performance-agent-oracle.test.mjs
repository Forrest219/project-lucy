import assert from "node:assert/strict";
import test from "node:test";
import { loadQuestionBank, parseCli } from "../run-mcp-inquiry-performance.mjs";
import { demoTurnTruth, followControl } from "../lib/mcp-inquiry-performance-demo-oracle.mjs";
import { createDemoAgentJudge } from "../lib/mcp-inquiry-performance-agent-oracle.mjs";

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
          text: JSON.stringify({ ...answer, connectionId: "demo-mysql" }) }] }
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
