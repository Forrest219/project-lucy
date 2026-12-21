// REQ-0293 SC-03 unknown-branch fault-injection harness (isolated Docker fixture only).
// Runs the REAL probe module against the LIVE Postgres demo DB via the REAL ktx CLI.
import { probeObjectExistence, probeObjectsExistenceBatch } from "/app/webui/server/object-existence-probe.ts";
import { readConnections } from "/app/webui/server/project.ts";

const projectRoot = "/data/lucy";
const mode = process.argv[2] ?? "all";
const conns = await readConnections(projectRoot);
const byId = new Map(conns.map((c) => [c.id, c]));
function need(id: string) {
  const c = byId.get(id);
  if (!c) throw new Error("missing connection: " + id);
  return c;
}
const records: Array<Record<string, unknown>> = [];
function rec(scenario: string, connectionId: string, schema: string, table: string, result: unknown, expect: string) {
  records.push({ scenario, connectionId, schema, table, result, expect });
}

if (mode === "all") {
  const demo = need("demo-postgres");
  rec("control_exists", demo.id, "dataforai", "superstore_orders",
    await probeObjectExistence(projectRoot, demo, "dataforai", "superstore_orders"), "exists");
  rec("control_missing", demo.id, "dataforai", "req0293_absent_table",
    await probeObjectExistence(projectRoot, demo, "dataforai", "req0293_absent_table"), "missing");
  rec("permission_denied_no_select", "req0293-nosel", "dataforai", "superstore_orders",
    await probeObjectExistence(projectRoot, need("req0293-nosel"), "dataforai", "superstore_orders"),
    "unknown(permission_denied, detail=pg:no_select_privilege)");
  rec("permission_denied_no_schema_usage", "req0293-nousage", "dataforai", "superstore_orders",
    await probeObjectExistence(projectRoot, need("req0293-nousage"), "dataforai", "superstore_orders"),
    "unknown(permission_denied)");
  rec("permission_denied_error_text", "req0293-noconnect", "dataforai", "superstore_orders",
    await probeObjectExistence(projectRoot, need("req0293-noconnect"), "dataforai", "superstore_orders"),
    "unknown(permission_denied) via pg error text");
  const smallBatch = await probeObjectsExistenceBatch(projectRoot, demo, "dataforai",
    ["superstore_orders", "superstore_people", "superstore_returns", "req0293_absent_00"], { maxObjects: 2 });
  records.push({ scenario: "truncated_max_objects_on_branch", connectionId: demo.id, schema: "dataforai",
    maxObjects: 2, inputCount: 4, expect: "index 0..1 probed, index 2..3 unknown(truncated)",
    entries: [...smallBatch.entries()].map(([k, v]) => ({ table: k, result: v })) });
  const many = ["superstore_orders"];
  for (let i = 0; i < 51; i += 1) many.push("req0293_absent_" + String(i).padStart(2, "0"));
  const started = Date.now();
  const batch = await probeObjectsExistenceBatch(projectRoot, demo, "dataforai", many);
  const elapsedMs = Date.now() - started;
  const entries = [...batch.entries()].map(([k, v]) => ({ table: k, result: v }));
  records.push({ scenario: "truncated_default_bounds_52_candidates", connectionId: demo.id, schema: "dataforai",
    inputCount: many.length, elapsedMs, defaultMaxObjects: 50, defaultBudgetMs: 10000,
    expect: "index 0 exists, probed candidates missing, remaining unknown(truncated)", entries });
  const budgetBatch = await probeObjectsExistenceBatch(projectRoot, demo, "dataforai",
    ["superstore_orders", "superstore_people", "superstore_returns"], { budgetMs: 1 });
  records.push({ scenario: "truncated_budget_ms_on_branch", connectionId: demo.id, schema: "dataforai",
    budgetMs: 1, expect: "index 0 probed, rest unknown(truncated)",
    entries: [...budgetBatch.entries()].map(([k, v]) => ({ table: k, result: v })) });
} else if (mode === "timeout") {
  const t = need("req0293-timeout-t");
  rec("timeout_statement_timeout", "req0293-timeout-t", "dataforai", "superstore_orders",
    await probeObjectExistence(projectRoot, t, "dataforai", "superstore_orders"),
    "unknown(timeout) while pg_class is ACCESS EXCLUSIVE locked");
} else {
  throw new Error("unknown mode: " + mode);
}

console.log(JSON.stringify({ mode, projectRoot, generatedAt: new Date().toISOString(), records }, null, 2));