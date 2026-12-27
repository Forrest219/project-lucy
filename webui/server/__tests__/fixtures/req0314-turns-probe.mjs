// Offline probe for the /turns worker. Run from webui in either checkout:
// node --import tsx server/__tests__/fixtures/req0314-turns-probe.mjs
// --site-scale reproduces row counts (not customer payloads or hardware).
// Add --pair for two in-flight requests and --month for the long-window arm.
// Database startup normally precedes serving. Only pass --lazy-schema to
// reproduce the earlier harness where the first request did this work.
// "Cold" means a fresh Worker, not eviction of the OS disk cache.
// This fixture registers only the audited route family on a Fastify instance
// without a listener. The synthetic open actor does not test HTTP authorization.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { cpus, freemem, loadavg, tmpdir, totalmem } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import Fastify from "fastify";

const flags = process.argv.slice(2);
assert.ok(flags.every(f => ["--site-scale", "--pair", "--month", "--lazy-schema"].includes(f)));
const scale = flags.includes("--site-scale");
const shape = scale
  ? { calls: 470641, inferred: 454959, events: 820698 }
  : { calls: 21000, inferred: 20884, events: 42000 };
if (scale) {
  const disk = statfsSync(tmpdir());
  assert.ok(disk.bavail * disk.bsize > 4 * 1024 ** 3, "Insufficient free space for isolated scale data");
}

