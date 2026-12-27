// REQ-0293 SC-03 timeout diagnostics (isolated fixture only).
import { runSql } from "/app/webui/server/ktx.ts";
import { probeObjectExistence } from "/app/webui/server/object-existence-probe.ts";
import { readConnections } from "/app/webui/server/project.ts";
const root = "/data/lucy";
const conns = await readConnections(root);
const need = (id: string) => { const c = conns.find((x) => x.id === id); if (!c) throw new Error("no conn " + id); return c; };
const out: Record<string, unknown> = {};
// A: PG statement_timeout (query_timeout_ms=1000) surfaced through ktx
const a = await runSql(root, "req0293-timeout-t", "SELECT count(*) FROM pg_catalog.pg_class", { timeoutMs: 8000, maxRows: 50 });
out.ktxStatementTimeout = { ok: a.ok, exitCode: a.exitCode, latencyMs: a.latencyMs, stderr: a.stderr, stdoutTail: a.stdout.slice(-400) };
out.probeWithStatementTimeout = await probeObjectExistence(root, need("req0293-timeout-t"), "dataforai", "superstore_orders");
// B: probe execFile timeout (8000ms) while ktx deadline default 30s
const b = await runSql(root, "req0293-timeout", "SELECT count(*) FROM pg_catalog.pg_class", { timeoutMs: 8000, maxRows: 50 });
out.ktxExecFileTimeout = { ok: b.ok, exitCode: b.exitCode, latencyMs: b.latencyMs, stderr: b.stderr.slice(0, 500) };
out.probeWithExecFileTimeout = await probeObjectExistence(root, need("req0293-timeout"), "dataforai", "superstore_orders");
console.log(JSON.stringify(out, null, 2));