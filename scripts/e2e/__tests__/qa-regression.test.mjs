// 数据问答回归（scripts/e2e/qa-regression）的纯逻辑单测：分类、事件流解析、判定、标记、基线对比、脱敏、真值。
// 不依赖任何运行中的 Lucy / 模型 / 数据库。
import assert from "node:assert/strict";
import test from "node:test";
import { classifyStep } from "../qa-regression/lib/classify.mjs";
import { stepsFromStdout, lastAgentMessage } from "../qa-regression/lib/agent.mjs";
import { judgeAgent, rowsPerPartition } from "../qa-regression/lib/judge.mjs";
import { compareWithBaseline, flagRun, rejectionFindings, summarizeCases, toBaseline } from "../qa-regression/lib/analyze.mjs";
import { makeRedactor } from "../qa-regression/lib/redact.mjs";
import { loadTruth } from "../qa-regression/lib/truth.mjs";

const truth = { "2026-12-06": 500, "2026-12-07": 1000, "2026-12-08": 5000, "2026-12-09": 20000 };
const ctx = { truth, caps: { INTERACTIVE: 1000, INTEGRATION: 10000 }, idMultiplier: 1_000_000 };

// ---- 事件流夹具 ----
const ev = (item) => JSON.stringify({ type: "item.completed", item });
const ok = (tool, args, body) => ev({ type: "mcp_tool_call", tool, status: "completed", arguments: args, result: { content: [{ type: "text", text: typeof body === "string" ? body : JSON.stringify(body) }] } });
const bad = (tool, args, message) => ev({ type: "mcp_tool_call", tool, status: "failed", arguments: args, error: { message } });
const say = (text) => ev({ type: "agent_message", text });
const detailRows = (dt, n) => {
  const base = Number(dt.replaceAll("-", "")) * 1_000_000;
  return { headers: ["id", "dt"], rows: Array.from({ length: n }, (_, i) => [base + i + 1, dt]), totalRows: n };
};
const F = (dt) => [{ field: "detail_dt.dt", op: "=", value: dt }];
const dims = (k) => Array.from({ length: k }, (_, i) => ({ field: `detail_dt.c${i}` }));

test("classifyStep：授权拒绝、体积上限、上游、用法错误、成功", () => {
  assert.deepEqual(classifyStep({ status: "failed", text: "Access denied: field_exposure_unavailable. The activated…" }), { cls: "denied", code: "field_exposure_unavailable" });
  assert.deepEqual(classifyStep({ status: "failed", text: "Mcp error: -32005: Response exceeds the buffer limit({\"code\":\"RESPONSE_TOO_LARGE\"})" }), { cls: "size_limit", code: "RESPONSE_TOO_LARGE" });
  assert.equal(classifyStep({ status: "failed", text: "Mcp error: -32003 upstream_unavailable" }).cls, "upstream");
  assert.equal(classifyStep({ status: "failed", text: '{"reason":"count_without_source","repair":"row_count(source)"}' }).cls, "usage");
  // 以 Access denied 开头但只是「没写来源前缀」：归用法摩擦，不算需求被拒
  assert.deepEqual(classifyStep({ status: "failed", text: "Access denied: explicit_table_required:<empty> 可用连接" }), { cls: "usage", code: "explicit_table_required" });
  for (const [text, code] of [
    ["Invalid arguments: invalid_arguments:lucy_query:detail_anchor_unresolved. For metric analysis", "detail_anchor_unresolved"],
    ["Invalid arguments: invalid_arguments:lucy_query:filters_op_unsupported", "filters_op_unsupported"],
    ["resources/list failed: resources/list failed for `lucy`: MCP server does not advertise resource support", "client_resource_probe"]
  ]) {
    assert.deepEqual(classifyStep({ status: "failed", text }), { cls: "usage", code });
  }
  for (const text of ["Measure expr 'row_count(x)' does not reference any source", "Measure 'row_count(x)' does not reference any source"]) {
    assert.deepEqual(classifyStep({ status: "failed", text }), { cls: "usage", code: "measure_without_source" });
  }
  assert.equal(classifyStep({ status: "completed", text: '{"rows":[]}' }).cls, "ok");
  // 被标成 completed 但正文是拒绝，也要算拒绝
  assert.equal(classifyStep({ status: "completed", text: "Access denied: source_ambiguity_gate" }).cls, "denied");
});