function hostTicks() {
  return cpus().reduce((sum, {times}) => {
    sum.busy += times.user + times.nice + times.sys + times.irq;
    sum.idle += times.idle;
    return sum;
  }, { busy: 0, idle: 0 });
}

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
    const { calls, inferred, events } = shape;
    const seedStart = performance.now();
    const ops = i => "op-" + String(i).padStart(scale ? 34 : 6, "0");

    // The last 150 calls include 34 inferred turns. No reported turns or
    // historical calls should be hydrated for this page. The 20k historical
    // operation prefix exercises the former unconditional ledger prefetch.
    db.transaction(() => {
      if (scale) {
        const reported = db.prepare(`INSERT INTO conversation_turns
          (turn_id,user_id,client,question_summary,question_source,created_at,
           capture_path,question_text,question_text_suppressed,question_truncated,
           question_original_length,inquiry_base_access_class)
          VALUES (?, 'fixture','claude-code','q','reported_tool',?,
                  'begin','qu',0,0,2,'interactive')`);
        for (let i = 0; i < 100; i++) {
          reported.run("lucy_bulk_" + i, new Date(since - 86_400_000 - i).toISOString());
        }
      }
      const call = db.prepare(`INSERT INTO access_log
        (ts, user_id, tool, outcome, duration_ms, request_id, operation_id, call_access_class, lucy_turn_id)
        VALUES (?, 'fixture', 'lucy_query', 'ok', 12, ?, ?, 'interactive', ?)`);
      const turn = db.prepare(`INSERT INTO inferred_turns
        (inferred_turn_id, user_id, started_at, ended_at, call_count, business_call_count,
         tool_summary, source_summary, question_summary, confidence, evidence_json, created_at, updated_at)
        VALUES (?, 'fixture', ?, ?, 1, 1, '["lucy_query"]','[]', 'synthetic', 'high', '{}', ?, ?)`);
      const link = db.prepare("INSERT INTO inferred_turn_access_logs (inferred_turn_id, access_log_id) VALUES (?, ?)");
      for (let i = 0; i < calls; i++) {
        const age = calls - i;
        // For the scale arm match 150/34 in the short window, 391/99
        // in the last day and 413438 calls in the month.
        const time = age <= 150 ? now - age * 1000
          : !scale ? since - age * 1000
          : age <= 391 ? since - (age - 150) * 100000
          : age <= 413438 ? now - 172800000 - (age - 391) * 5000
          : now - 3153600000 - age;
        const ts = new Date(time).toISOString();
        const linked = !scale ? age <= 34 || age > 150
          : age <= 150 ? age <= 34 : age <= 391 ? age <= 215 : age <= inferred + 292;
        const { lastInsertRowid } = call.run(ts, "r-" + i, ops(i), scale && !linked ? "lucy_bulk_" + (i % 100) : null);
        if (!linked) continue;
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
          VALUES (?, ?, 'commit', 'fixture', 'ui_admin', ?, ?)`);
        const payload = " ".repeat(scale ? 228 : 0) + "{}";
        for (let i = 0; i < events; i++) event.run("e-" + i, ops((i * 3571) % calls), payload, now - i);
      })();
      const counts = {
        calls: db.prepare("SELECT count(*) FROM access_log").pluck().get(),
        inferred: db.prepare("SELECT count(*) FROM inferred_turns").pluck().get(),
        events: ledger.prepare("SELECT count(*) FROM security_events").pluck().get()
      };
      assert.deepEqual(counts, shape);
      const dbBytes = db => db.pragma("page_count", { simple: true }) * db.pragma("page_size", { simple: true });
      console.log(JSON.stringify({ counts, seedMs: Math.round(performance.now() - seedStart),
        auditBytes: dbBytes(db), securityBytes: dbBytes(ledger),
        logicalCores: cpus().length, hostMiB: Math.round(totalmem() / 2**20), node: process.version }));
    } finally {
      ledger.close();
    }

    app.addHook("onRequest", async request => { request.lucyAdmin = { authMode: "open" }; });
    admin.registerAuditRoutes(app);
    await app.ready();
    // Both versions call this in server/index.ts before listening. The
    // fixture has already opened the proxy connection in order to seed.
    // Existing DB caches and async background index builds are not reset.
    const indexes = () => db.prepare(`SELECT count(*) FROM sqlite_master
      WHERE type='index' AND name IN ('idx_al_trace_cover','idx_al_probe_turn')`).pluck().get();
    const initialIndexes = indexes();
    const lazySchema = flags.includes("--lazy-schema");
    if (!lazySchema) {
      const { warmAuditDatabases } = await import("../../admin/audit-warmup.ts");
      const startup = await warmAuditDatabases();
      console.log(JSON.stringify({ startup, initialIndexes, indexes: indexes() }));
    }
    const failures = [];
    const timeout = worker.auditTraceReadWorkerTimeoutMs();
    assert.equal(timeout, 8000, "Requires default production Worker deadline");
    let round = 0;
    for (const [window, accessClass] of [
      ["short", "interactive"], ["short", "all"],
      ...(flags.includes("--month") ? [["month", "all"]] : [])
    ]) {
      const span = window === "short" ? since : now - 30 * 86400000;
      // Month contains 413438 calls; 292 lack an inferred turn, plus
      // the fixture's 100 reported turns. No estimate or partial page.
      const expected = window === "month" ? (scale ? 413246 : inferred) : (accessClass === "all" ? 34 : 0);
      const query = new URLSearchParams({
        traceSchema: "1", source: "all", since: new Date(span).toISOString(),
        hours: "24", limit: "50", offset: "0", accessClass
      });
      for (const parallel of flags.includes("--pair") ? [1, 2] : [1]) {
        await worker.resetAuditTraceReadWorkerForTests();
        for (const phase of ["cold", "warm"]) {
          await wait(250);
          let lag = 0;
          let created = 0;
          const onWorker = () => { created++; };
          process.on("worker", onWorker);
          const before = hostTicks();
          const cpu = process.cpuUsage();
          const start = performance.now();
          let last = start;
          const tick = () => {
            const t = performance.now();
            lag = Math.max(lag, t - last - 10);
            last = t;
          };
          const timer = setInterval(tick, 10);
          const answer = [];
          try {
            await Promise.all(Array.from({length: parallel}, async (_, n) => {
              const t = performance.now();
              const res = await app.inject({ method: "GET", url: "/api/admin/audit/turns?" + query });
              const ms = Math.round(performance.now() - t);
              const { data, error } = res.json();
              const rows = data?.entries?.length;
              const valid = res.statusCode === 200 && !error && !data?.partialScan &&
                data?.totalExact !== false && data?.total === expected && rows === Math.min(expected, 50);
              answer.push({ n, status: res.statusCode, ms, code: error?.code, total: data?.total, rows, valid });
              if (!valid || ms >= timeout) failures.push({ round, n });
            }));
          } finally {
            tick();
            clearInterval(timer);
            process.off("worker", onWorker);
          }
          const usage = process.cpuUsage(cpu);
          const wallMs = Math.round(performance.now() - start);
          const after = hostTicks();
          const busy = after.busy - before.busy;
          const total = busy + after.idle - before.idle;
          const cpuMs = Math.round((usage.user + usage.system) / 1000);
          // Host CPU tick counters are too coarse for very short intervals.
          const otherCpuPct = wallMs >= 100 && total > 0
            ? Math.round(100 * Math.max(0, busy - cpuMs) / total) : null;
          if (created !== (phase === "cold" ? 1 : 0)) failures.push({ round, created });
          console.log(JSON.stringify({ round, window, accessClass, parallel, phase, created, answer,
            lazySchema, indexes: indexes(),
            wallMs, maxLagMs: Math.round(lag),
            procCpuMs: cpuMs, otherCpuPct,
            rssMiB: Math.round(process.memoryUsage.rss() / 2**20),
            freeMiB: Math.round(freemem() / 2**20), load1: loadavg()[0].toFixed(2) }));
          round++;
        }
      }
    }
    assert.deepEqual(failures, []);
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
