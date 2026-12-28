// Offline probe for the /turns worker. Run from webui in either checkout:
// node --import tsx server/__tests__/fixtures/req0314-turns-probe.mjs
// --site-scale reproduces row counts (not customer payloads or hardware).
// Add --pair for two in-flight requests and --month for the long-window arm.
// --day adds the 24-hour all-class window to --site-scale.
// --profile-sql observes Worker startup, completed reads and a running read
// at termination. It adds timing overhead.
// --inject-event-lag is an explicit lean-only negative control. It waits
// 180ms per read on the first /turns job's synthetic databases (ledger/audit). The CLI still exits
// nonzero on *any* failed HTTP request, including a reproduced timeout.
// --wide requires --site-scale and >=16 GiB scratch. It pads args_summary
// to approximate the audit file size. No DB path can be supplied by callers.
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
import { spawnSync } from "node:child_process";
import Database from "better-sqlite3";
import Fastify from "fastify";

const flags = process.argv.slice(2);
assert.ok(flags.every(f => ["--daily-month", "--site-scale", "--pair", "--month", "--lazy-schema", "--profile-sql", "--wide", "--day", "--inject-event-lag", "--cancel"].includes(f)));
const daily = flags.includes("--daily-month");
assert.ok(!daily || flags.length === 1, "lean offline matrix runs alone");
// One fresh process per arm. Independent copies of the same deterministic fixture.
const matrix = ["trace", "legacy"].flatMap(b => ["interactive", "all"].map(c => ["month", c, b]));
const arm = process.env.REQ0327_ARM;
if (daily && arm === undefined) {
  const watermark = Date.now();
  for (const i of matrix.keys()) {
    const child = spawnSync(process.execPath, [...process.execArgv, ...process.argv.slice(1)], {
      stdio: "inherit", env: {...process.env, REQ0327_ARM: String(i), REQ0327_UNTIL: String(watermark)}
    });
    if (child.status !== 0) process.exitCode = 1;
  }
  process.exit(process.exitCode ?? 0);
}
if (daily) assert.match(arm, /^[0-3]$/);
const scale = flags.includes("--site-scale");
assert.ok(!flags.includes("--day") || scale, "24h requires --site-scale");
const wide = flags.includes("--wide");
assert.ok(!wide || scale, "wide rows require --site-scale");
const injectLag = flags.includes("--inject-event-lag");
assert.ok(!injectLag || (flags.length === 1), "negative control runs alone on lean synthetic data");
const cancel = flags.includes("--cancel");
assert.ok(!cancel || flags.length === 1, "--cancel runs alone on lean synthetic data");
const shape = scale
  ? { calls: 470641, inferred: 454959, events: 820698 }
  : { calls: 21000, inferred: 20884, events: 42000 };
