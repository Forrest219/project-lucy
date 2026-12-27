// Offline protocol fixtures only. No CLI, credentials, server or host sessions.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { defaultRunProcess } from "../lib/mcp-inquiry-performance-agent.mjs";
import { createHostToolProof, gateHostTurn, isLucyQuery } from "../lib/mcp-inquiry-performance-host-proof.mjs";

const connectionId = "demo-mysql";
const input = { measures: ["superstore_orders.total_sales"] };
const data = { connectionId, headers: ["total_sales"], rows: [[99]] };
const query = "mcp__lucy__data_query_run";
const legacy = "mcp__lucy__lucy_query";
const schema = "mcp__lucy__data_schema_get";
const placeholder = "DeferredToolPlaceholder";
const call = (id, name = query, args = input) => ({ type: "assistant", message: {
  content: [{ type: "tool_use", id, name, input: args }]
} });
const reply = (id, content = JSON.stringify(data), extra = {}) => ({ type: "user", message: {
  content: [{ type: "tool_result", tool_use_id: id, content, ...extra }]
} });
const events = [call("q"), reply("q")];
function run(...lines) {
  const proof = createHostToolProof({ connectionId });
  for (const line of lines) proof.observe(typeof line === "string" ? line : JSON.stringify(line));
  return proof.finish();
}

test("canonical and legacy calls require one local, paired, connection-bound result", () => {
  assert.ok(isLucyQuery(query) && isLucyQuery(legacy));
  assert.ok(!isLucyQuery(schema) && !isLucyQuery("mcp__other__lucy_query"));
  assert.throws(() => createHostToolProof({}), /connectionId/);
  const receipt = run(call("schema", schema, {}), reply("schema", "metadata"), ...events,
    call("legacy", legacy, { connection_id: connectionId }), reply("legacy", [{ type: "text", text: JSON.stringify(data) }]));
  assert.equal(receipt.ok, true);
  assert.equal(receipt.queryCount, 2);
  assert.deepEqual(receipt.queries, [{ input, data }, { input: { connection_id: connectionId }, data }]);
  assert.equal(receipt.receipts.length, 3);
});

test("an answer or echoed user text is never query proof, even when it contains the exact payload", () => {
  const receipt = run({ type: "result", result: JSON.stringify(data) },
    { type: "assistant", message: { content: [{ type: "text", text: JSON.stringify(data) }] } });
  assert.deepEqual(receipt.queries, []);
  assert.equal(receipt.queryCount, 0);
  assert.equal(run(call("r"), reply("r", { arbitrary: data })).ok, false);
});

test("non-Lucy tools, incomplete calls, invalid receipts or mixed origins invalidate the entire turn", () => {
  for (const [reason, ...extra] of [
    ["missing_result", call("miss")],
    ["unpaired_result", reply("other")],
    ["duplicate_result", reply("q")],
    ["duplicate_call", call("q", legacy)],
    ["invalid_call_id", call("")],
    ["conflicting_result_identity", call("n"), reply("n", data, { name: schema })],
    ["unexpected_tool_role", { ...call("user"), type: "user" }],
    ["external_tool", call("h", "Bash"), reply("h")],
    ["external_tool", call("h", "mcp__other__data_query_run"), reply("h")],
    ["external_tool", call("h", "ToolSearch"), reply("h", "not executed", { is_error: true })],
    ["external_tool", { type: "assistant", message: { content: [{ type: "server_tool_use" }] } }],
    ["malformed_event", '{"type":"assistant"'],
    ["foreign_connection", call("x", schema, { connectionId: "other" }), reply("x", "metadata")],
    ["connection_alias_conflict", call("x", query, { connection_id: "other", connectionId }), reply("x")],
    ["query_alias_conflict", call("x", query, { source: "foo", sourceName: "bar" }), reply("x")],
    ["foreign_connection", call("x"), reply("x", { ...data, connectionId: null })],
    ["missing_connection", call("x"), reply("x", { headers: data.headers, rows: data.rows })],
    ["connection_alias_conflict", call("x"), reply("x", { ...data, connection_id: "elsewhere" })],
    ["invalid_error_flag", call("x"), reply("x", data, { is_error: "false" })]
  ]) {
    const receipt = run(...events, ...extra);
    assert.ok(receipt.issues.includes(reason), JSON.stringify(receipt.issues));
    assert.equal(receipt.ok, false);
    assert.equal(receipt.sourceVerified, false);
    assert.deepEqual(receipt.queries, []);
  }
});

test("an unpaired placeholder, its name alone, generic errors and success replies cannot prove non-execution", () => {
  for (const replies of [[], [reply("p", "not executed", { is_error: true })], [reply("p", data)], [reply("wrong")]]) {
    const receipt = run(...events, call("p", placeholder, {}), ...replies);
    assert.equal(receipt.ok, false);
    assert.equal(receipt.unexecutedCount, 0);
    assert.deepEqual(receipt.queries, []);
    assert.equal(receipt.receipts.at(-1).tool, "placeholder");
  }
});

