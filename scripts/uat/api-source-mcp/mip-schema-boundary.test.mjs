import test from "node:test";
import { strict as assert } from "node:assert";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parse, stringify } from "yaml";
import { checkBoundary } from "./mip-schema-boundary.mjs";
import { loadQuestionBank } from "../../e2e/run-mcp-inquiry-performance.mjs";

const candidate = "d".repeat(40);
const connectionId = "demo-mysql";
const privateText = "DO_NOT_REPORT";
const read = file => parse(readFileSync(new URL("../../../examples/docker-demo/project-template/semantic-layer/demo-mysql/" + file, import.meta.url), "utf8"));
const tables = read("_schema/dataforai.yaml").tables;
const overlay = read("superstore_orders.yaml");
const ok = structuredContent => ({ structuredContent });
const text = data => ({ content: [{ type: "text", text: JSON.stringify(data) }] });
const denied = reason => ({ isError: true, data: { reason }, content: [{ type: "text", text: privateText }] });

async function probe(t, fault) {
  const root = mkdtempSync(join(tmpdir(), "mip-schema-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "fixtures.json");
  const original = privateText + "-readonly", schema = privateText + "-schema";
  writeFileSync(file, JSON.stringify({ tokens: { COMPAT_TOKEN_READONLY: original,
    COMPAT_TOKEN_SCHEMA_MYSQL: fault === "same" ? original : schema } }), { mode: 0o600 });
  const calls = [];
  const bank = () => {
    const doc = loadQuestionBank();
    if (fault === "bank") doc.cases.find(c => c.id === "QB-JOIN-01").identities[0].tokenRef = "env:COMPAT_TOKEN_SCHEMA_MYSQL";
    return doc;
  };
  async function fetcher(url, options) {
    assert.equal(options.redirect, "error");
    if (url.endsWith("/api/health")) {
      assert.equal(url, "http://127.0.0.1:55217/api/health");
      return Response.json({ data: { gitSha: fault === "candidate" ? privateText : candidate, ktxRuntime: { ready: true } } });
    }
    assert.equal(url, "http://127.0.0.1:57217/mcp");
    const { method, id, params } = JSON.parse(options.body);
    const high = options.headers.authorization === "Bearer " + schema;
    if (!high) assert.equal(options.headers.authorization, "Bearer " + original);
    const legacy = options.headers["x-mcp-tool-profile"] === "legacy";
    const sid = privateText + "-" + high + "-" + legacy;
    const reply = result => {
      const packet = { id, jsonrpc: "2.0", result };
      if (method === "initialize") return Response.json(packet, { headers: { "mcp-session-id": sid } });
      return new Response("data: " + JSON.stringify(packet) + "\n\ndata: " + JSON.stringify({ jsonrpc: "2.0", method: "notifications/progress" }) + "\n\n");
    };
    if (method === "initialize") return reply({ instructions: privateText });
    assert.equal(options.headers["mcp-session-id"], sid);
    if (method === "notifications/initialized") {
      assert.equal(id, undefined);
      return new Response(null, { status: 202 });
    }
    if (method === "tools/list") {
      const names = legacy ? ["lucy_query", "connection_list", "lucy_catalog"] : ["data_catalog_list", "data_query_run"];
      if (high || fault === "low_list") names.push(legacy ? "lucy_read_source" : "data_schema_get");
      if (fault === "extra" && !legacy && high) names.push("gov_schema_manifest_apply");
      if (fault === "freshness" && legacy && high) names.push("lucy_freshness");
      if (fault === "both") names.push("data_query_explain");
      return reply({ tools: names.map(name => ({ name })) });
    }
    assert.equal(method, "tools/call");
    const { name, arguments: args } = params;
    calls.push({ high, name });
    if (name === "data_catalog_list") {
      const sources = Object.keys(tables).map(sourceName => ({ sourceName, connectionId, schema: "dataforai" }));
      if (fault === "scope") sources.push({ sourceName: privateText, connectionId, schema: "dataforai" });
      return reply(text({ connections: [connectionId], sources, examples: ["Call lucy_read_source with " + privateText] }));
    }
    if (name === "data_schema_get") {
      const source = args.source;
      if (!high) {
        if (fault === "low_read") return reply(ok({ yaml: privateText }));
        if (fault === "leak") return reply({ ...denied("tool_forbidden"), ...text({ yaml: privateText }) });
        return reply(denied(fault === "bad_reason" ? "execution_unavailable" : "tool_forbidden"));
      }
      if (!tables[source]) {
        if (fault === "ops" && args.connection_id === "lucy-ops") return reply(ok({ yaml: privateText }));
        return reply(denied("source_not_found"));
      }
      const extra = source === overlay.name ? overlay : {};
      const doc = structuredClone({ name: source, ...tables[source], ...extra,
        columns: [...tables[source].columns, ...(extra.columns ?? [])] });
      if (fault === "candidate_edge" && doc.joins) doc.joins[0].source = "candidate";
      if (fault === "predicate" && doc.joins) doc.joins[1].on = privateText;
      if (fault === "columns") doc.columns.pop();
      if (fault === "measure" && doc.measures) doc.measures[0].expr = "count(*)";
      const carrier = { sourceName: source, yaml: stringify(doc) };
      return reply(source === overlay.name ? ok(carrier) : text(carrier));
    }
    assert.equal(name, "data_query_run");
    if (args.dimensions) {
      assert.ok(high);
      if (fault === "not_synced") return reply(denied("field_exposure_unavailable"));
      const rows = Array.from({length:60}, (_,i) => args.measures ?
        [String(i), fault === "wrong_count" ? 2 : 1] : [String(i)]);
      return reply(ok({connectionId, rows}));
    }
    assert.deepEqual(args, { connection_id: connectionId, measures: ["superstore_orders.total_sales"], filters: [] });
    if (fault === "transport") throw Error(privateText);
    return reply(ok({ connectionId, headers: ["total_sales"], rows: fault === "empty" ? [] : [["12345.6789"]], sql: privateText }));
  }
  const report = await checkBoundary({ candidate, file, bank, fetcher });
  assert.doesNotMatch(JSON.stringify(report), /DO_NOT_REPORT|12345\.6789|Bearer |"rows"|"sql"/);
  return { report, calls };
}

test("MIP paired inventory, protected denials and complete KTX YAML with stale catalog hints only warned", async t => {
  const { report, calls } = await probe(t);
  assert.equal(report.status, "PASS", JSON.stringify(report));
  assert.equal(report.warnings.length, 2);
  assert.equal(report.positive.definitions.superstore_orders.ordersPeople, true);
  assert.equal(report.positive.definitions.superstore_orders.ordersReturns, true);
  assert.equal(report.readonly.queryRecovered && report.positive.queryRecovered, true);
  assert.equal(calls.filter(c => c.name === "data_schema_get").length, 8);
  assert.deepEqual(calls.filter(c => c.name === "data_query_run").map(c => c.high), [false, true, true, true]);
  assert.equal(report.positive.detailAndAggregate, true);
});

for (const [fault, code] of Object.entries({
  candidate: "candidate_mismatch", same: "distinct_fixtures", bank: "bank_mismatch",
  low_list: "tool_delta", extra: "tool_delta", both: "tool_delta", freshness: "tool_delta",
  scope: "catalog_scope", low_read: "no_explicit_denial", bad_reason: "no_explicit_denial",
  leak: "denial_contains_data", candidate_edge: "incomplete_joins", predicate: "incomplete_joins",
  columns: "incomplete_columns", measure: "incomplete_measures", ops: "no_explicit_denial",
  not_synced: "unexpected_tool_failure", wrong_count: "detail_aggregate_mismatch",
  empty: "query_recovery", transport: "invalid_response_or_transport"
})) test("MIP preflight rejects " + fault + " without raw evidence", async t => {
  const { report } = await probe(t, fault);
  assert.equal(report.status, "FAIL");
  assert.equal(report.reason, code);
});
