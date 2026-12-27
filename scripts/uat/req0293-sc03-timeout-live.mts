// REQ-0293 SC-03 timeout-branch live harness (isolated Docker fixture only).
// Runs the REAL patched probe module -> REAL ktx CLI -> LIVE PostgreSQL / MySQL.
import { probeObjectExistence } from "/app/webui/server/object-existence-probe.ts";
import { readConnections } from "/app/webui/server/project.ts";

const projectRoot = "/data/lucy";
const mode = process.argv[2] ?? "pg-timeout";
const conns = await readConnections(projectRoot);
function need(id: string) {
  const c = conns.find((item) => item.id === id);
  if (!c) throw new Error("missing connection: " + id);
  return c;
}

const scenarios: Record<string, { conn: string; schema: string; table: string; note: string }> = {
  "pg-control": {
    conn: "req0293-pg-timeout-t",
    schema: "dataforai",
    table: "superstore_orders",
    note: "no lock; probe SQL completes inside the 1s query_timeout_ms deadline"
  },
  "pg-timeout": {
    conn: "req0293-pg-timeout-t",
    schema: "dataforai",
    table: "superstore_orders",
    note: "another PG session holds pg_catalog.pg_namespace ACCESS EXCLUSIVE; probe SQL exceeds query_timeout_ms=1000 and KTX returns canonical query exceeded 1s"
  },
  "mysql-guard": {
    conn: "req0293-mysql-timeout",
    schema: "dataforai",
    table: "t_keep",
    note: "ktx sql read-only guard rejects SHOW CREATE TABLE before reaching MySQL (finding registration only)"
  }
};

const s = scenarios[mode];
if (!s) throw new Error("unknown mode: " + mode);
const conn = need(s.conn);
const started = Date.now();
const result = await probeObjectExistence(projectRoot, conn, s.schema, s.table);
const elapsedMs = Date.now() - started;
console.log(JSON.stringify({
  mode,
  projectRoot,
  generatedAt: new Date().toISOString(),
  connectionId: conn.id,
  driver: conn.driver,
  wireProtocol: conn.wireProtocol,
  schema: s.schema,
  table: s.table,
  elapsedMs,
  result,
  note: s.note
}, null, 2));
