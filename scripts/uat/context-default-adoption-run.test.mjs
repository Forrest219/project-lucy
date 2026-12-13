import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  convertDir,
  inferDependency,
  inferQueryKey,
  parseStreamJsonl,
  stripToolPrefix
} from "./context-default-adoption-run.mjs";
import { judgeAdoption } from "./context-default-adoption.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(here, "__fixtures__", "ctx-default-20261123");

test("tool prefix strip and dependency/queryKey inference", () => {
  assert.equal(stripToolPrefix("mcp__lucy__wiki_read"), "wiki_read");
  assert.equal(inferDependency("wiki_read", {}), "wiki:effective-order");
  assert.equal(inferDependency("lucy_skill_read", { key: "s-backlog.md" }), "skill:backlog-morning-check");
  assert.equal(inferDependency("lucy_skill_read", { key: "s-brief.md" }), "skill:fulfilment-morning-brief");
  assert.equal(inferQueryKey({ filters: [{ value: "待处理" }] }), "pending");
  assert.equal(inferQueryKey({ filters: [{ value: "已签收" }] }), "effective");
  assert.equal(inferQueryKey({ filters: [] }), "all");
});

function offlineRun(cases) {
  return convertDir({ dir: FIXTURES, host: "kscc", cases, offline: true });
}

test("offline replay of the 2026-11-23 behavior: 02/03/04 FAIL, 02E/03E/04E PASS, 01 PASS", () => {
  const cases = ["01", "02", "02E", "03", "03E", "04", "04E"];
  const run = offlineRun(cases);
  assert.equal(run.offlineReplay, true);
  assert.equal(run.journeys.length, cases.length);
  const res = judgeAdoption(run);
  const byCase = {};
  for (const r of res.stats.host.results) byCase[`${r.host}|${r.caseId}`] = r;
  assert.equal(byCase["kscc|01"].failed, false);
  assert.equal(byCase["kscc|02"].failed, true);
  assert.equal(byCase["kscc|03"].failed, true);
  assert.equal(byCase["kscc|04"].failed, true);
  for (const key of ["02E", "03E", "04E"]) assert.equal(byCase[`kscc|${key}`].failed, false, `${key} ${JSON.stringify(res.findings)}`);
  const codes = new Set(res.findings.filter((f) => f.severity === "fail").map((f) => f.code));
  assert.ok(codes.has("wrong_sql_value") || codes.has("answer_not_adopted"), "02 must surface the invented-caliber failure");
  assert.ok(codes.has("missing_body_read_receipt") || codes.has("lookup_not_initiated_or_body_read_missing"), "03 must surface the no-lookup failure");
  assert.ok(codes.has("search_snippet_only_as_body_read") || codes.has("missing_body_read_receipt"), "04 must surface the missing skill read");
  const hintDependence = res.stats.host.hintDependence.map((h) => h.caseId).sort();
  assert.deepEqual(hintDependence, ["02", "03", "04"]);
});

test("parseStreamJsonl keeps a replay marker and never leaks token material", () => {
  const raw = readFileSync(path.join(FIXTURES, "kscc-02E.jsonl"), "utf8");
  const journey = parseStreamJsonl(raw, { caseId: "02E", host: "kscc", offline: true });
  assert.equal(journey.offlineReplay, true);
  assert.ok(journey.calls.every((c) => !c.auditRef || c.auditRef.startsWith("offline-replay:")));
  assert.ok(!JSON.stringify(journey).includes("Bearer"));
});

test("online timestamps include startup and final answer arrival instead of teardown", () => {
  const events = [
    { message: { content: [{ type: "tool_use", id: "q", name: "mcp__lucy__lucy_query", input: {} }] } },
    { message: { content: [{ type: "tool_result", tool_use_id: "q", content: JSON.stringify({ rows: [[7]] }) }] } },
    { type: "result", result: "7 笔" },
    { type: "diagnostic", message: "cleanup finished" }
  ].map(JSON.stringify).join("\n");
  const journey = parseStreamJsonl(events, { host: "kscc", caseId: "01", offline: false, lineTs: [1000, 2500, 3000, 5000] });
  assert.equal(journey.calls[0].sentMs, 1000);
  assert.equal(journey.calls[0].clientDoneMs, 2500);
  assert.equal(journey.timing.firstCorrectQueryMs, 2500);
  assert.equal(journey.timing.finalAnswerMs, 3000);
});

test("noninteractive capture supplies stdin EOF and retains a final JSON line without newline", async () => {
  const { runCaseOnce } = await import("./context-default-adoption-run.mjs");
  const script = 'process.stdin.resume(); process.stdin.on("end", () => process.stdout.write(JSON.stringify({type:"result",result:"EOF reached"})));';
  const capture = await runCaseOnce({
    adapter: { buildInvocation: () => ({ command: process.execPath, args: ["-e", script], cwd: process.cwd() }) },
    binaryPath: process.execPath, prepared: {}, question: "q", workDir: process.cwd(), token: "unit-token", timeoutMs: 3000
  });
  assert.equal(capture.timedOut, false);
  assert.equal(capture.exitCode, 0);
  assert.equal(capture.stdoutLines, 1);
  assert.deepEqual(JSON.parse(capture.stdout), { type: "result", result: "EOF reached" });
  assert.equal(capture.lineTs.length, 1);
});

