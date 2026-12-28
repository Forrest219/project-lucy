// Read-only MIP preflight. Neither role is modified. Only the fixed assertion
// summary may leave this process. Never include response bodies or exception text.
import { randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parse } from "yaml";
import { resolveTokenRef } from "../../e2e/lib/mcp-compatibility-client.mjs";
import { loadQuestionBank } from "../../e2e/run-mcp-inquiry-performance.mjs";

const connection = "demo-mysql";
const orders = "superstore_orders", returns = "superstore_returns", people = "superstore_people";
const sources = [orders, returns, people];
const original = "env:COMPAT_TOKEN_READONLY", extended = "env:COMPAT_TOKEN_SCHEMA_MYSQL";
const tools = {
  canonical: { base: ["data_catalog_list", "data_query_run"], read: "data_schema_get",
    optional: ["data_session_begin", "data_session_continue"] },
  legacy: { base: ["lucy_catalog", "connection_list", "lucy_query"], read: "lucy_read_source",
    optional: ["lucy_begin_question", "lucy_continue_question"] }
};
const same = (xs, ys) => Array.isArray(xs) && xs.length === ys.length &&
  new Set(xs).size === xs.length && ys.every(y => xs.includes(y));
class Stop extends Error {}
function requireCheck(ok, code) {
  if (!ok) throw new Stop(code);
}
const options = () => ({ redirect: "error", signal: AbortSignal.timeout(30000) });

function readTokens(file) {
  const stat = statSync(file);
  requireCheck(stat.isFile() && !(stat.mode & 0o077), "fixture_permissions");
  const doc = JSON.parse(readFileSync(file, "utf8"));
  return doc.tokens ?? doc;
}

function fixtureSchema() {
  const read = file => parse(readFileSync(new URL("../../../examples/docker-demo/project-template/semantic-layer/demo-mysql/" + file, import.meta.url), "utf8"));
  const tables = read("_schema/dataforai.yaml").tables;
  const overlay = read(orders + ".yaml");
  return { tables, overlay };
}

async function session(fetcher, token, profile) {
  let sid;
  async function rpc(method, params) {
    const id = method === "notifications/initialized" ? undefined : randomUUID();
    const res = await fetcher("http://127.0.0.1:57217/mcp", { ...options(), method: "POST",
      headers: { authorization: "Bearer " + token, accept: "application/json, text/event-stream",
        "content-type": "application/json", "x-mcp-tool-profile": profile, ...(sid ? { "mcp-session-id": sid } : {}) },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) });
    requireCheck(res.ok, "mcp_http");
    if (method === "initialize") {
      sid = res.headers.get("mcp-session-id");
      requireCheck(sid, "no_session");
    }
    const text = await res.text();
    if (!id) {
      requireCheck(!text.trim() || (res.status === 202 && text.trim() === "Accepted"), "notification_ack");
      return;
    }
    const lines = text.split(/\r?\n/).filter(line => line.startsWith("data:"));
    const packets = lines.length ? lines.map(line => JSON.parse(line.slice(5))) : [JSON.parse(text)];
    const matched = packets.filter(packet => packet.id === id && packet.jsonrpc === "2.0");
    requireCheck(matched.length === 1 && !matched[0].error && matched[0].result, "mcp_rpc");
    return matched[0].result;
  }
  await rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {},
    clientInfo: { name: "uat-0207-schema-boundary", version: "1" } });
  await rpc("notifications/initialized", {});
  const list = await rpc("tools/list", {});
  requireCheck(!list.nextCursor && Array.isArray(list.tools), "tool_list");
  return { names: list.tools.map(t => t.name), call: (name, args) => rpc("tools/call", { name, arguments: args }) };
}

function payload(result) {
  requireCheck(!result.isError, "unexpected_tool_failure");
  return result.structuredContent ?? JSON.parse(result.content[0].text);
}