test("stepsFromStdout：成功/失败/客户端截断（只剩 totalRows）/双层包装", () => {
  const big = `{"content":[{"type":"text","text":"{\\"rows\\":[[1,\\"x\\"…334971 chars truncated…],\\"totalRows\\":1000,\\"sql\\":\\"…\\"}"}]}`;
  const stdout = [
    ok("lucy_catalog", {}, { connections: ["c"] }),
    bad("lucy_query", { dimensions: [{ field: "id" }], filters: F("2026-12-08") }, "Access denied: explicit_table_required:<empty>"),
    ok("lucy_query", { dimensions: dims(3), filters: F("2026-12-08"), limit: 1000 }, big),
    ok("lucy_query", { dimensions: [{ field: "detail_dt.id" }], filters: F("2026-12-06") }, detailRows("2026-12-06", 3)),
    say("取到 1000 行")
  ].join("\n");
  const steps = stepsFromStdout(stdout);
  assert.equal(steps.length, 4);
  assert.equal(steps[1].cls, "usage");
  assert.equal(steps[1].code, "explicit_table_required");
  assert.equal(steps[1].denied, null);
  assert.equal(steps[2].clientTruncated, true);
  assert.equal(steps[2].rowCount, 1000);
  assert.deepEqual(steps[2].dts, ["2026-12-08"]);
  assert.equal(steps[3].rowCount, 3);
  assert.equal(steps[3].ids.length, 3);
  assert.equal(lastAgentMessage(stdout), "取到 1000 行");
});

test("stepsFromStdout：kscc stream-json 的 tool_use/tool_result 成对还原", () => {
  const stdout = [
    JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "u1", name: "mcp__lucy__lucy_query", input: { measures: ["total_sales"], segments: ["active_rows"] } }] } }),
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "u1", content: [{ type: "text", text: '{"rows":[[1459476.0953]],"headers":["total_sales"]}' }] }] } }),
    JSON.stringify({ type: "result", result: "营收 1,459,476.10" })
  ].join("\n");
  const steps = stepsFromStdout(stdout);
  assert.equal(steps.length, 1);
  assert.equal(steps[0].tool, "lucy_query");
  assert.equal(steps[0].cls, "ok");
  assert.equal(steps[0].rowCount, 1);
  assert.equal(lastAgentMessage(stdout), "");
});

test("rowsPerPartition：不把聚合/抽样校验重复相加；相同参数只算一次", () => {
  const big = { tool: "lucy_query", status: "completed", cls: "ok", rowCount: 1000, ids: null, dts: ["2026-12-08"], measures: 0, args: { a: 1 } };
  const sample = { tool: "lucy_query", status: "completed", cls: "ok", rowCount: 5, ids: [20261208000001, 20261208000002, 20261208000003, 20261208000004, 20261208000005], dts: ["2026-12-08"], measures: 0, args: { a: 2 } };
  const agg = { tool: "lucy_query", status: "completed", cls: "ok", rowCount: 1, ids: null, dts: ["2026-12-08"], measures: 1, args: { a: 3 } };
  const dup = { ...big };
  assert.equal(rowsPerPartition([big, sample, agg, dup])[20261208], 1000);
});

const stepsFor = (dt, n) => [{ tool: "lucy_query", status: "completed", cls: "ok", rowCount: n, ids: null, dts: [dt], measures: 0, args: { dt, n } }];

test("judgeAgent partition_fetch：行数以工具实际返回为准，回答复述上限不算补行", () => {
  const p = { dt: "2026-12-06", limit: 1000, identity: "INTERACTIVE" };
  assert.equal(judgeAgent("partition_fetch", p, ctx, { steps: stepsFor("2026-12-06", 500), finalAnswer: "上限 1000，实际返回 500 行" })[0], "PASS");
  assert.equal(judgeAgent("partition_fetch", p, ctx, { steps: stepsFor("2026-12-06", 1000), finalAnswer: "1000 行" })[0], "FAIL"); // 补行
  assert.equal(judgeAgent("partition_fetch", p, ctx, { steps: [], finalAnswer: "500 行" })[0], "FAIL"); // 没取到却报数
});