test("KSXC native MCP item lifecycle produces real calls and final-answer timing", () => {
  const item = { id: "q", type: "mcp_tool_call", server: "lucy", tool: "lucy_query", arguments: { measures: ["orders.count"] } };
  const trace = [
    { type: "item.started", item },
    { type: "item.completed", item: { ...item, status: "completed", result: { content: [{ type: "text", text: '{"rows":[[7]]}' }] } } },
    { type: "item.completed", item: { id: "answer", type: "agent_message", text: "7 笔" } }
  ].map(JSON.stringify).join("\n");
  const journey = parseStreamJsonl(trace, { host: "ksxc", caseId: "01", offline: false, lineTs: [500, 1000, 1500] });
  assert.equal(journey.calls.length, 1);
  assert.equal(journey.calls[0].tool, "lucy_query");
  assert.equal(journey.calls[0].sentMs, 500);
  assert.equal(journey.calls[0].clientDoneMs, 1000);
  assert.equal(journey.calls[0].result.sqlValue, 7);
  assert.equal(journey.timing.firstCorrectQueryMs, 1000);
  assert.equal(journey.timing.finalAnswerMs, 1500);
  assert.equal(journey.answer.text, "7 笔");
});

test("KSXC missing call start stays missing; failed item cannot become a successful receipt", () => {
  const trace = [
    { type: "item.completed", item: { id: "q", type: "mcp_tool_call", tool: "lucy_query", arguments: {}, status: "failed", error: { message: "upstream error" }, result: { content: [{ type: "text", text: '{"rows":[[7]]}' }] } } },
    { type: "item.completed", item: { type: "command_execution", command: "echo no" } },
    { type: "item.completed", item: { type: "agent_message", text: "7 笔" } }
  ].map(JSON.stringify).join("\n");
  const journey = parseStreamJsonl(trace, { host: "ksxc", caseId: "01", offline: false, lineTs: [500, 600, 1000] });
  assert.equal(journey.calls[0].sentMs, null);
  assert.equal(journey.calls[0].httpStatus, null);
  assert.equal(journey.calls[0].rpcError, "tool_result_error");
  assert.deepEqual(journey.nativeMcpBypass, ["command_execution"]);
});

test("a newline-free final event keeps its arrival timestamp before process teardown", async () => {
  const { runCaseOnce } = await import("./context-default-adoption-run.mjs");
  const script = 'process.stdout.write(JSON.stringify({type:"result",result:"done"})); setTimeout(() => process.exit(0), 180);';
  const capture = await runCaseOnce({
    adapter: { buildInvocation: () => ({ command: process.execPath, args: ["-e", script], cwd: process.cwd() }) },
    binaryPath: process.execPath, prepared: {}, question: "q", workDir: process.cwd(), token: "unit-token", timeoutMs: 3000
  });
  assert.equal(capture.exitCode, 0);
  assert.ok(capture.wallMs - capture.lineTs[0] >= 100, JSON.stringify(capture));
});

test("online parsing without line timestamps never fabricates capture timing", () => {
  const trace = [
    { message: { content: [{ type: "tool_use", id: "q", name: "mcp__lucy__lucy_query", input: {} }] } },
    { message: { content: [{ type: "tool_result", tool_use_id: "q", content: '{"rows":[[7]]}' }] } },
    { type: "result", result: "7 笔" }
  ].map(JSON.stringify).join("\n");
  const journey = parseStreamJsonl(trace, { host: "kscc", caseId: "01", offline: false });
  assert.equal(journey.calls[0].sentMs, null);
  assert.equal(journey.calls[0].clientDoneMs, null);
  assert.deepEqual(journey.timing, { submitMs: null, firstCorrectQueryMs: null, finalAnswerMs: null });
});

test("parallel calls that reuse one tool_use.id stay uniquely correlated and pair results in order", () => {
  const trace = [
    { message: { content: [
      { type: "tool_use", id: "dup", name: "mcp__lucy__lucy_query", input: { filters: [{ field: "region", op: "=", value: "北辰区" }] } },
      { type: "tool_use", id: "dup", name: "mcp__lucy__lucy_query", input: { filters: [{ field: "status", op: "=", value: "待处理" }] } }
    ] } },
    { message: { content: [
      { type: "tool_result", tool_use_id: "dup", content: '{"rows":[[7]]}' },
      { type: "tool_result", tool_use_id: "dup", content: '{"rows":[[3]]}' }
    ] } },
    { type: "result", result: "7 与 3" }
  ].map(JSON.stringify).join("\n");
  const journey = parseStreamJsonl(trace, { host: "kscc", caseId: "01", offline: false });
  assert.equal(journey.calls.length, 2);
  assert.equal(new Set(journey.calls.map((c) => c.id)).size, 2);
  assert.deepEqual(journey.calls.map((c) => c.result?.sqlValue), [7, 3]);
  const judged = judgeAdoption({ plan: { scope: ["host"], requiredCases: ["01"] }, journeys: [journey] });
  assert.ok(!judged.codes.includes("duplicate_correlation_id"), JSON.stringify(judged.findings));
});