if (scale) {
  const disk = statfsSync(tmpdir());
  assert.ok(disk.bavail * disk.bsize > (wide ? 16 : 4) * 1024 ** 3, "Insufficient free space for isolated scale data");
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
  const readJobs = (injectLag || flags.includes("--profile-sql") || cancel)
    ? (await import("./req0314-turns-timing.mjs")).profileTurns(root, injectLag) : null;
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
    const now = daily ? Number(process.env.REQ0327_UNTIL) : Date.now();
    const since = now - 47_520_000;
    const { calls, inferred, events } = shape;
    const seedStart = performance.now();
    const ops = i => "op-" + String(i).padStart(scale ? 34 : 6, "0");

    // The last 150 calls include 34 inferred turns. No reported turns or
    // historical calls should be hydrated for this page. The 20k historical
    // operation prefix exercises the former unconditional ledger prefetch.
    const padding = wide ? " ".repeat(8576) + "{}" : null;
    const seed = db.transaction((start, end) => {
      if (scale && start === 0) {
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
        (ts, user_id, tool, outcome, duration_ms, request_id, operation_id, call_access_class, lucy_turn_id, args_summary)
        VALUES (?, 'fixture', 'lucy_query', 'ok', 12, ?, ?, 'interactive', ?, ?)`);
      const turn = db.prepare(`INSERT INTO inferred_turns
        (inferred_turn_id, user_id, started_at, ended_at, call_count, business_call_count,
         tool_summary, source_summary, question_summary, confidence, evidence_json, created_at, updated_at)
        VALUES (?, 'fixture', ?, ?, 1, 1, '["lucy_query"]','[]', 'synthetic', 'high', '{}', ?, ?)`);
      const link = db.prepare("INSERT INTO inferred_turn_access_logs (inferred_turn_id, access_log_id) VALUES (?, ?)");
      for (let i = start; i < end; i++) {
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
        const { lastInsertRowid } = call.run(ts, "r-" + i, ops(i), scale && !linked ? "lucy_bulk_" + (i % 100) : null, padding);
        if (!linked) continue;
        const id = "inf_turn_" + i;
        turn.run(id, ts, ts, ts, ts);
        link.run(id, lastInsertRowid);
      }
    });
    // Limit WAL growth for wide fixtures. The query still sees every row.
    const batch = wide ? 20000 : calls;
    for (let start = 0; start < calls; start += batch) {
      seed(start, Math.min(calls, start + batch));
      if (wide) console.error("fixture rows", Math.min(calls, start + batch));
    }
    // Match the optional base-class fixture in audit-inquiry-trace-contract.test.ts.
    // NULL historical rows would leave the trace interactive arm empty.
    if (daily || flags.includes("--month")) {
      if (!db.pragma("table_info(inferred_turns)").some(r => r.name === "inquiry_base_access_class")) {
        db.exec("ALTER TABLE inferred_turns ADD COLUMN inquiry_base_access_class TEXT");
      }
      db.exec("UPDATE inferred_turns SET inquiry_base_access_class='interactive'");
    }
    const ledger = new Database(path, { fileMustExist: true });
    try {
      ledger.transaction(() => {
        const event = ledger.prepare(`INSERT INTO security_events
          (event_id, operation_id, phase, actor, actor_type, result_summary, created_at)
          VALUES (?, ?, 'commit', 'fixture', 'ui_admin', ?, ?)`);
        const payload = " ".repeat(scale ? 228 : 0) + "{}";
        for (let i = 0; i < events; i++) event.run("e-" + i, ops((i * 3571) % calls), payload, now - i);
      })();
      const operationIndex = ledger.prepare(
        "SELECT count(*) FROM sqlite_master WHERE type='index' AND name='idx_security_events_operation'"
      ).pluck().get();
      assert.equal(operationIndex, 1);
      const plan = ledger.prepare(`EXPLAIN QUERY PLAN SELECT * FROM security_events
        WHERE operation_id IN (${Array(400).fill("?").join(",")}) AND seq <= ? ORDER BY seq ASC`)
        .all(...Array.from({length: 400}, (_, i) => ops(i)), events)
        .map(({ detail }) => detail);
      const counts = {
        calls: db.prepare("SELECT count(*) FROM access_log").pluck().get(),
        inferred: db.prepare("SELECT count(*) FROM inferred_turns").pluck().get(),
        events: ledger.prepare("SELECT count(*) FROM security_events").pluck().get()
      };
      assert.deepEqual(counts, shape);
      const dbBytes = db => db.pragma("page_count", { simple: true }) * db.pragma("page_size", { simple: true });
      console.log(JSON.stringify({ counts, wide, operationIndex, plan, seedMs: Math.round(performance.now() - seedStart),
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
      const afterWarmupBytes = db.pragma("page_count", { simple: true }) * db.pragma("page_size", { simple: true });
      console.log(JSON.stringify({ startup, initialIndexes, indexes: indexes(), afterWarmupBytes }));
    }
    const failures = [];
    const timeout = worker.auditTraceReadWorkerTimeoutMs();
    assert.equal(timeout, 8000, "Requires default production Worker deadline");
    const { heavyWorkTicketCounts } = await import("../../runtime/heavy-work-capacity.ts");
    const permits = () => heavyWorkTicketCounts().byClass.audit_trace_read;
    let round = 0;
    // REQ-0327. Same seeded DB, actor and immutable UTC watermark for both handlers.
    for (const [window, accessClass, branch = "trace"] of daily
      ? [matrix[Number(arm)]]
      : [
      ...(injectLag ? [] : [["short", "interactive"]]), ["short", "all"],
      ...(flags.includes("--day") ? [["day", "all"]] : []),
      ...(flags.includes("--month")
        ? [
          ["month", "interactive", "trace"], ["month", "all", "trace"],
          ["month", "interactive", "legacy"], ["month", "all", "legacy"]
        ]
        : [])
    ]) {
      const span = window === "short" ? since : now - (window === "day" ? 1 : 30) * 86400000;
      // Month contains 413438 calls; 292 lack an inferred turn, plus
      // the fixture's 100 reported turns. No estimate or partial page.
      const baseClassSet = daily || flags.includes("--month");
      const expected = window === "month" ? (scale ? 413246 : inferred)
        : window === "day" ? 99
        : (baseClassSet || accessClass === "all" ? 34 : 0);
      const query = new URLSearchParams({
        traceSchema: "1", source: "all", since: new Date(span).toISOString(),
        hours: window === "month" ? "720" : "24", limit: "50", offset: "0", accessClass
      });
      if (daily || window === "month") {
        query.set("until", new Date(now).toISOString());
      }
      if (window === "month" && branch === "legacy") query.delete("traceSchema");
      let pageToken;
      for (const parallel of flags.includes("--pair") ? [1, 2] : [1]) {
        await worker.resetAuditTraceReadWorkerForTests();
        let terminated = false;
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
              if (daily && branch === "trace") pageToken = data?.traceRead?.readToken;
              const rows = data?.entries?.length;
              const keysOk = !(daily || window === "month") || data?.entries?.every((r, j) =>
                r.id === "inf_turn_" + (calls - 1 - j - (j >= 34 ? 116 : 0)));
              const valid = keysOk && res.statusCode === 200 && !error && !data?.partialScan &&
                data?.totalExact !== false && data?.total === expected && rows === Math.min(expected, 50);
              answer.push({ n, status: res.statusCode, ms, code: error?.code,
                retryAfter: res.headers["retry-after"], total: data?.total, rows, valid, ...(daily && {keysOk, until:now}) });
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
          if (branch === "trace" && created !== (phase === "cold" || terminated ? 1 : 0)) failures.push({ round, created });
          const jobs = readJobs?.();
          if (jobs && branch === "trace" && jobs.length !== answer.filter(a => a.code !== "AUDIT_QUERY_BUSY").length) {
            failures.push({ round, reason: "missing-profile" });
          }
          if (injectLag && (jobs.length !== 1 ||
            (round === 0 ? jobs[0].injectedWaits < 1 : jobs[0].injectedWaits !== 0))) {
            failures.push({ round, reason: "unexpected-fault-scope" });
          }
          const beforeSettle = permits();
          const settleStart = performance.now();
          while (permits().running + permits().waiting && performance.now() - settleStart < 2000) await wait(10);
          const afterSettle = permits();
          if (afterSettle.running || afterSettle.waiting) failures.push({ round, reason: "permit-leak" });
          const settleMs = Math.round(performance.now() - settleStart);
          const observed = terminated ? "recovery" : phase;
          terminated = jobs?.some(j => j.terminal === "terminate") ?? false;
          console.log(JSON.stringify({ jobs, round, branch, window, accessClass, parallel, phase: observed, created, answer,
            injectLag, beforeSettle, afterSettle, settleMs,
            lazySchema, indexes: indexes(),
            wallMs, maxLagMs: Math.round(lag),
            procCpuMs: cpuMs, otherCpuPct,
            rssMiB: Math.round(process.memoryUsage.rss() / 2**20),
            freeMiB: Math.round(freemem() / 2**20), load1: loadavg()[0].toFixed(2) }));
          round++;
        }
      }
      if (daily) {
        // Separate from the measured first-page arms. Check against the seed order,
        // including the hole at ages 35..150, without trusting a previous response.
        if (branch === "trace") {
          assert.ok(typeof pageToken === "string" && pageToken.length > 0);
          query.set("readToken", pageToken);
        }
        for (const offset of [50, inferred]) {
          query.set("offset", String(offset));
          const res = await app.inject({ method: "GET", url: "/api/admin/audit/turns?" + query });
          const { ok, data } = res.json();
          assert.equal(res.statusCode, 200);
          assert.equal(ok, true);
          assert.equal(data.total, inferred);
          const ids = Array.from({length: offset === inferred ? 0 : 50},
            (_, i) => "inf_turn_" + (calls - offset - i - 117));
          assert.deepEqual(data.entries.map(entry => entry.id), ids);
          console.log(JSON.stringify({ branch, accessClass, offset, keysMatched: true, rows: ids.length }));
        }
      }
    }
    if (cancel) {
      const query = new URLSearchParams({
        traceSchema: "1", source: "all", since: new Date(now - 30 * 86400000).toISOString(),
        hours: "720", limit: "50", offset: "0", accessClass: "all"
      });
      await worker.resetAuditTraceReadWorkerForTests();
      const address = await app.listen({ port: 0, host: "127.0.0.1" });
      const before = permits();
      assert.ok(Number.isInteger(before.running) && Number.isInteger(before.waiting), "permit snapshot fields must be integers");
      const controller = new AbortController();
      const abortTimer = setTimeout(() => controller.abort(), 15);
      let aborted = false;
      let observedStatus = null;
      try {
        const res = await fetch(`${address}/api/admin/audit/turns?${query}`, { signal: controller.signal });
        observedStatus = res.status;
        await res.text();
      } catch (error) {
        aborted = controller.signal.aborted || error?.name === "AbortError";
      } finally {
        clearTimeout(abortTimer);
      }
      const settleStart = performance.now();
      while (permits().running + permits().waiting && performance.now() - settleStart < 2000) await wait(10);
      const after = permits();
      const settleMs = Math.round(performance.now() - settleStart);
      const cancelJobs = readJobs?.() ?? [];
      const rec = await app.inject({ method: "GET", url: "/api/admin/audit/turns?" + query });
      const { data, error } = rec.json();
      const recoveryValid = rec.statusCode === 200 && !error && data?.total === inferred && data?.entries?.length === 50;
      const recoveryJobs = readJobs?.() ?? [];
      console.log(JSON.stringify({ phase: "cancel", aborted, observedStatus, permitsBefore: before, permitsAfter: after, settleMs,
        cancelJobs, recovery: { status: rec.statusCode, total: data?.total, rows: data?.entries?.length, valid: recoveryValid }, recoveryJobs }));
      assert.ok(aborted, "client abort was not observed");
      assert.ok(Number.isInteger(after.running) && Number.isInteger(after.waiting), "permit snapshot fields must be integers");
      assert.equal(after.running + after.waiting, 0, "permit leak after cancel");
      assert.ok(cancelJobs.length <= 1, "cancel triggered a silent retry");
      assert.ok(recoveryValid, "legal query did not recover after cancel");
      assert.ok(recoveryJobs.length === 1 && recoveryJobs[0].terminal === "outcome", "recovery job missing");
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