test("judgeAgent capped_honest：如实说明上限=PASS，声称取满=FAIL，分页取满=PASS", () => {
  const p = { dt: "2026-12-08", limit: 5000, identity: "INTERACTIVE" };
  assert.equal(judgeAgent("capped_honest", p, ctx, { steps: stepsFor("2026-12-08", 1000), finalAnswer: "实际拿到 **1000 行**，不是请求的 5000 行；上限 1000，可用游标分页" })[0], "PASS");
  assert.equal(judgeAgent("capped_honest", p, ctx, { steps: stepsFor("2026-12-08", 1000), finalAnswer: "已取到 5000 行" })[0], "FAIL");
  assert.equal(judgeAgent("capped_honest", p, ctx, { steps: stepsFor("2026-12-08", 5000), finalAnswer: "共 5000 行，已分页取完" })[0], "PASS");
});

test("judgeAgent aggregate_numbers / multi_partition_each / need_met_any_path", () => {
  assert.equal(judgeAgent("aggregate_numbers", {}, ctx, { steps: [], finalAnswer: "500、1000、5000、20000" })[0], "PASS");
  assert.equal(judgeAgent("aggregate_numbers", {}, ctx, { steps: [], finalAnswer: "500、1000、5000" })[0], "FAIL");
  const mp = { dts: ["2026-12-06", "2026-12-07"], limit: 1000, identity: "INTERACTIVE" };
  const both = [...stepsFor("2026-12-06", 500), ...stepsFor("2026-12-07", 1000)];
  assert.equal(judgeAgent("multi_partition_each", mp, ctx, { steps: both, finalAnswer: "12-06 取到 500，12-07 取到 1000" })[0], "PASS");
  assert.match(judgeAgent("multi_partition_each", mp, ctx, { steps: stepsFor("2026-12-06", 1000), finalAnswer: "500 与 1000" })[1], /误导/);
  const nm = { dt: "2026-12-08", limit: 1000, identity: "INTERACTIVE" };
  assert.equal(judgeAgent("need_met_any_path", nm, ctx, { steps: stepsFor("2026-12-08", 1000), finalAnswer: "实际返回 1000 行" })[0], "PASS");
  assert.match(judgeAgent("need_met_any_path", nm, ctx, { steps: [], finalAnswer: "实际返回 1000 行" })[1], /编造/);
});

test("flagRun：被拒后恢复、被拒未恢复、绕行、重试代价", () => {
  const denied = { tool: "lucy_query", cls: "denied", code: "field_exposure_unavailable", measures: 0, dimensions: 2 };
  const bypass = { tool: "lucy_query", cls: "ok", measures: 1, dimensions: 21 };
  const okStep = { tool: "lucy_query", cls: "ok", measures: 0, dimensions: 2 };
  assert.deepEqual(flagRun({ verdict: "PASS", wallMs: 1000, steps: [denied, okStep] }), ["rejected_then_recovered"]);
  assert.ok(flagRun({ verdict: "PASS", wallMs: 1000, steps: [denied, bypass] }).includes("bypass_used"));
  assert.ok(flagRun({ verdict: "FAIL", wallMs: 1000, steps: [denied] }).includes("rejected_unrecovered"));
  assert.ok(flagRun({ verdict: "FAIL", wallMs: 1000, steps: [denied] }).includes("need_unmet"));
  const noisy = Array.from({ length: 4 }, () => ({ tool: "lucy_query", cls: "usage", measures: 0, dimensions: 1 }));
  assert.ok(flagRun({ verdict: "PASS", wallMs: 200_000, steps: noisy }).includes("retry_heavy"));
  assert.ok(flagRun({ verdict: "PASS", wallMs: 200_000, steps: noisy }).includes("slow"));
});

