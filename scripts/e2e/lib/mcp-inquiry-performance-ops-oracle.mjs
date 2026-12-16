import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { compareRows } from "./mcp-inquiry-performance-demo-oracle.mjs";

const W0 = "sql:lucy-ops.ops_calls.tool_call_deny_last7_d21";
const W1 = "builder:ops_agents.configured_population";
const DUAL = "sql:dual-conn.demo-mysql-and-lucy-ops-separate";

// Only fixed, read-only queries against the isolated UAT instance. The
// snapshot id is a bound parameter. No request SQL, tokens or event bodies
// cross the container boundary.
function readSnapshot({ mode, snapshotId, eventId, fromDay, endDay }) {
  const Database = require("/app/node_modules/better-sqlite3");
  const db = new Database("/data/lucy/.ktx-ui/audit.sqlite", { readonly: true, fileMustExist: true });
  db.exec("BEGIN");
  try {
    if (mode === "population") {
      return db.prepare("SELECT COUNT(*) agent_count, SUM(available_token_count) available_token_count FROM ops_agents WHERE snapshot_id = ?").get(snapshotId);
    }
    const head = db.prepare("SELECT MAX(event_id) eventId, MAX(date(ts)) endDay, date(MAX(ts), '-6 days') fromDay FROM ops_calls").get();
    if (mode === "start") return head;
    const window = mode === "tools" ? " AND date(ts) BETWEEN ? AND ?" : "";
    const args = mode === "tools" ? [eventId, fromDay, endDay] : [eventId];
    const initial = db.prepare("SELECT tool, COUNT(*) call_count, SUM(outcome = 'denied') denied_count FROM ops_calls WHERE event_id <= ?" + window + " GROUP BY tool").all(...args);
    const changes = db.prepare("SELECT tool, outcome = 'denied' denied FROM ops_calls WHERE event_id > ?" + window + " ORDER BY event_id").all(...args);
    return { head, initial, changes };
  } finally {
    db.close();
  }
}

function probe(container, args) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*-lucy-1$/.test(container ?? "")) return null;
  try {
    const script = `process.stdout.write(JSON.stringify((${readSnapshot})(JSON.parse(process.argv[1]))))`;
    return JSON.parse(execFileSync("docker", ["exec", container, "node", "-e", script, JSON.stringify(args)], {
      encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 15000
    }));
  } catch {
    return null;
  }
}

export function prepareOpsControl(plan, container, read = probe) {
  const ref = plan?.oracle?.ref;
  if (![W0, W1, DUAL].includes(ref)) return null;
  const { control } = plan;
  const query = { ...control.query };
  const before = ref === W1 ? null : read(container, { mode: "start" });
  if (ref === W1) {
    // The proxy only materializes a governance snapshot for an explicit source.
    query.sourceName = "ops_agents";
  } else if (ref === W0 && before?.endDay && before.fromDay) {
    query.filters = [
      { field: "ops_calls.call_day", op: "gte", value: before.fromDay },
      { field: "ops_calls.call_day", op: "lte", value: before.endDay }
    ];
  }
  return { ref, control: { ...control, query }, before, read: (args) => read(container, args) };
}

// W0 is live. Require an exact prefix of the append-only event stream,
// including every tool and denial count, not independent min/max allowances.
function checkPrefix(payload, before, after, grouped, details) {
  if (!after || after.head.endDay !== before.endDay || after.head.eventId < before.eventId) return "not_verifiable";
  const rows = new Map(after.initial.map((row) => [row.tool, { ...row }]));
  let total = after.initial.reduce((n, row) => n + row.call_count, 0);
  const col = payload?.headers?.indexOf("call_count");
  if (!(col >= 0) || !Array.isArray(payload.rows)) return "not_verifiable";
  const reported = payload.rows.reduce((n, row) => n + Number(row?.[col]), 0);
  const delta = reported - total;
  details.start = before;
  details.end = after.head;
  details.initial = after.initial;
  details.changes = after.changes;
  if (!Number.isInteger(delta) || delta < 0 || delta > after.changes.length) return "mismatched";
  for (const { tool, denied } of after.changes.slice(0, delta)) {
    const row = rows.get(tool) ?? { tool, call_count: 0, denied_count: 0 };
    row.call_count++;
    row.denied_count += denied;
    rows.set(tool, row);
    total++;
  }
  return compareRows(payload, grouped ? [...rows.values()] : [{ call_count: total }], "lucy-ops");
}

/** Run after both MCP clocks have stopped, leaving first failures intact. */
export function reconcileOpsJourney(journey, context) {
  if (!context || journey?.correctness !== "unknown" || journey.outcome !== "correct") return;
  const { ref, before, read } = context;
  const calls = journey.mcpCalls.filter((c) => c.tool === "lucy_query");
  if (calls.length !== (ref === DUAL ? 2 : 1) || calls.some((c) => !c.parsed?.ok)) return;
  const payload = calls.at(-1).payload;
  const details = {};
  let status = "not_verifiable";
  if (ref === W1) {
    const snapshotId = /\bsnapshot_id["`\]]?\s*=\s*'([a-f0-9-]{36})'/i.exec(payload?.sql)?.[1];
    const population = snapshotId && read({ mode: "population", snapshotId });
    if (population?.agent_count > 0 && Number.isInteger(population.available_token_count)) {
      details.snapshotId = snapshotId;
      details.population = population;
      status = compareRows(payload, [population], "lucy-ops");
    }
  } else if (Number.isInteger(before?.eventId) && before.endDay && before.fromDay) {
    const after = read({ ...before, mode: ref === W0 ? "tools" : "total" });
    status = checkPrefix(payload, before, after, ref === W0, details);
    if (ref === DUAL) {
      const baseline = JSON.parse(readFileSync(new URL("../../../examples/docker-demo/mysql/_baseline.json", import.meta.url), "utf8"));
      const orders = compareRows(calls[0].payload, [{ order_count: baseline.measures.order_count }], "demo-mysql");
      details.orders = orders;
      if (status !== "mismatched" && orders !== "matched") status = orders;
    }
  }
  journey.oracle = { status, ref, details, reason: status === "matched" ? null : "ops_oracle_" + status };
  if (status === "matched") {
    journey.correctness = "correct";
    journey.firstCorrectResultMs = Math.max(0, calls[0].endedAtMs - journey.questionStartedAt);
    journey.finalCorrectAnswerMs = journey.mcpJourneyMs;
  } else if (status === "mismatched") {
    journey.outcome = "wrong_answer";
    journey.correctness = "incorrect";
    journey.errorClass = "oracle_mismatch";
  }
}
