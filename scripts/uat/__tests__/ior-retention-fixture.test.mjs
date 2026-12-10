#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import Database from "better-sqlite3";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RETENTION = path.join(HERE, "../ior-retention-fixture.mjs");
const CAP = path.join(HERE, "../ior-cap-fixture.mjs");
const WEBUI = path.resolve(HERE, "../../../webui");
const TSX = path.join(WEBUI, "node_modules/tsx/dist/esm/index.mjs");
const SERVER = path.join(WEBUI, "server") + "/";
const hasTsx = existsSync(TSX);

const MAKE_DB = `
import { mkdirSync, writeFileSync } from "node:fs";
const root = process.argv[2];
const S = ${JSON.stringify(SERVER)};
mkdirSync(root, { recursive: true });
writeFileSync(root + "/ktx.yaml", "connections: {}\\n");
process.env.LUCY_AUDIT_DB = root + "/audit.sqlite";
process.env.KTX_PROJECT_ROOT = root;
const { getAuditDatabase, closeAuditDb } = await import(S + "proxy/audit.ts");
const { ensureProjectionSchema } = await import(S + "security/projector.ts");
const { ensureTraceEvidenceSchema } = await import(S + "trace/evidence.ts");
const { ensureIngressReconcileSchema } = await import(S + "proxy/ingress-reconcile.ts");
const db = await getAuditDatabase();
ensureProjectionSchema(db); ensureTraceEvidenceSchema(db); ensureIngressReconcileSchema(db);
db.exec("CREATE TABLE IF NOT EXISTS query_artifact_access_log (id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, actor TEXT NOT NULL, artifact_ref TEXT NOT NULL, request_id TEXT, query_hash TEXT, access_log_id INTEGER, outcome TEXT NOT NULL, error_detail TEXT);");
closeAuditDb();
`;