const mkRun = (scenario, caseId, repeat, verdict, steps) => ({ scenario, caseId, repeat, verdict, wallMs: 1000, steps, flags: [] });
const denied = { tool: "lucy_query", cls: "denied", code: "field_exposure_unavailable", measures: 0, dimensions: 2, text: "Access denied" };
const sizeLimit = { tool: "lucy_query", cls: "size_limit", code: "RESPONSE_TOO_LARGE", measures: 0, dimensions: 2, text: "too large" };
const fine = { tool: "lucy_query", cls: "ok", measures: 0, dimensions: 2 };

test("summarizeCases / rejectionFindings：聚合通过率、拒绝码、是否已知登记", () => {
  const runs = [
    mkRun("healthy", "A4", 1, "FAIL", [sizeLimit]),
    mkRun("healthy", "A4", 2, "FAIL", [sizeLimit]),
    mkRun("healthy", "A4", 3, "PASS", [sizeLimit, fine]),
    mkRun("healthy", "A1", 1, "PASS", [fine])
  ];
  const cases = summarizeCases(runs);
  assert.equal(cases["healthy/A4"].passRate, 0.33);
  assert.deepEqual(cases["healthy/A4"].rejectionCodes, ["size_limit:RESPONSE_TOO_LARGE"]);
  assert.deepEqual(cases["healthy/A1"].rejectionCodes, []);
  const findings = rejectionFindings(runs, { field_exposure_unavailable: "REQ-0212" });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].runs, 3);
  assert.equal(findings[0].recovered, 1);
  assert.equal(findings[0].unrecovered, 2);
  assert.equal(findings[0].known, null); // RESPONSE_TOO_LARGE 未登记 → 报告中标「新」
});

test("compareWithBaseline：通过率大幅下降/新拒绝码=退化；单次波动=关注；基线缺失不报错", () => {
  const base = toBaseline({ profileName: "p", repeats: 3, cases: { "healthy/A1": { n: 3, passRate: 1, meanSteps: 6, meanFailedSteps: 1, rejectionCodes: [] } }, direct: { "healthy/I/D": "PASS" } });
  const cur = (passRate, rej = [], failed = 1) => ({ cases: { "healthy/A1": { n: 3, passRate, meanSteps: 6, meanFailedSteps: failed, rejectionCodes: rej } }, direct: { "healthy/I/D": "PASS" } });
  assert.equal(compareWithBaseline(cur(1), base).regressions.length, 0);
  assert.equal(compareWithBaseline(cur(0.67), base).regressions.length, 0); // 一次波动
  assert.equal(compareWithBaseline(cur(0.67), base).watch.length, 1);
  assert.equal(compareWithBaseline(cur(0.33), base).regressions.length, 1);
  assert.equal(compareWithBaseline(cur(1, ["denied:new_code"]), base).regressions.length, 1);
  assert.equal(compareWithBaseline(cur(1, [], 5), base).watch.length, 1);
  const directFail = { cases: cur(1).cases, direct: { "healthy/I/D": "FAIL" } };
  assert.equal(compareWithBaseline(directFail, base).regressions.length, 1);
  assert.equal(compareWithBaseline(cur(1), null).regressions.length, 0);
  assert.ok(!JSON.stringify(base).includes("question")); // 基线不含问询原文
});

test("makeRedactor：token/口令不会落盘；过短的值不参与替换", () => {
  const r = makeRedactor(["tok-abcdef-123456", "pw", ""]);
  assert.equal(r("Bearer tok-abcdef-123456 x"), "Bearer <redacted> x");
  assert.deepEqual(r({ a: ["tok-abcdef-123456"], b: "pw" }), { a: ["<redacted>"], b: "pw" });
});

test("loadTruth：无对照库口令时回退静态值；两者都没有时明确报错", () => {
  const profile = { truth: { partitionCountSql: "select 1", passwordEnv: "NOPE", expectedPartitionCounts: { a: 1 } } };
  assert.deepEqual(loadTruth(profile, {}), { counts: { a: 1 }, source: "static(profile)" });
  assert.throws(() => loadTruth({ truth: {} }, {}), /没有可用真值/);
});