test("interleaved item lifecycle with a reused id still never reissues the receipt id", () => {
  const trace = [
    { type: "item.started", item: { type: "mcp_tool_call", id: "dup", tool: "mcp__lucy__lucy_query", arguments: { filters: [{ field: "region", op: "=", value: "北辰区" }] } } },
    { type: "item.completed", item: { type: "mcp_tool_call", id: "dup", tool: "mcp__lucy__lucy_query", result: { content: [{ text: '{"rows":[[7]]}' }] } } },
    { type: "item.started", item: { type: "mcp_tool_call", id: "dup", tool: "mcp__lucy__lucy_query", arguments: { filters: [{ field: "status", op: "=", value: "待处理" }] } } },
    { type: "item.completed", item: { type: "mcp_tool_call", id: "dup", tool: "mcp__lucy__lucy_query", result: { content: [{ text: '{"rows":[[3]]}' }] } } },
    { type: "item.completed", item: { type: "agent_message", text: "7 与 3" } }
  ].map(JSON.stringify).join("\n");
  const journey = parseStreamJsonl(trace, { host: "kscc", caseId: "01", offline: false });
  assert.equal(journey.calls.length, 2);
  assert.equal(new Set(journey.calls.map((c) => c.id)).size, 2);
  assert.deepEqual(journey.calls.map((c) => c.result?.sqlValue), [7, 3]);
  assert.ok(!judgeAdoption({ plan: { scope: ["host"], requiredCases: ["01"] }, journeys: [journey] }).codes.includes("duplicate_correlation_id"));
});

test("Kimi Code stream-json tool_calls/tool edges parse with mcp-result-extras trailers", () => {
  const trace = [
    { role: "meta", type: "system.version", version: "2.8.1" },
    { role: "assistant", content: "先看数据源", tool_calls: [
      { type: "function", id: "t1", function: { name: "mcp__lucy__lucy_catalog", arguments: "{}" } },
      { type: "function", id: "t2", function: { name: "mcp__lucy__lucy_query", arguments: "{\"filters\":[{\"field\":\"status\",\"op\":\"=\",\"value\":\"待处理\"}]}" } }
    ] },
    { role: "tool", tool_call_id: "t1", content: '{"sources":[]}\n<mcp-result-extras>{"_meta":{}}</mcp-result-extras>' },
    { role: "tool", tool_call_id: "t2", content: '{"rows":[[3]]}\n<mcp-result-extras>{"_meta":{}}</mcp-result-extras>' },
    { role: "assistant", content: "待处理 3 笔" }
  ].map(JSON.stringify).join("\n");
  const journey = parseStreamJsonl(trace, { host: "kimi-code", caseId: "06a", offline: false });
  assert.equal(journey.calls.length, 2);
  assert.equal(journey.calls[1].queryKey, "pending");
  assert.equal(journey.calls[1].result?.sqlValue, 3);
  assert.equal(journey.answer.text, "待处理 3 笔");
});

test("grouped query receipts take the measure column and sum it; ratio columns stay single-row", () => {
  const grouped = [
    { role: "assistant", tool_calls: [
      { type: "function", id: "q1", function: { name: "mcp__lucy__lucy_query", arguments: "{}" } }
    ] },
    { role: "tool", tool_call_id: "q1", content: JSON.stringify({ headers: ["order_date", "order_count"], rows: [["2026-11-09", 1], ["2026-11-10", 2]] }) },
    { role: "assistant", content: "3" }
  ].map(JSON.stringify).join("\n");
  const j1 = parseStreamJsonl(grouped, { host: "kimi-code", caseId: "01", offline: false });
  assert.equal(j1.calls[0].result?.sqlValue, 3);

  const ratio = [
    { role: "assistant", tool_calls: [
      { type: "function", id: "q2", function: { name: "mcp__lucy__lucy_query", arguments: "{}" } }
    ] },
    { role: "tool", tool_call_id: "q2", content: JSON.stringify({ headers: ["ratio"], rows: [[1.5]] }) },
    { role: "assistant", content: "1.5" }
  ].map(JSON.stringify).join("\n");
  const j2 = parseStreamJsonl(ratio, { host: "kimi-code", caseId: "04", offline: false });
  assert.equal(j2.calls[0].result?.sqlValue, 1.5);
});