function withDb(fn) {
  const root = mkdtempSync(path.join(tmpdir(), "uat-ior-fixture-"));
  const maker = path.join(root, "make-db.mts");
  writeFileSync(maker, MAKE_DB);
  try {
    const made = spawnSync(process.execPath, ["--import", pathToFileURL(TSX).href, maker, root], { cwd: WEBUI, encoding: "utf8" });
    assert.equal(made.status, 0, made.stderr);
    return fn(path.join(root, "audit.sqlite"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function run(script, args, auditDb, extraEnv = {}) {
  const env = { ...process.env, AUDIT_DB: auditDb, ...extraEnv };
  delete env.UAT_LUCY_CONTAINER;
  return spawnSync(process.execPath, ["--import", pathToFileURL(TSX).href, script, ...args, "--local"], {
    cwd: WEBUI, env, encoding: "utf8"
  });
}

function hostRun(script, args, env = {}) {
  const e = { ...process.env, ...env };
  for (const k of ["UAT_LUCY_CONTAINER", "UAT_LUCY_COMPOSE_PROJECT", "UAT_IOR_ALLOW_CONTAINER"]) if (!(k in env)) delete e[k];
  return spawnSync(process.execPath, [script, ...args], { env: e, encoding: "utf8" });
}

test("缺少显式目标时拒绝（不默认 demo）", () => {
  const r = hostRun(RETENTION, ["t-seed"]);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /默认拒绝/);
});

test("拒绝 lucy-demo 容器与未含 ior 的容器，写命令须确认", () => {
  const demo = hostRun(RETENTION, ["t-seed", "--container", "lucy-demo-lucy-1", "--i-know-this-writes-container"]);
  assert.notEqual(demo.status, 0);
  assert.match(demo.stderr, /demo/);
  const split = hostRun(CAP, ["cap-seed", "--compose-project", "lucy-demo-split", "--i-know-this-writes-container"]);
  assert.notEqual(split.status, 0);
  assert.match(split.stderr, /demo/);
  const other = hostRun(RETENTION, ["t-seed", "--container", "some-stack-lucy-1", "--i-know-this-writes-container"]);
  assert.notEqual(other.status, 0);
  assert.match(other.stderr, /ior/);
  const noConfirm = hostRun(RETENTION, ["t-seed", "--compose-project", "lucy-ior-uat"]);
  assert.notEqual(noConfirm.status, 0);
  assert.match(noConfirm.stderr, /i-know-this-writes-container/);
  // 环境变量放行也挡不住 demo
  const envDemo = hostRun(RETENTION, ["purge", "--i-know-this-writes-container"], {
    UAT_LUCY_CONTAINER: "lucy-demo-lucy-1", UAT_IOR_ALLOW_CONTAINER: "lucy-demo-lucy-1"
  });
  assert.notEqual(envDemo.status, 0);
  assert.match(envDemo.stderr, /demo/);
});

test("seed-scale IOR 档位同样拒绝 demo／缺目标", () => {
  const script = path.join(HERE, "../seed-scale-audit-rows.mjs");
  const base = { ...process.env };
  delete base.UAT_LUCY_CONTAINER;
  const missing = spawnSync(process.execPath, [script, "--profile", "obligation-365d", "--i-know-this-writes-container"], { env: base, encoding: "utf8" });
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /必须显式给出/);
  const demo = spawnSync(process.execPath, [script, "--profile", "obligation-365d", "--container", "lucy-demo-lucy-1", "--i-know-this-writes-container"], { env: base, encoding: "utf8" });
  assert.notEqual(demo.status, 0);
  assert.match(demo.stderr, /拒绝写入 demo/);
});

test("T：播种→清理前判定失败→手动清理→判定通过，并可回填真实问询", { skip: !hasTsx }, () => withDb((db) => {
  let r = run(RETENTION, ["t-seed"], db);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  r = run(RETENTION, ["t-verify"], db);
  assert.equal(r.status, 1, "清理前应判定失败（应删行仍在）");

  // 回填一个「真实」问询到 366 天、最后一次调用 364 天（跨截止点 → 保留）
  const conn = new Database(db);
  const now = new Date().toISOString();
  conn.prepare("INSERT INTO conversation_turns (turn_id, session_id, user_id, question_summary, question_source, created_at, inquiry_no) VALUES ('real-1','s','u','q','reported_tool',?,?)").run(now, 900001);
  conn.prepare("INSERT INTO access_log (ts, user_id, tool, outcome, duration_ms, request_id, lucy_turn_id, effective_turn_id, original_turn_id) VALUES (?, 'u','lucy_query','ok',1,'real-1-a','real-1','real-1','real-1')").run(now);
  conn.prepare("INSERT INTO access_log (ts, user_id, tool, outcome, duration_ms, request_id, lucy_turn_id, effective_turn_id, original_turn_id) VALUES (?, 'u','lucy_query','ok',1,'real-1-b','real-1','real-1','real-1')").run(now);
  conn.prepare("INSERT INTO conversation_turns (turn_id, session_id, user_id, question_summary, question_source, created_at, inquiry_no) VALUES ('real-2','s','u','q','reported_tool',?,?)").run(now, 900002);
  conn.prepare("INSERT INTO access_log (ts, user_id, tool, outcome, duration_ms, request_id, lucy_turn_id, effective_turn_id, original_turn_id) VALUES (?, 'u','lucy_query','ok',1,'real-2-a','real-2','real-2','real-2')").run(now);
  conn.close();
  r = run(RETENTION, ["t-backfill", "--inquiry", "real-1", "--days", "366", "--last-call-days", "364"], db);
  assert.equal(r.status, 0, r.stderr);
  r = run(RETENTION, ["t-backfill", "--inquiry", "real-2", "--days", "366"], db);
  assert.equal(r.status, 0, r.stderr);

  r = run(RETENTION, ["purge"], db);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  r = run(RETENTION, ["t-verify"], db);
  assert.equal(r.status, 0, r.stdout + r.stderr);

  const after = new Database(db, { readonly: true });
  assert.equal(after.prepare("SELECT COUNT(*) c FROM conversation_turns WHERE turn_id = 'real-1'").get().c, 1, "跨截止点问询保留");
  assert.equal(after.prepare("SELECT COUNT(*) c FROM access_log WHERE lucy_turn_id = 'real-1'").get().c, 2);
  assert.equal(after.prepare("SELECT COUNT(*) c FROM conversation_turns WHERE turn_id = 'real-2'").get().c, 0, "366 天问询删除");
  assert.equal(after.prepare("SELECT COUNT(*) c FROM access_log WHERE lucy_turn_id = 'real-2'").get().c, 0);
  after.close();

  r = run(RETENTION, ["t-clean"], db);
  assert.equal(r.status, 0, r.stderr);
  const clean = new Database(db, { readonly: true });
  assert.equal(clean.prepare("SELECT COUNT(*) c FROM access_log WHERE request_id LIKE 'uat-ior-t-%'").get().c, 0);
  clean.close();
}));

test("T：分批 purge 可续跑（--max-batches 1 --until-done）", { skip: !hasTsx }, () => withDb((db) => {
  assert.equal(run(RETENTION, ["t-seed"], db).status, 0);
  const r = run(RETENTION, ["purge", "--batch-size", "1", "--max-batches", "1", "--until-done"], db);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(r.stdout.split("\n").filter((l) => l.includes("purgeRun")).length > 1, "应分多次运行");
  assert.equal(run(RETENTION, ["t-verify"], db).status, 0);
}));

test("Sc＋Cap：义务表在默认上限下不被删；调低 trace 上限后最旧先清且受保护旧 trace 可读", { skip: !hasTsx }, () => withDb((db) => {
  const seed = spawnSync(process.execPath, [RETENTION, "sc-seed", "--local"], {
    env: {
      ...process.env, AUDIT_DB: db, UAT_WINDOW_ROWS: "20", UAT_HISTORY_ROWS: "0", UAT_WINDOW_HEADROOM: "0",
      UAT_OBLIGATION_DAYS: "365", UAT_OBLIGATION_CALLS_PER_DAY: "3"
    }, encoding: "utf8"
  });
  assert.equal(seed.status, 0, seed.stderr + seed.stdout);
  assert.equal(run(RETENTION, ["purge"], db).status, 0);
  let r = run(RETENTION, ["sc-verify", "--calls-per-day", "3"], db);
  assert.equal(r.status, 0, r.stdout + r.stderr);

  r = run(CAP, ["cap-seed", "--traces", "40", "--protected", "3"], db);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  r = run(CAP, ["cap-verify"], db);
  assert.notEqual(r.status, 0, "未触发 cap-purge 时没有淘汰计划");
  r = run(CAP, ["cap-purge", "--evict-traces", "10"], db);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  r = run(CAP, ["cap-verify"], db);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /protected-old-traces-readable/);

  const conn = new Database(db, { readonly: true });
  assert.equal(conn.prepare("SELECT value FROM inquiry_serial_meta WHERE key='backfill_complete'").get()?.value, "1", "sc-seed 须补回填标记");
  assert.equal(conn.prepare("SELECT COUNT(*) c FROM trace_events WHERE trace_id LIKE 'uat-scale-trace-%'").get().c, 365);
  assert.equal(conn.prepare("SELECT COUNT(*) c FROM trace_events WHERE trace_id LIKE 'uat-ior-cap-0%'").get().c, 30 * 2);
  assert.equal(conn.prepare("SELECT COUNT(*) c FROM trace_events WHERE trace_id LIKE 'uat-ior-cap-prot-%'").get().c, 3 * 2);
  conn.close();

  // Sc 义务在 Cap 之后仍完整
  r = run(RETENTION, ["sc-verify", "--calls-per-day", "3"], db);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(run(CAP, ["cap-clean"], db).status, 0);
}));

test("序号标记：t-seed 后产品回填不再 fail-closed；serial-ensure 修复既有库；未编号问询时拒绝", { skip: !hasTsx }, () => withDb((db) => {
  const productBackfill = (file) => spawnSync(process.execPath, ["--import", pathToFileURL(TSX).href, "--input-type=module", "-e",
    `import Database from "better-sqlite3"; const { backfillInquirySerials } = await import(${JSON.stringify(SERVER + "admin/audit-inquiry-serial.ts")}); const d = new Database(${JSON.stringify(file)}); backfillInquirySerials(d); d.close();`
  ], { cwd: WEBUI, encoding: "utf8" });
  let r = run(RETENTION, ["t-seed"], db);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  let p = productBackfill(db);
  assert.equal(p.status, 0, `产品回填不应 fail-closed：${p.stderr}`);
  const conn = new Database(db);
  assert.equal(conn.prepare("SELECT value FROM inquiry_serial_meta WHERE key='backfill_complete'").get()?.value, "1");

  // 既有坏库：有序号、无标记 → 产品 fail-closed；serial-ensure 之后恢复
  conn.prepare("DELETE FROM inquiry_serial_meta").run();
  conn.close();
  p = productBackfill(db);
  assert.notEqual(p.status, 0);
  assert.match(p.stderr, /backfill failed closed/);
  r = run(RETENTION, ["serial-ensure"], db);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(productBackfill(db).status, 0);

  // 仍有未编号问询：拒绝补标记
  const c2 = new Database(db);
  c2.prepare("DELETE FROM inquiry_serial_meta").run();
  c2.prepare("INSERT INTO conversation_turns (turn_id, session_id, user_id, question_summary, question_source, created_at) VALUES ('loose-1','s','u','q','reported_tool',?)").run(new Date().toISOString());
  c2.close();
  r = run(RETENTION, ["serial-ensure"], db);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr + r.stdout, /未编号/);
}));