function denial(result, scope) {
  const reason = result.data?.reason;
  const allowed = scope
    ? ["source_not_found", "unknown_or_forbidden_connection", "table_forbidden", "capability_forbidden"]
    : ["tool_forbidden", "tool_forbidden_global", "tool_absolute_deny"];
  requireCheck(result.isError === true && allowed.includes(reason), "no_explicit_denial");
  requireCheck(!/["'](?:yaml|columns|rows|joins|measures)["']\s*:/.test(JSON.stringify(result).replaceAll('\\"', '"')) &&
    !result.content?.some(c => /^\s*(?:yaml|columns|rows|joins|measures)\s*:/m.test(c.text)),
    "denial_contains_data");
  return reason;
}

function catalog(result) {
  const data = payload(result);
  requireCheck(same(data.connections, [connection]) && same(data.sources?.map(s => s.sourceName), sources) &&
    data.sources.every(s => s.connectionId === connection && s.schema === "dataforai"), "catalog_scope");
  const hints = JSON.stringify(data.examples ?? []);
  return { exactScope: true, legacyHint: /\blucy_(read_source|query)\b/.test(hints), schemaHint: /\bdata_schema_get\b/.test(hints) };
}

function verifyDefinition(result, source, { tables, overlay }) {
  const carrier = payload(result);
  const doc = typeof carrier.yaml === "string" ? parse(carrier.yaml, { maxAliasCount: 0 }) : carrier;
  const table = tables[source];
  requireCheck((carrier.sourceName ?? doc.name) === source && (!doc.name || doc.name === source) &&
    (!carrier.connectionId || carrier.connectionId === connection) &&
    doc.table === table.table, "definition_identity");
  const columns = [...table.columns, ...(source === orders ? overlay.columns : [])];
  requireCheck(Array.isArray(doc.columns) && columns.every(c => doc.columns.some(actual => actual.name === c.name)),
    "incomplete_columns");
  const summary = { columns: doc.columns.length, completeColumns: true };
  if (source !== orders) return summary;
  const normalize = value => String(value ?? "").toLowerCase().replace(/[\s`]/g, "").replaceAll("dataforai.", "");
  const formula = value => normalize(value).replaceAll(orders + ".", "");
  requireCheck(overlay.measures.every(expected => doc.measures?.some(m =>
    m.name === expected.name && formula(m.expr) === formula(expected.expr))), "incomplete_measures");
  requireCheck(same(overlay.joins.map(j => j.to), [returns, people]) &&
    overlay.joins.every(expected => doc.joins?.some(j =>
      j.to === expected.to && (j.source === undefined || j.source === expected.source) && j.relationship === expected.relationship &&
      normalize(j.on) === normalize(expected.on))), "incomplete_joins");
  return { ...summary, measures: doc.measures.length, completeMeasures: true, ordersReturns: true, ordersPeople: true };
}

export async function checkBoundary({ candidate, file, fetcher = fetch, bank = loadQuestionBank } = {}) {
  const result = { at: new Date().toISOString(), status: "FAIL", stage: "health", warnings: [] };
  try {
    const health = await fetcher("http://127.0.0.1:55217/api/health", options());
    const data = (await health.json()).data;
    requireCheck(health.ok && /^[0-9a-f]{40}$/.test(candidate) && data?.gitSha === candidate &&
      data.ktxRuntime?.ready === true, "candidate_mismatch");
    result.candidate = candidate;
    result.stage = "fixtures";
    const cases = bank().cases.filter(c => ["QB-FOLLOW-03", "QB-JOIN-01"].includes(c.id));
    requireCheck(same(cases.map(c => c.id), ["QB-FOLLOW-03", "QB-JOIN-01"]) &&
      cases.every(c => c.identities.find(i => i.expect.outcome === "allow")?.tokenRef === original &&
        same(c.connectionIds, [connection])), "bank_mismatch");
    const query = cases.find(c => c.id === "QB-FOLLOW-03").mcpControls[0].query;
    requireCheck(query.connectionId === connection && same(query.measures, [orders + ".total_sales"]) &&
      same(query.filters, []) && same(Object.keys(query), ["connectionId", "measures", "filters"]), "control_mismatch");
    const schema = fixtureSchema();
    const tokens = readTokens(file);
    const low = resolveTokenRef(original, tokens).token;
    const high = resolveTokenRef(extended, tokens).token;
    requireCheck(low && high && low !== high, "distinct_fixtures");
    const sessions = {};
    for (const profile of ["legacy", "canonical"]) {
      result.stage = profile;
      const left = await session(fetcher, low, profile);
      const right = await session(fetcher, high, profile);
      const { base, optional, read } = tools[profile];
      requireCheck(base.every(name => left.names.includes(name)) && left.names.every(name =>
        base.includes(name) || optional.includes(name)) && same(right.names, [...left.names, read]), "tool_delta");
      result[profile] = { readonlySchema: false, positiveSchema: true, onlyReadAdded: true,
        readonlyCount: left.names.length, positiveCount: right.names.length };
      if (profile === "canonical") Object.assign(sessions, { readonly: left, positive: right });
    }
    for (const [role, { call }] of Object.entries(sessions)) {
      result.stage = role + "_catalog";
      const checks = result[role] = { catalog: catalog(await call("data_catalog_list", {})), definitions: {} };
      if (checks.catalog.legacyHint) result.warnings.push(role + "_legacy_catalog_alias");
      for (const source of sources) {
        result.stage = role + "_" + source;
        const response = await call("data_schema_get", { connection_id: connection, source });
        checks.definitions[source] = role === "readonly" ? denial(response, false) : verifyDefinition(response, source, schema);
      }
      if (role === "positive") {
        result.stage = "outside_source";
        checks.outside = denial(await call("data_schema_get", { connection_id: connection, source: "superstore_wide_30d" }), true);
        result.stage = "outside_connection";
        checks.ops = denial(await call("data_schema_get", { connection_id: "lucy-ops", source: "ops_calls" }), true);
      }
      result.stage = role + "_recovery";
      const { connectionId, ...args } = query;
      const legal = payload(await call("data_query_run", { connection_id: connectionId, ...args }));
      requireCheck(legal.connectionId === connection && legal.headers?.length === 1 && legal.rows?.length === 1 &&
        Array.isArray(legal.rows[0]) && legal.rows[0].length === 1 && /^[+-]?\d+(?:\.\d+)?$/.test(String(legal.rows[0][0])), "query_recovery");
      checks.queryRecovered = true;
    }
    result.stage = "positive_detail";
    const args = { connection_id: connection, dimensions: [{field: returns + ".order_id"}],
      filters: [{field: returns + ".is_deleted", op: "eq", value: 0},
        {field: returns + ".returned", op: "eq", value: "是"}],
      order_by: [{field: returns + ".order_id", direction: "asc"}], limit: 100 };
    const detail = payload(await sessions.positive.call("data_query_run", args));
    result.stage = "positive_detail_aggregate";
    const aggregate = payload(await sessions.positive.call("data_query_run", {
      ...args, measures: [{expr: "count(superstore_returns.id)", name: "return_rows"}]
    }));
    // The small demo seed contains exactly 60 distinct, non-deleted returns.
    requireCheck(detail.connectionId === connection && aggregate.connectionId === connection &&
      detail.rows?.length === 60 && aggregate.rows?.length === 60 &&
      new Set(detail.rows.map(r => r[0])).size === 60 && detail.rows.every((r, i) =>
        r.length === 1 && typeof r[0] === "string" && r[0] === aggregate.rows[i][0] &&
        Number(aggregate.rows[i][1]) === 1), "detail_aggregate_mismatch");
    result.positive.detailAndAggregate = true;
    result.status = "PASS";
    result.stage = "complete";
  } catch (error) {
    result.reason = error instanceof Stop ? error.message : "invalid_response_or_transport";
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await checkBoundary({ candidate: process.env.UAT_EXPECTED_CANDIDATE, file: process.env.UAT_COMPAT_TOKEN_FILE });
  console.log(JSON.stringify(result));
  if (result.status !== "PASS") process.exitCode = 1;
}