test("paired Lucy errors remain failures even after a verified query and carry no raw diagnostics", () => {
  const receipt = run(call("private-a"), reply("private-a", "参数合同 example-private", { is_error: true }),
    call("private-b", schema), reply("private-b", { isError: true, error: "private" }), ...events,
    call("private-c"), reply("private-c", [{ type: "text", text: JSON.stringify({ ...data, success: false }) }]));
  assert.equal(receipt.ok, false);
  assert.equal(receipt.sourceVerified, true);
  assert.equal(receipt.toolErrorCount, 3);
  assert.deepEqual(receipt.errors, ["input", "other_tool", "other_query"]);
  const { queries, ...safe } = receipt;
  assert.deepEqual(queries, [{ input, data }]);
  assert.doesNotMatch(JSON.stringify(safe), /private|total_sales|参数合同|demo-mysql/);
});

test("only the matched block can supply results and contradictory mirrors are rejected", () => {
  assert.equal(run(call("m"), reply("m", { structuredContent: data, content: [{ text: JSON.stringify(data) }] })).ok, true);
  assert.equal(run(call("m"), { ...reply("m", "unparsed"), tool_use_result: data }).ok, false);
  assert.equal(run(call("m"), { ...reply("m"), tool_use_result: { ...data, connectionId: "other" } }).ok, false);
  assert.equal(run(call("m"), reply("m", { data, structuredContent: { ...data, rows: [[8]] } })).ok, false);
  assert.equal(run(call("m"), reply("m", { data: { connection_id: connectionId, headers: [], rows: [] } })).ok, true);
});

test("partial tool announcements require the complete corresponding call, and state never crosses turns", () => {
  const partial = { type: "stream_event", event: { type: "content_block_start", content_block: {
    type: "tool_use", id: "q", name: query
  } } };
  assert.equal(run(partial, ...events).ok, true);
  assert.equal(run(partial).ok, false);
  assert.equal(run(partial, call("q", legacy), reply("q")).ok, false);
  assert.equal(run(reply("q")).ok, false);
  const proof = createHostToolProof({ connectionId });
  proof.observe(JSON.stringify(call("q")));
  assert.equal(proof.finish(), proof.finish());
  assert.throws(() => proof.observe(JSON.stringify(reply("q"))), /sealed/);
});

test("pipe decoding preserves UTF-8, events arriving after exit and a final unterminated JSON line", async () => {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
  const lines = [];
  const pending = defaultRunProcess({ onLine: line => lines.push(line) }, () => child);
  const first = JSON.stringify(call("q"));
  const last = JSON.stringify(reply("q", { ...data, rows: [["是"]] }));
  const buffer = Buffer.from(last);
  const split = buffer.indexOf("是") + 1;
  child.stdout.write(first + "\n\n");
  child.stdout.write(buffer.subarray(0, split));
  child.emit("exit", 0);
  child.stdout.end(buffer.subarray(split));
  child.stderr.end("提示");
  child.emit("close", 0);
  const output = await pending;
  assert.equal(output.completed, true);
  assert.equal(output.stdout, first + "\n\n" + last);
  assert.equal(output.stderr, "提示");
  assert.deepEqual(lines, [first, last]);
  assert.deepEqual(run(...lines).queries[0].data.rows, [["是"]]);
});

test("business rows, schema fields and descriptions are never interpreted as nested host receipts", () => {
  const metadata = { connectionId, data: { error: "field" }, content: [{ status: "error" }] };
  const queryData = { ...metadata, headers: ["error"], rows: [["error"]] };
  const result = run(call("s", schema), reply("s", JSON.stringify(metadata)), call("q"), reply("q", queryData));
  assert.equal(result.ok, true);
  assert.deepEqual(result.queries[0].data, queryData);
});

test("terminal host errors cannot pass and are not attributed to Lucy or classified as transient", () => {
  for (const extra of [{ is_error: true }, { subtype: "error_during_execution" }, { api_error_status: 429 }]) {
    const proof = run(...events, { type: "result", result: "answer", ...extra });
    assert.equal(proof.ok, false);
    assert.equal(proof.reason, "host_error");
    assert.equal(proof.sourceVerified, true);
    assert.equal(proof.toolErrorCount, 0);
    assert.equal(proof.queries.length, 1);
  }
});

test("a source receipt cannot green an unmatched answer or erase a failed tool call", () => {
  const answer = { verdict: "correct", reason: "rows_checked" };
  assert.equal(gateHostTurn(run(...events), answer, 0).verdict, "correct");
  assert.equal(gateHostTurn(run(...events), { verdict: "unknown" }, 0).verdict, "unknown");
  assert.equal(gateHostTurn(run(), answer, 0).reason, "missing_initial_query");
  assert.equal(gateHostTurn(run(), answer, 2).verdict, "correct");
  assert.equal(gateHostTurn(run(call("q")), answer, 1).verdict, "unknown");
  assert.equal(gateHostTurn(run(call("q", "mcp__other__query")), answer, 0).verdict, "wrong");
  const failed = gateHostTurn(run(call("bad"), reply("bad", "sensitive", { is_error: true }), ...events), answer, 0);
  assert.equal(failed.verdict, "wrong");
  assert.equal(failed.summary.verifiedQueries, 1);
  assert.doesNotMatch(JSON.stringify(failed), /sensitive|total_sales|superstore|demo-mysql|\b99\b/);
});
