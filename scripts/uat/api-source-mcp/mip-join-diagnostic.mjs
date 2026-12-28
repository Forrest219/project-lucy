// Isolated, read-only QB-JOIN-01 comparison. No replay logs or model calls.
// Each arm gets its own session; never write parameters, answers or raw errors.
import { randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { loadQuestionBank } from "../../e2e/run-mcp-inquiry-performance.mjs";

const connectionId = "demo-mysql";
const dimensions = [
  { field: "superstore_orders.region", name: "region" },
  { field: "superstore_people.regional_manager", name: "regional_manager" }
];
const measures = ["total_sales", "order_count"].map(name => ({ name }));
const qualified = measures.map(({ name }) => ({ name: "superstore_orders." + name }));
const segments = ["superstore_orders.active_rows"];
const original = {
  connectionId, dimensions, measures, segments: ["active_rows"],
  filters: [{ field: "superstore_people.is_deleted", op: "eq", value: 0 }],
  order_by: [{ field: "total_sales", direction: "desc" }], limit: 100
};
const both = { ...original, measures: qualified, segments };
const { order_by: _order, ...noOrder } = both;
const { filters: _deleted, ...noPeopleFilter } = noOrder;
const template = {
  connectionId, measures: qualified.map(m => m.name),
  dimensions: dimensions.map(({ field }) => ({ field })), filters: []
};
const earlyArms = {
  needsSource: { connectionId, measures: ["total_sales"] },
  needsCountSource: { connectionId, measures: ["count(*)"] }
};
const arms = {
  unqualified: original,
  measuresOnly: { ...original, measures: qualified },
  segmentsOnly: { ...original, segments },
  both,
  qualifiedOrder: { ...both, order_by: [{ field: "superstore_orders.total_sales", direction: "desc" }] },
  noOrder, noPeopleFilter, template
};

function check(condition) {
  if (!condition) throw Error("preflight failed");
}

async function truth() {
  const control = loadQuestionBank().cases.find(c => c.id === "QB-JOIN-01").mcpControls[0].query;
  check(isDeepStrictEqual(template, control));
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(":memory:");
  try {
    // Only the checked-in owner seed is evaluated, never SQL from a tool.
    const seed = readFileSync(new URL("../../../examples/docker-demo/mysql/01-init.sql", import.meta.url), "utf8");
    db.exec(seed.replaceAll(" ON UPDATE CURRENT_TIMESTAMP", ""));
    const groups = db.prepare(`SELECT o.region, p.regional_manager AS manager, ROUND(SUM(o.sales),4) AS sales
      FROM superstore_orders o LEFT JOIN superstore_people p ON p.region=o.region
      GROUP BY o.region, p.regional_manager`).all();
    check(groups.length > 0 && groups.every(g => g.manager && Number.isFinite(g.sales)));
    return groups;
  } finally { db.close(); }
}

const normalize = s => String(s ?? "").toLowerCase().replace(/[\s`]/g, "").replaceAll("dataforai.", "");
function correct(payload, groups, sorted) {
  const { headers, rows, sql, totalRows } = payload;
  if (payload.connectionId !== connectionId || !Array.isArray(headers) || !Array.isArray(rows) ||
    rows.length !== groups.length || (totalRows !== undefined && totalRows !== rows.length)) return false;
  const compiled = normalize(sql);
  if (!/superstore_orders\.region=superstore_people\.region|superstore_people\.region=superstore_orders\.region/.test(compiled)) return false;
  const region = headers.indexOf("region"), manager = headers.indexOf("regional_manager");
  const sales = headers.findIndex(header => {
    const alias = normalize(header);
    return /^\w+$/.test(alias) && [",", "from"].some(end => compiled.includes("sum(superstore_orders.sales)as" + alias + end));
  });
  if (region < 0 || manager < 0 || sales < 0) return false;
  const remaining = [...groups];
  let last = Infinity;
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== headers.length || row[sales] == null) return false;
    const amount = Number(row[sales]);
    const index = remaining.findIndex(g => g.region === row[region] && g.manager === row[manager] && Math.abs(amount - g.sales) < 1e-6);
    if (index < 0 || (sorted && amount > last)) return false;
    remaining.splice(index, 1);
    last = amount;
  }
  return !remaining.length;
}

const publicReasons = new Set([
  "invalid_arguments", "invalid_measure_field", "invalid_dimension_field", "invalid_filter_field",
  "filter_field_is_segment", "ambiguous_order_by_alias", "unsupported_order_by_alias_granularity",
  "ambiguous_field", "source_ambiguity_gate", "source_not_found", "unresolved_source_refs",
  "explicit_table_required", "table_forbidden", "capability_forbidden", "tool_forbidden",
  "unknown_or_forbidden_connection", "question_budget_exhausted", "query_concurrency_exceeded",
  "upstream_error", "upstream_tool_error", "execution_unavailable", "unknown"
]);

const options = () => ({ redirect: "error", signal: AbortSignal.timeout(30000) });
// Keep the unfiltered template verdict separate. The active_rows segment
// compiles into conditional measures, so check it against the active seed.
export function verifyActiveJoin(payload, truth, sorted) {
  if (!truth.activeQuery(payload, "manager", truth.data)) return false;
  const { headers, rows } = payload;
  if (!headers.includes("order_count")) return false;
  const i = headers.indexOf("total_sales");
  return !sorted || rows.every((row, n) => !n || Number(row[i]) <= Number(rows[n - 1][i]));
}

async function attempt(fetcher, token, used, args, groups, truthActive, recover) {
  let session;
  async function rpc(method, params) {
    const id = method === "notifications/initialized" ? undefined : randomUUID();
    const res = await fetcher("http://127.0.0.1:57217/mcp", { ...options(), method: "POST",
      headers: { authorization: "Bearer " + token, "content-type": "application/json",
        accept: "application/json, text/event-stream", "x-mcp-tool-profile": "canonical",
        ...(session ? { "mcp-session-id": session } : {}) },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) });
    check(res.ok);
    if (method === "initialize") {
      session = res.headers.get("mcp-session-id");
      check(session && !used.has(session));
      used.add(session);
    }
    const wire = await res.text();
    if (!id) {
      check(!wire.trim() || (res.status === 202 && wire.trim() === "Accepted"));
      return;
    }
    const lines = wire.split(/\r?\n/).filter(line => line.startsWith("data:"));
    const packets = lines.length ? lines.map(line => JSON.parse(line.slice(5))) : [JSON.parse(wire)];
    const matching = packets.filter(p => p.jsonrpc === "2.0" && p.id === id);
    check(matching.length === 1);
    const { result, error } = matching[0];
    if (method === "tools/call" && error?.data?.reason) return { isError: true, data: error.data };
    check(result && !error);
    return result;
  }
  await rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {},
    clientInfo: { name: "uat-0207-join-control", version: "1" } });
  await rpc("notifications/initialized", {});
  const list = await rpc("tools/list", {});
  const names = list.tools.map(t => t.name);
  const needed = ["data_catalog_list", "data_schema_get", "data_query_run"];
  check(!list.nextCursor && needed.every(n => names.includes(n)) &&
    names.every(n => needed.includes(n) || n === "data_session_begin" || n === "data_session_continue"));
  const result = await rpc("tools/call", { name: "data_query_run", arguments: args });
  if (result.isError) {
    if (args === earlyArms.needsSource || args === earlyArms.needsCountSource) {
      const visible = result.content?.[0]?.text ?? "";
      const expected = args === earlyArms.needsSource ? "explicit_table_required" : "count_without_source";
      let parsed;
      try { parsed = JSON.parse(visible); } catch { /* rendered text response */ }
      const reason = result.data?.reason ?? parsed?.reason;
      const guided = reason === expected && visible.includes("source.segment") &&
        visible.includes("关联") && visible.includes("同一") &&
        !/lucy_query|lucy_read_source|lucy_catalog/.test(visible);
      const retry = await rpc("tools/call", { name: "data_query_run", arguments: template });
      const recovered = !retry.isError && correct(
        retry.structuredContent ?? JSON.parse(retry.content[0].text), groups, false);
      return { ok:false, reason: reason === expected ? expected : "unexpected", guided, recovered };
    }
    const code = result.data?.reason;
    const failure = { ok: false, reason: publicReasons.has(code) ? code : "unknown", correct: false };
    if (recover && args === original) {
      const info = result.data;
      failure.guided = code === "invalid_arguments" && info.detail_reason === "unqualified_segment" &&
        info.retryable === false && info.recovery?.action === "fix_input" &&
        info.recovery?.executionStatus === "not_executed" &&
        info.feedback?.category === "input" && String(result.content?.[0]?.text).includes("source.segment") &&
        !/superstore_|active_rows|lucy_query|lucy_read_source/.test(JSON.stringify(result));
      // Same session, same projections and filter. Change only the segment qualifier.
      const retry = await rpc("tools/call", { name: "data_query_run", arguments: arms.segmentsOnly });
      failure.recovered = !retry.isError && verifyActiveJoin(
        retry.structuredContent ?? JSON.parse(retry.content[0].text), truthActive, true);
    }
    return failure;
  }
  const payload = result.structuredContent ?? JSON.parse(result.content[0].text);
  const outcome = { ok: true, reason: null, correct: correct(payload, groups, !!args.order_by) };
  if (truthActive && args.segments) outcome.activeCorrect = verifyActiveJoin(payload, truthActive, !!args.order_by);
  return outcome;
}

export async function diagnose({ candidate, file, fetcher = fetch, checkActive = false, recover = false, early = false }) {
  const report = { completed: false, templateCorrect: false, cases: {} };
  try {
    const health = await fetcher("http://127.0.0.1:55217/api/health", options());
    const info = (await health.json()).data;
    check(health.ok && /^[0-9a-f]{40}$/.test(candidate) && info.gitSha === candidate && info.ktxRuntime?.ready === true);
    const stat = statSync(file);
    check(stat.isFile() && !(stat.mode & 0o077));
    const fixture = JSON.parse(readFileSync(file, "utf8"));
    const token = (fixture.tokens ?? fixture).COMPAT_TOKEN_SCHEMA_MYSQL;
    check(typeof token === "string" && token.trim());
    const groups = await truth();
    let truthActive;
    if (checkActive || recover) {
      const { owner, activeQuery } = await import("./mip-agent-active-segment.mjs");
      const { data, seedSha256 } = owner();
      truthActive = { activeQuery, data };
      report.activeSeedSha256 = seedSha256;
    }
    const used = new Set();
    for (const [key, args] of Object.entries(early ? { ...arms, ...earlyArms } : arms)) report.cases[key] = await attempt(fetcher, token.trim(), used, args, groups, truthActive, recover);
    report.completed = true;
    report.templateCorrect = report.cases.template.correct;
  } catch {
    // Keep prior checks and fail closed without emitting private diagnostics.
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await diagnose({ candidate: process.env.UAT_EXPECTED_CANDIDATE, file: process.env.UAT_COMPAT_TOKEN_FILE, checkActive: process.argv.includes("--active"), recover: process.argv.includes("--recover"), early: process.argv.includes("--early") });
  console.log(JSON.stringify(result));
  if (process.argv.includes("--early") && Object.keys(earlyArms).some(key =>
    !result.cases[key]?.guided || !result.cases[key]?.recovered)) process.exitCode = 1;
  if (!result.completed || !result.templateCorrect || (process.argv.includes("--recover") &&
    (!result.cases.unqualified.guided || !result.cases.unqualified.recovered))) process.exitCode = 1;
}
