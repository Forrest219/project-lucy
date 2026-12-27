// Offline probe for the /turns worker. Run from webui in either checkout:
// node --import tsx server/__tests__/fixtures/req0314-turns-probe.mjs
// This fixture registers only the audited route family on a Fastify instance
// without a listener. The synthetic open actor does not test HTTP authorization.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import Fastify from "fastify";

const root = mkdtempSync(join(tmpdir(), "req0314-turns-"));
try {
  writeFileSync(join(root, "ktx.yaml"), "connections: {}\n");
  process.env.KTX_PROJECT_ROOT = root;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = join(root, "audit.sqlite");
  const proxy = await import("../../proxy/audit.ts");
  const admin = await import("../../admin/audit.ts");
  const security = await import("../../security/instance.ts");
  const worker = await import("../../admin/audit-trace-read-worker-client.ts");
  const app = Fastify();
  try {
    proxy.resetLiveIngressForTests();
    proxy.attachTraceReadOwnerAdapter();
    // Fail before opening or seeding any non-fixture database.
    const path = await security.securityStorePath();
    assert.equal(path, join(root, ".ktx-ui", "security.sqlite"));
    const db = await proxy.getAuditDatabase();
    assert.equal(db.name, process.env.LUCY_AUDIT_DB);
    assert.ok((await security.getSecurityStore()).ok);
    const now = Date.now();
    const since = now - 47_520_000;
    const calls = 21_000;
    const ops = i => "op-" + String(i).padStart(6, "0");

    // The last 150 calls include 34 inferred turns. No reported turns or
    // historical calls should be hydrated for this page. The 20k historical
    // operation prefix exercises the former unconditional ledger prefetch.
    db.transaction(() => {
      const call = db.prepare(`INSERT INTO access_log
        (ts, user_id, tool, outcome, duration_ms, request_id, operation_id, call_access_class)
        VALUES (?, 'fixture', 'lucy_query', 'ok', 12, ?, ?, 'interactive')`);
      const turn = db.prepare(`INSERT INTO inferred_turns
        (inferred_turn_id, user_id, started_at, ended_at, call_count, business_call_count,
         tool_summary, source_summary, question_summary, confidence, evidence_json, created_at, updated_at)
        VALUES (?, 'fixture', ?, ?, 1, 1, '["lucy_query"]','[]', 'synthetic', 'high', '{}', ?, ?)`);
      const link = db.prepare("INSERT INTO inferred_turn_access_logs (inferred_turn_id, access_log_id) VALUES (?, ?)");
      for (let i = 0; i < calls; i++) {
        const age = calls - i;
        const ts = new Date(age <= 150 ? now - age * 1000 : since - age * 1000).toISOString();
        const { lastInsertRowid } = call.run(ts, "r-" + i, ops(i));
        if (age > 34 && age <= 150) continue;
        const id = "inf_turn_" + i;
        turn.run(id, ts, ts, ts, ts);
        link.run(id, lastInsertRowid);
      }
    })();
    const ledger = new Database(path, { fileMustExist: true });
    try {
      ledger.transaction(() => {
        const event = ledger.prepare(`INSERT INTO security_events
          (event_id, operation_id, phase, actor, actor_type, result_summary, created_at)
          VALUES (?, ?, 'commit', 'fixture', 'ui_admin', '{}', ?)`);
        for (let i = 0; i < calls * 2; i++) event.run("e-" + i, ops(i % calls), now - i);
      })();
    } finally {
      ledger.close();
    }

    app.addHook("onRequest", async request => { request.lucyAdmin = { authMode: "open" }; });
    admin.registerAuditRoutes(app);
    await app.ready();
    for (const [round, accessClass] of ["all", "all", "interactive"].entries()) {
      const query = new URLSearchParams({
        traceSchema: "1", source: "all", since: new Date(since).toISOString(),
        hours: "24", limit: "50", offset: "0", accessClass
      });
      const start = performance.now();
      const res = await app.inject({ method: "GET", url: "/api/admin/audit/turns?" + query });
      const ms = Math.round(performance.now() - start);
      const { data, error } = res.json();
      console.log(JSON.stringify({ round, accessClass, status: res.statusCode, ms,
        code: error?.code, total: data?.total, rows: data?.entries?.length }));
      assert.equal(res.statusCode, 200);
      assert.equal(data.entries.length, data.total);
      if (accessClass === "all") assert.equal(data.total, 34);
    }
  } finally {
    await app.close();
    await worker.resetAuditTraceReadWorkerForTests();
    admin.resetAuditDbForTests();
    proxy.closeAuditDb();
    security.closeSecurityStore();
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
