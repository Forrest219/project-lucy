#!/usr/bin/env node
/**
 * REQ-0219 UAT 夹具 T（时间回填＋清理手动触发）与 Sc（365 天义务规模种子）。
 * 对应 docs/qa/uat/suites/lucy-io-full-record/suite.md「夹具与执行前置」T／Sc 行（IOR-09／IOR-10）。
 *
 * 只写 IOR 隔离栈（默认 compose 项目 `lucy-ior-uat`，容器 `lucy-ior-uat-lucy-1`）：
 * 目标必须显式给出 `--container`／`UAT_LUCY_CONTAINER`／`--compose-project`／`UAT_LUCY_COMPOSE_PROJECT`，
 * 名称须含 `ior`，拒绝 `lucy-demo*`；写命令另需 `--i-know-this-writes-container`。
 * 机制：把本脚本拷进容器，在容器内用 `node --import tsx` 直接打开隔离审计库，不走 HTTP、不新增路由。
 *
 * 命令（先写 --container 等目标参数；全部为 `node scripts/uat/ior-retention-fixture.mjs <命令> [参数]`）：
 *   t-seed       造 T 夹具：364／365／366 天问询、跨截止点问询、未关联调用、会话访问、悬挂追问、
 *                逐表到期行；同时在维护日志写基线快照（供 t-verify 比对）。可重复执行（先清理 uat-ior-t- 行）。
 *   t-backfill   把已有问询（真实 MCP 产生的）与其调用的时间列回填：--inquiry <键,键> --days 364|365|366
 *                [--last-call-days N 造跨截止点] ；未关联调用用 --request-like 'xxx%' --days N。
 *   purge        手动触发 D13 保留清理（runAuditRetention）；--batch-size／--max-batches／--repeat／
 *                --sleep-ms 可与并行 MCP 调用交错；--trace-max-rows 调低 trace 上限。
 *   t-verify     判定 T 夹具各行存亡与 Spec §2.4：序号表不变、security.sqlite 与保持现状表行数不减、
 *                悬挂追问保留。可加 --expect-new-inquiry（清理后已发新问询，检查序号高于原高水位）。
 *   t-clean      删除 T 夹具行与快照。
 *   serial-ensure 补写问询序号回填标记（backfill_complete）：修复「负序号种子行在、标记缺失」导致的
 *                /api/admin/audit/turns 500；t-seed／sc-seed 已自动调用，既有库可单独执行。
 *   sc-seed      Sc 规模种子：委托 seed-scale-audit-rows.mjs，默认 --profile obligation-365d；
 *                --migration-30d 改用 30 天规模副本（迁移计时；须用另一隔离栈，勿与 365d 同库）。
 *   sc-verify    Sc 判定：义务表每表行数＝期望（无一行被提前删除）、最旧义务日覆盖 ≥364 天、义务字段完整。
 *
 * 本地演练（临时库，不碰容器）：
 *   cd webui && AUDIT_DB=/tmp/a.sqlite node --import tsx ../scripts/uat/ior-retention-fixture.mjs t-seed --local
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const CONTAINER_AUDIT_DB = "/data/lucy/.ktx-ui/audit.sqlite";
export const CONTAINER_SQLITE_MODULE = "/app/node_modules/better-sqlite3";
export const CONTAINER_SERVER_DIR = "/app/webui/server";
export const WRITE_CONFIRM = "--i-know-this-writes-container";
export const DEFAULT_COMPOSE_PROJECT = "lucy-ior-uat";
export const MS_DAY = 86_400_000;
export const FIXTURE_ACTOR = "uat-ior-fixture";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SELF_FILE = fileURLToPath(import.meta.url);
const T_PREFIX = "uat-ior-t-";
const T_USER = "uat_ior_t_user";
const SESSION_VISIT_PREFIX = "会话建立：";
const BOOLEAN_FLAGS = new Set([
  "local", "inside", "i-know-this-writes-container", "until-done", "expect-new-inquiry",
  "migration-30d", "clean", "force"
]);
const HOST_ONLY_FLAGS = new Set(["container", "compose-project", "i-know-this-writes-container", "health-url"]);

/** Spec §2.4：可被保留清理删除的表（其余表一律不得被本夹具判为「应被删」）。 */
export const RETENTION_DELETABLE_TABLES = [
  "conversation_turns", "inferred_turns", "inferred_turn_access_logs", "association_revisions",
  "inquiry_correlation_serial", "inquiry_registration_requests", "access_log", "access_log_sources",
  "access_trace_span", "access_log_attribution_mutations", "query_artifact_access_log",
  "security_operation_projection", "permission_snapshots", "audit_maintenance_log",
  "ingress_reconcile_window", "trace_events", "evidence_events"
];
/** 清理前后行数只增不减的表（全局状态＋无自带到期的保持现状表）。 */
const NEVER_SHRINK_TABLES = [
  "inquiry_serial_meta", "access_log_asof_meta", "audit_meta", "inferred_rebuild_state",
  "security_projection_cursor", "auth_failure_log", "discovery_audit_log", "ui_page_views",
  "ui_catalog_navigation_events", "revoked_tokens", "config_change_log"
];

// ---------------------------------------------------------------------------
// CLI 公共部分（ior-cap-fixture.mjs 复用）
// ---------------------------------------------------------------------------

export function parseArgs(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    if (eq > 0) {
      flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      continue;
    }
    const name = arg.slice(2);
    if (BOOLEAN_FLAGS.has(name) || i + 1 >= argv.length || argv[i + 1].startsWith("--")) {
      flags[name] = true;
    } else {
      i += 1;
      flags[name] = argv[i];
    }
  }
  return { flags, positional };
}

/** 只允许 IOR 隔离栈：拒绝 lucy-demo*；名称须含 ior（UAT_IOR_ALLOW_CONTAINER 可精确放行非 demo 名）。 */
export function assertIorIsolationTarget(container, env = process.env) {
  if (/^lucy-demo(-|$)/.test(container)) {
    throw new Error(`拒绝写入 demo 容器：${container}。IOR 夹具只允许隔离栈（${DEFAULT_COMPOSE_PROJECT}）。`);
  }
  if (env.UAT_IOR_ALLOW_CONTAINER === container) return;
  if (!/ior/i.test(container)) {
    throw new Error(`目标容器名未含 ior：${container}。确需放行请设 UAT_IOR_ALLOW_CONTAINER=${container}。`);
  }
}

/** 解析目标：必须显式给出容器／compose 项目；绝不默认落到 demo。 */
export function resolveIorTarget(flags, { write }, env = process.env) {
  if (flags.local === true) {
    const auditDb = env.AUDIT_DB || env.LUCY_AUDIT_DB || "";
    if (!auditDb) throw new Error("--local 必须设置 AUDIT_DB（临时审计库）。");
    return { local: true, auditDb, container: null };
  }
  const project = String(flags["compose-project"] || env.UAT_LUCY_COMPOSE_PROJECT || "");
  let container = String(flags.container || env.UAT_LUCY_CONTAINER || "");
  if (!container && project) container = `${project}-lucy-1`;
  if (!container) {
    throw new Error(
      "未指定目标：请显式给出 --container <名>／UAT_LUCY_CONTAINER／--compose-project <项目>／UAT_LUCY_COMPOSE_PROJECT"
      + `（IOR 隔离栈：--compose-project ${DEFAULT_COMPOSE_PROJECT}）。默认拒绝，不会写 demo。`
    );
  }
  assertIorIsolationTarget(container, env);
  if (write && flags["i-know-this-writes-container"] !== true) {
    throw new Error(`写命令须带 ${WRITE_CONFIRM}（目标 ${container}）。`);
  }
  return { local: false, auditDb: CONTAINER_AUDIT_DB, container };
}

function forwardedArgs(argv) {
  const out = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) { out.push(arg); continue; }
    const name = arg.slice(2).split("=")[0];
    if (HOST_ONLY_FLAGS.has(name)) {
      if (!BOOLEAN_FLAGS.has(name) && !arg.includes("=") && i + 1 < argv.length && !argv[i + 1].startsWith("--")) i += 1;
      continue;
    }
    out.push(arg);
  }
  return out;
}

function runInContainer(target, entryFile, helperFiles, passArgs) {
  const dir = "/tmp/uat-ior";
  const docker = (...a) => execFileSync("docker", a, { stdio: ["ignore", "pipe", "pipe"] });
  docker("exec", target.container, "mkdir", "-p", dir);
  docker("exec", target.container, "test", "-f", target.auditDb);
  for (const file of [entryFile, ...helperFiles]) {
    docker("cp", file, `${target.container}:${dir}/${path.basename(file)}`);
  }
  const result = spawnSync("docker", [
    "exec",
    "-e", `AUDIT_DB=${target.auditDb}`,
    "-e", `AUDIT_SQLITE_MODULE=${CONTAINER_SQLITE_MODULE}`,
    "-e", `UAT_IOR_SERVER_DIR=${CONTAINER_SERVER_DIR}`,
    "-w", "/app/webui",
    target.container,
    "node", "--import", "tsx", `${dir}/${path.basename(entryFile)}`,
    ...passArgs, "--inside"
  ], { stdio: "inherit" });
  return result.status ?? 1;
}

/**
 * 命令表：{ name: { write, host?(ctx), inside?(ctx) } }。
 * host：只在宿主执行（如 sc-seed）；inside：在容器（或 --local）内执行，返回进程退出码。
 */
export async function runCli({ entryFile, helperFiles = [], commands, usage }) {
  const argv = process.argv.slice(2);
  const { flags, positional } = parseArgs(argv);
  const name = positional[0];
  const command = name ? commands[name] : undefined;
  if (!command) {
    console.error(usage);
    process.exit(2);
  }
  try {
    if (command.host) {
      process.exit((await command.host({ flags, argv })) ?? 0);
    }
    if (flags.inside === true || flags.local === true) {
      if (flags.local === true) resolveIorTarget(flags, { write: false });
      const ctx = createInsideContext(flags);
      let code;
      try {
        code = (await command.inside(ctx)) ?? 0;
      } finally {
        ctx.close();
      }
      process.exit(code);
    }
    const target = resolveIorTarget(flags, { write: command.write });
    process.exit(runInContainer(target, entryFile, helperFiles, forwardedArgs(argv)));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

// ---------------------------------------------------------------------------
// 容器内（或 --local）公共工具
// ---------------------------------------------------------------------------

function loadSqlite() {
  const req = createRequire(import.meta.url);
  const modulePath = process.env.AUDIT_SQLITE_MODULE;
  return modulePath ? req(modulePath) : req("better-sqlite3");
}

export function createInsideContext(flags) {
  const auditDb = process.env.AUDIT_DB || process.env.LUCY_AUDIT_DB || "";
  if (!auditDb) throw new Error("容器内缺少 AUDIT_DB。");
  const Database = loadSqlite();
  let db = null;
  return {
    flags,
    auditDb,
    Database,
    get db() {
      if (!db) db = new Database(auditDb, { fileMustExist: true, timeout: 10_000 });
      return db;
    },
    close() { if (db) db.close(); }
  };
}

export const iso = (ms) => new Date(ms).toISOString();
export const hasTable = (db, name) => db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name) !== undefined;
const columnCache = new WeakMap();
export function columnsOf(db, table) {
  let perDb = columnCache.get(db);
  if (!perDb) { perDb = new Map(); columnCache.set(db, perDb); }
  if (!perDb.has(table)) perDb.set(table, new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name)));
  return perDb.get(table);
}
export const hasColumn = (db, table, column) => hasTable(db, table) && columnsOf(db, table).has(column);

/** 按真实表结构过滤列后插入；表不存在返回 null。 */
export function insertRow(db, table, row) {
  if (!hasTable(db, table)) return null;
  const cols = columnsOf(db, table);
  const keys = Object.keys(row).filter((k) => cols.has(k));
  const info = db.prepare(
    `INSERT INTO ${table} (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`
  ).run(...keys.map((k) => row[k]));
  return Number(info.lastInsertRowid);
}

export function writeFixtureLog(db, eventType, payload, nowMs = Date.now()) {
  if (!hasTable(db, "audit_maintenance_log")) throw new Error("审计库缺少 audit_maintenance_log。");
  return insertRow(db, "audit_maintenance_log", {
    ts: iso(nowMs), event_type: eventType, actor: FIXTURE_ACTOR, reason: JSON.stringify(payload),
    algorithm_version: "uat-ior-fixture-v1", scanned: 0, matched: 0, updated: 0, before_digest: "", after_digest: ""
  });
}

export function readLatestFixtureLog(db, eventType) {
  if (!hasTable(db, "audit_maintenance_log")) return null;
  const row = db.prepare(
    "SELECT id, ts, reason FROM audit_maintenance_log WHERE event_type = ? AND actor = ? ORDER BY id DESC LIMIT 1"
  ).get(eventType, FIXTURE_ACTOR);
  if (!row) return null;
  return { id: row.id, ts: row.ts, payload: JSON.parse(row.reason) };
}

const countOf = (db, table) => (hasTable(db, table) ? db.prepare(`SELECT COUNT(*) c FROM ${table}`).get().c : null);

function tableCounts(db, tables) {
  const out = {};
  for (const table of tables) {
    const c = countOf(db, table);
    if (c !== null) out[table] = c;
  }
  return out;
}

function securityCounts(Database, auditDb) {
  const file = path.join(path.dirname(auditDb), "security.sqlite");
  if (!existsSync(file)) return null;
  let sec;
  try {
    sec = new Database(file, { readonly: true, fileMustExist: true, timeout: 5000 });
    const tables = sec.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    const out = {};
    for (const { name } of tables) out[name] = sec.prepare(`SELECT COUNT(*) c FROM "${name}"`).get().c;
    return out;
  } catch {
    return null;
  } finally {
    sec?.close();
  }
}

function positiveHighWater(db) {
  let max = 0;
  const probe = (sql) => {
    try { max = Math.max(max, Number(db.prepare(sql).get()?.m ?? 0)); } catch { /* 表或列缺失 */ }
  };
  if (hasColumn(db, "conversation_turns", "inquiry_no")) probe("SELECT MAX(inquiry_no) m FROM conversation_turns WHERE inquiry_no > 0");
  if (hasColumn(db, "inferred_turns", "inquiry_no")) probe("SELECT MAX(inquiry_no) m FROM inferred_turns WHERE inquiry_no > 0");
  if (hasTable(db, "inquiry_correlation_serial")) probe("SELECT MAX(inquiry_no) m FROM inquiry_correlation_serial WHERE inquiry_no > 0");
  if (hasTable(db, "inquiry_serial_meta")) {
    for (const r of db.prepare("SELECT value FROM inquiry_serial_meta").all()) {
      const n = Number(r.value);
      if (Number.isFinite(n) && n > max) max = n;
    }
  }
  return max;
}

/**
 * 产品 `backfillInquirySerials` 在「已有序号却无 backfill_complete 标记」时 fail-closed，
 * 管理端 /api/admin/audit/turns（及 CSV）与新问询写入都会 500。本夹具的负序号种子行（不占高水位）
 * 恰会触发该状态，故播种前把「回填已完成」的事实落成与产品一致的标记：
 *   - 已有标记：不动；
 *   - 无标记且仍有未编号问询（inquiry_no IS NULL）：拒绝，须先让产品完成一次回填（读一次问询列表或写一条问询）；
 *   - 其余（空库／全部已编号）：高水位＝现有最大正序号，写入 backfill_complete=1。
 */
export function ensureSerialBackfillMarker(db) {
  if (!hasTable(db, "inquiry_serial_meta")) return { changed: false, reason: "no_meta_table" };
  const marked = db.prepare("SELECT 1 FROM inquiry_serial_meta WHERE key = 'backfill_complete'").get();
  if (marked) return { changed: false, reason: "marker_present" };
  for (const table of ["conversation_turns", "inferred_turns"]) {
    if (!hasColumn(db, table, "inquiry_no")) continue;
    const loose = db.prepare(`SELECT COUNT(*) c FROM ${table} WHERE inquiry_no IS NULL`).get().c;
    if (loose > 0) {
      throw new Error(`${table} 有 ${loose} 行未编号且产品回填标记缺失；先让产品完成一次回填（GET /api/admin/audit/turns 或写一条问询）再播种。`);
    }
  }
  const highWater = positiveHighWater(db);
  db.transaction(() => {
    const put = db.prepare("INSERT INTO inquiry_serial_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
    put.run("high_water", String(highWater));
    put.run("backfill_complete", "1");
  })();
  return { changed: true, highWater };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const num = (v, d) => (v === undefined || v === true ? d : Number(v));

// ---------------------------------------------------------------------------
// 手动清理触发（T／Cap 共用）
// ---------------------------------------------------------------------------

export async function loadRetentionModule() {
  const serverDir = process.env.UAT_IOR_SERVER_DIR || path.resolve(HERE, "../../webui/server");
  return import(pathToFileURL(path.join(serverDir, "proxy/audit-retention.ts")).href);
}

function summarizeRetention(result) {
  return {
    cutoff: result.cutoff,
    inquiriesScanned: result.inquiriesScanned,
    inquiriesDeleted: result.inquiriesDeleted,
    callsDeleted: result.callsDeleted,
    unlinkedCallsDeleted: result.unlinkedCallsDeleted,
    registrationRequestsDeleted: result.registrationRequestsDeleted,
    permissionSnapshotsDeleted: result.permissionSnapshotsDeleted,
    securityProjectionsDeleted: result.securityProjectionsDeleted,
    maintenanceLogsDeleted: result.maintenanceLogsDeleted,
    reconcileWindowsDeleted: result.reconcileWindowsDeleted,
    journeysDeleted: result.journeysDeleted,
    traceEviction: result.traceEviction,
    deletedByTable: result.deletedByTable,
    hasMore: result.hasMore,
    durationMs: result.durationMs
  };
}

/** 在容器内（tsx）调用 runAuditRetention；可分批／重复，以便与并行 MCP 调用交错。 */
export async function runRetentionOnce(ctx, overrides = {}) {
  const { runAuditRetention } = await loadRetentionModule();
  const f = ctx.flags;
  const options = {
    database: ctx.db,
    now: f.now ? new Date(String(f.now)) : new Date(),
    batchSize: num(f["batch-size"], undefined),
    maxBatches: num(f["max-batches"], undefined),
    timeBudgetMs: num(f["time-budget-ms"], undefined),
    traceMaxRows: num(f["trace-max-rows"], undefined),
    traceMaxBytes: num(f["trace-max-bytes"], undefined),
    ...overrides
  };
  const journeyDir = f["journey-dir"] || process.env.UAT_IOR_JOURNEY_DIR
    || (ctx.auditDb.startsWith("/data/") ? undefined : mkdtempSync(path.join(tmpdir(), "uat-ior-journey-")));
  if (journeyDir) options.journeyStateDir = String(journeyDir);
  return runAuditRetention(options);
}

async function cmdPurge(ctx) {
  const repeat = Math.max(1, num(ctx.flags.repeat, 1));
  const sleepMs = num(ctx.flags["sleep-ms"], 0);
  const untilDone = ctx.flags["until-done"] === true;
  const maxRuns = untilDone ? 10_000 : repeat;
  const runs = [];
  for (let i = 0; i < maxRuns; i += 1) {
    const result = await runRetentionOnce(ctx);
    runs.push(summarizeRetention(result));
    console.log(JSON.stringify({ purgeRun: i + 1, ...runs[runs.length - 1] }));
    if (untilDone && !result.hasMore) break;
    if (i + 1 < maxRuns && sleepMs > 0) await sleep(sleepMs);
  }
  console.log(JSON.stringify({ command: "purge", runs: runs.length, hasMore: runs[runs.length - 1].hasMore, ok: true }));
  return 0;
}

// ---------------------------------------------------------------------------
// T：时间列回填夹具
// ---------------------------------------------------------------------------

/**
 * 构造 T 夹具。rec.insert(table, row, {case, expect, key, val}) 在播种时真插入，
 * 在校验时只登记期望（同一份构造代码保证种子与判定一致）。
 * kept＝应保留；deleted＝应被 D13 清理。
 */
export function buildTFixture(rec, anchorMs, marginMinutes = 30) {
  const agoMs = (days) => anchorMs - Math.round(days * MS_DAY);
  const ago = (days) => iso(agoMs(days));
  const D364 = 364;
  const D365 = 365 + marginMinutes / 1440; // 已过 365 天截止点 marginMinutes 分钟
  const D366 = 366;
  let inquirySeq = -3_000_000; // 负序号：不占真实高水位

  const reportedTurn = (c, { days, expect, followUpOf = null, summary = "问询" }) => {
    const key = `${T_PREFIX}${c}-turn`;
    const no = (inquirySeq -= 1);
    rec.insert("conversation_turns", {
      turn_id: key, session_id: `${T_PREFIX}sess-${c}`, user_id: T_USER, question_summary: summary,
      question_source: "reported_tool", created_at: ago(days), follow_up_of: followUpOf, inquiry_no: no
    }, { case: c, expect, key: "turn_id", val: key });
    rec.insert("inquiry_correlation_serial", { correlation_key: key, inquiry_no: no },
      { case: c, expect, key: "correlation_key", val: key });
    return key;
  };
  const revision = (c, key, days, expect) => rec.insert("association_revisions", {
    original_turn_id: key, effective_turn_id: key, effective_association_status: "confirmed",
    reason: "uat_ior_t", attribution_rule_version: "uat-ior-t-v1", actor_kind: "system",
    ts: ago(days), classification_version: "v1"
  }, { case: c, expect, key: "original_turn_id", val: key });
  const inferredTurn = (c, { days, expect, summary = "未上报问询原文" }) => {
    const key = `${T_PREFIX}${c}-inf`;
    const no = (inquirySeq -= 1);
    rec.insert("inferred_turns", {
      inferred_turn_id: key, user_id: T_USER, started_at: ago(days), ended_at: ago(days), call_count: 1,
      business_call_count: 1, tool_summary: "[\"lucy_query\"]", source_summary: "[\"dataforai.superstore_orders\"]",
      question_summary: summary, confidence: "high", evidence_json: "{}", created_at: ago(days),
      updated_at: ago(days), inquiry_no: no
    }, { case: c, expect, key: "inferred_turn_id", val: key });
    rec.insert("inquiry_correlation_serial", { correlation_key: key, inquiry_no: no },
      { case: c, expect, key: "correlation_key", val: key });
    return key;
  };
  // owner：{kind:"reported"|"inferred", key} 或 null（未关联调用）
  const call = (c, label, { days, expect, owner = null, permHash = null }) => {
    const req = `${T_PREFIX}${c}-${label}`;
    const ts = ago(days);
    const reported = owner?.kind === "reported" ? owner.key : null;
    const id = rec.insert("access_log", {
      ts, user_id: T_USER, tool: "lucy_query", outcome: "ok", duration_ms: 12, request_id: req,
      lucy_turn_id: reported, effective_turn_id: reported, original_turn_id: reported,
      args_summary: "{}", role_ids: "[\"uat_role_001\"]", eval_mark: 0, permission_snapshot_hash: permHash
    }, { case: c, expect, key: "request_id", val: req });
    rec.insert("access_log_sources", {
      access_log_id: id, ts, user_id: T_USER, tool: "lucy_query", connection_id: "demo-mysql",
      schema_name: "dataforai", source_name: "superstore_orders", physical_table: `uat_ior_t.${c}.${label}`,
      extraction_method: "parser", confidence: "high", created_at: ts
    }, { case: c, expect, key: "physical_table", val: `uat_ior_t.${c}.${label}` });
    rec.insert("access_trace_span", {
      span_id: `${T_PREFIX}span-${c}-${label}`, trace_id: `${T_PREFIX}trace-${c}-${label}`, access_log_id: id,
      seq: 1, stage: "admission", started_at_ms: agoMs(days), duration_ms: 1, status: "ok", derivation_version: "v2p5-2"
    }, { case: c, expect, key: "span_id", val: `${T_PREFIX}span-${c}-${label}` });
    rec.insert("access_log_attribution_mutations", {
      access_log_id: id, kind: `${T_PREFIX}mut-${c}-${label}`, ts
    }, { case: c, expect, key: "kind", val: `${T_PREFIX}mut-${c}-${label}` });
    rec.insert("query_artifact_access_log", {
      ts, actor: T_USER, artifact_ref: `${T_PREFIX}art-${c}-${label}`, request_id: req, access_log_id: id, outcome: "ok"
    }, { case: c, expect, key: "artifact_ref", val: `${T_PREFIX}art-${c}-${label}` });
    if (owner?.kind === "inferred") {
      rec.insert("inferred_turn_access_logs", { inferred_turn_id: owner.key, access_log_id: id },
        { case: c, expect, key: "inferred_turn_id", val: owner.key });
    }
    return id;
  };
  const reported = (key) => ({ kind: "reported", key });
  const inferred = (key) => ({ kind: "inferred", key });

  // 364 天：整组保留；登记请求按 30 分钟到期，与问询到期无关
  const t364 = reportedTurn("d364", { days: D364, expect: "kept" });
  revision("d364", t364, D364, "kept");
  call("d364", "a", { days: D364, expect: "kept", owner: reported(t364) });
  rec.insert("inquiry_registration_requests", {
    session_key: `${T_PREFIX}sess-d364`, request_id: `${T_PREFIX}reg-d364`, request_signature: "sig",
    result_inquiry_id: t364, created_at: ago(D364)
  }, { case: "reg_ttl", expect: "deleted", key: "request_id", val: `${T_PREFIX}reg-d364` });

  // 365 天（已过截止 marginMinutes 分钟）：整组删除，含阶段记录、来源行、序号映射
  const t365 = reportedTurn("d365", { days: D365, expect: "deleted" });
  revision("d365", t365, D365, "deleted");
  call("d365", "a", { days: D365, expect: "deleted", owner: reported(t365) });
  call("d365", "b", { days: D365, expect: "deleted", owner: reported(t365) });

  // 366 天推断问询（含链接行）：整组删除
  const t366 = inferredTurn("d366", { days: D366, expect: "deleted" });
  call("d366", "a", { days: D366, expect: "deleted", owner: inferred(t366) });

  // 跨截止点：问询 366 天前开始、最后活动 364 天 → 整体保留（含 366 天的调用）
  const cross = reportedTurn("cross", { days: D366, expect: "kept" });
  revision("cross", cross, D364, "kept");
  call("cross", "a", { days: D366, expect: "kept", owner: reported(cross) });
  call("cross", "b", { days: D364, expect: "kept", owner: reported(cross), permHash: `${T_PREFIX}perm-ref` });
  const crossInf = inferredTurn("cross_inf", { days: D366, expect: "kept" });
  call("cross_inf", "a", { days: D366, expect: "kept", owner: inferred(crossInf) });
  call("cross_inf", "b", { days: D364, expect: "kept", owner: inferred(crossInf) });

  // 未关联调用按自身时间
  call("unlinked_366", "a", { days: D366, expect: "deleted" });
  call("unlinked_365", "a", { days: D365, expect: "deleted" });
  call("unlinked_364", "a", { days: D364, expect: "kept" });

  // 会话访问：随调用行，规则同 access_log；未过期的不得误删
  const visitOld = inferredTurn("visit_366", { days: D366, expect: "deleted", summary: `${SESSION_VISIT_PREFIX}uat` });
  call("visit_366", "a", { days: D366, expect: "deleted", owner: inferred(visitOld) });
  const visitNew = inferredTurn("visit_364", { days: D364, expect: "kept", summary: `${SESSION_VISIT_PREFIX}uat` });
  call("visit_364", "a", { days: D364, expect: "kept", owner: inferred(visitNew) });

  // 悬挂引用：追问自己未过期，指向的前序（d365）被删，follow_up_of 原样保留
  const dangling = reportedTurn("dangling", { days: 10, expect: "kept", followUpOf: t365 });
  call("dangling", "a", { days: 10, expect: "kept", owner: reported(dangling) });

  // 逐表到期时钟
  const perm = (name, days, expect) => rec.insert("permission_snapshots", {
    hash: `${T_PREFIX}perm-${name}`, created_at: ago(days), roles_json: "[\"uat_role_001\"]", resolved_json: "{}"
  }, { case: "perm", expect, key: "hash", val: `${T_PREFIX}perm-${name}` });
  perm("old", D366, "deleted"); // 未被引用且创建早于 365 天
  perm("ref", D366, "kept"); // 被 cross 调用引用
  perm("recent", 10, "kept");
  const op = (name, days, expect) => rec.insert("security_operation_projection", {
    operation_id: `${T_PREFIX}op-${name}`, kind: "tools/call", state: "delivered", first_seq: 1, last_seq: 1,
    actor: T_USER, actor_type: "agent", admitted_at: agoMs(days), updated_at: agoMs(days)
  }, { case: "projection", expect, key: "operation_id", val: `${T_PREFIX}op-${name}` });
  op("old", D366, "deleted");
  op("364", D364, "kept");
  const ml = (name, days, expect) => rec.insert("audit_maintenance_log", {
    ts: ago(days), event_type: "uat_ior_t_row", actor: "uat-ior-t", reason: `${T_PREFIX}ml-${name}`,
    algorithm_version: "uat-ior-t", scanned: 0, matched: 0, updated: 0, before_digest: "", after_digest: ""
  }, { case: "maintenance_log", expect, key: "reason", val: `${T_PREFIX}ml-${name}` });
  ml("old", D366, "deleted");
  ml("364", D364, "kept");
  const win = (name, days, expect) => rec.insert("ingress_reconcile_window", {
    window_start_ms: agoMs(days) - 3_600_000 + (name === "old" ? 1 : 2), window_end_ms: agoMs(days), state: "settled",
    pending_reasons: "[]", ingress_count: 1, missing_count: 0, duplicate_count: 0, no_terminal_count: 0,
    missing_keys: "[]", duplicate_keys: "[]", no_terminal_keys: "[]", late_count: 0, metadata_only_count: 0,
    settled_at_ms: agoMs(days), updated_at_ms: agoMs(days), resume_stage: `${T_PREFIX}win-${name}`
  }, { case: "reconcile_window", expect, key: "resume_stage", val: `${T_PREFIX}win-${name}` });
  win("old", D366, "deleted");
  win("364", D364, "kept");

  return { danglingKey: dangling, danglingTarget: t365 };
}

function planRecorder() {
  const specs = [];
  return {
    specs,
    insert(table, row, meta) { specs.push({ table, ...meta }); return 0; }
  };
}

function dbRecorder(db, specs) {
  return {
    specs,
    insert(table, row, meta) {
      const id = insertRow(db, table, row);
      if (id !== null) specs.push({ table, ...meta });
      return id ?? 0;
    }
  };
}

function cleanTFixture(db) {
  const rec = planRecorder();
  buildTFixture(rec, Date.now());
  let removed = 0;
  db.transaction(() => {
    // 逆序删除：子行先于父行（库内有外键）
    for (const spec of [...rec.specs].reverse()) {
      if (!hasTable(db, spec.table)) continue;
      removed += db.prepare(`DELETE FROM ${spec.table} WHERE ${spec.key} = ?`).run(spec.val).changes;
    }
    if (hasTable(db, "audit_maintenance_log")) {
      removed += db.prepare("DELETE FROM audit_maintenance_log WHERE actor = ? AND event_type LIKE 'uat_ior_t_%'").run(FIXTURE_ACTOR).changes;
    }
  })();
  return removed;
}

async function cmdTSeed(ctx) {
  const db = ctx.db;
  const anchorMs = ctx.flags["anchor-ms"] ? Number(ctx.flags["anchor-ms"]) : Date.now();
  const margin = num(ctx.flags["margin-minutes"], 30);
  cleanTFixture(db);
  ensureSerialBackfillMarker(db);
  const specs = [];
  db.transaction(() => buildTFixture(dbRecorder(db, specs), anchorMs, margin))();
  const snapshot = {
    anchorMs, marginMinutes: margin, seededAt: Date.now(),
    serialMeta: hasTable(db, "inquiry_serial_meta")
      ? Object.fromEntries(db.prepare("SELECT key, value FROM inquiry_serial_meta").all().map((r) => [r.key, r.value]))
      : {},
    highWater: positiveHighWater(db),
    neverShrink: tableCounts(db, NEVER_SHRINK_TABLES),
    security: securityCounts(ctx.Database, ctx.auditDb)
  };
  writeFixtureLog(db, "uat_ior_t_snapshot", snapshot);
  const byCase = {};
  for (const spec of specs) byCase[spec.case] = `${spec.expect}`;
  console.log(JSON.stringify({
    command: "t-seed", ok: true, rows: specs.length, cases: byCase,
    anchor: iso(anchorMs), note: "364 天行在播种后约 23 小时内有效；其后请重新 t-seed",
    highWater: snapshot.highWater
  }));
  return 0;
}

async function cmdSerialEnsure(ctx) {
  const result = ensureSerialBackfillMarker(ctx.db);
  console.log(JSON.stringify({ command: "serial-ensure", ok: true, ...result }));
  return 0;
}

async function cmdTClean(ctx) {
  const removed = cleanTFixture(ctx.db);
  console.log(JSON.stringify({ command: "t-clean", ok: true, removed }));
  return 0;
}

function backfillInquiry(db, key, ts, lastTs) {
  const updated = {};
  const run = (label, sql, ...params) => { updated[label] = (updated[label] || 0) + db.prepare(sql).run(...params).changes; };
  if (hasTable(db, "conversation_turns")) run("conversation_turns", "UPDATE conversation_turns SET created_at = ? WHERE turn_id = ?", ts, key);
  if (hasTable(db, "inferred_turns")) {
    run("inferred_turns", "UPDATE inferred_turns SET started_at = ?, created_at = ?, ended_at = ?, updated_at = ? WHERE inferred_turn_id = ?", ts, ts, lastTs, lastTs, key);
  }
  const links = hasTable(db, "inferred_turn_access_logs")
    ? " OR id IN (SELECT access_log_id FROM inferred_turn_access_logs WHERE inferred_turn_id = ?)" : "";
  const params = [key, key, key, ...(links ? [key] : [])];
  const ids = db.prepare(
    `SELECT id FROM access_log WHERE lucy_turn_id = ? OR effective_turn_id = ? OR original_turn_id = ?${links} ORDER BY id`
  ).all(...params).map((r) => r.id);
  ids.forEach((id, index) => {
    backfillCall(db, id, index === ids.length - 1 ? lastTs : ts, updated);
  });
  if (hasTable(db, "inquiry_registration_requests")) run("inquiry_registration_requests", "UPDATE inquiry_registration_requests SET created_at = ? WHERE result_inquiry_id = ?", ts, key);
  if (hasTable(db, "association_revisions")) run("association_revisions", "UPDATE association_revisions SET ts = ? WHERE original_turn_id = ? OR effective_turn_id = ?", lastTs, key, key);
  updated.calls = ids.length;
  return updated;
}

function backfillCall(db, id, ts, updated) {
  const bump = (label, n) => { updated[label] = (updated[label] || 0) + n; };
  const ms = Date.parse(ts);
  bump("access_log", db.prepare("UPDATE access_log SET ts = ? WHERE id = ?").run(ts, id).changes);
  if (hasTable(db, "access_log_sources")) bump("access_log_sources", db.prepare("UPDATE access_log_sources SET ts = ?, created_at = ? WHERE access_log_id = ?").run(ts, ts, id).changes);
  if (hasTable(db, "access_trace_span")) bump("access_trace_span", db.prepare("UPDATE access_trace_span SET started_at_ms = ? WHERE access_log_id = ?").run(ms, id).changes);
  if (hasTable(db, "access_log_attribution_mutations")) bump("access_log_attribution_mutations", db.prepare("UPDATE access_log_attribution_mutations SET ts = ? WHERE access_log_id = ?").run(ts, id).changes);
  if (hasTable(db, "query_artifact_access_log")) bump("query_artifact_access_log", db.prepare("UPDATE query_artifact_access_log SET ts = ? WHERE access_log_id = ?").run(ts, id).changes);
}

async function cmdTBackfill(ctx) {
  const f = ctx.flags;
  const days = Number(f.days);
  if (!Number.isFinite(days) || days <= 0) throw new Error("t-backfill 需要 --days <364|365|366 等>。");
  const nowMs = f["anchor-ms"] ? Number(f["anchor-ms"]) : Date.now();
  const at = (d) => iso(nowMs - Math.round(d * MS_DAY));
  const ts = at(days);
  const lastTs = f["last-call-days"] !== undefined ? at(Number(f["last-call-days"])) : ts;
  const keys = String(f.inquiry || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (keys.length === 0 && !f["request-like"]) throw new Error("需要 --inquiry <问询键,…> 或 --request-like <request_id 模式>。");
  const result = { command: "t-backfill", ok: true, ts, lastTs, inquiries: {}, requestLike: null };
  ctx.db.transaction(() => {
    for (const key of keys) result.inquiries[key] = backfillInquiry(ctx.db, key, ts, lastTs);
    if (f["request-like"]) {
      const ids = ctx.db.prepare("SELECT id FROM access_log WHERE request_id LIKE ?").all(String(f["request-like"])).map((r) => r.id);
      const updated = {};
      for (const id of ids) backfillCall(ctx.db, id, ts, updated);
      result.requestLike = { matched: ids.length, ...updated };
    }
  })();
  console.log(JSON.stringify(result));
  return 0;
}

async function cmdTVerify(ctx) {
  const db = ctx.db;
  const snap = readLatestFixtureLog(db, "uat_ior_t_snapshot");
  if (!snap) throw new Error("缺少 T 基线快照：先执行 t-seed。");
  const s = snap.payload;
  const nowMs = Date.now();
  const ageHours = (nowMs - s.seededAt) / 3_600_000;
  const stale = ageHours > 23 && ctx.flags.force !== true;
  const rec = planRecorder();
  const extra = buildTFixture(rec, s.anchorMs, s.marginMinutes);
  const checks = [];
  const add = (id, ok, detail) => checks.push({ id, ok, detail });

  if (stale) add("fixture-fresh", false, `夹具已播种 ${ageHours.toFixed(1)} 小时（>23），364 天行已可能自然到期；请重新 t-seed（或 --force）`);
  const byCase = {};
  for (const spec of rec.specs) {
    if (!hasTable(db, spec.table)) continue;
    const present = db.prepare(`SELECT COUNT(*) c FROM ${spec.table} WHERE ${spec.key} = ?`).get(spec.val).c > 0;
    const ok = spec.expect === "kept" ? present : !present;
    const entry = (byCase[`${spec.case}[${spec.expect}]`] ||= { wrong: [] });
    if (!ok) entry.wrong.push(`${spec.table}.${spec.key}=${spec.val}（${present ? "仍在" : "已删"}）`);
  }
  for (const [c, e] of Object.entries(byCase)) add(`case:${c}`, e.wrong.length === 0, e.wrong.join("；") || "ok");

  const dangling = db.prepare("SELECT follow_up_of FROM conversation_turns WHERE turn_id = ?").get(extra.danglingKey);
  add("dangling-ref-kept", dangling?.follow_up_of === extra.danglingTarget,
    `follow_up_of=${dangling?.follow_up_of ?? "（追问行已不在）"}，目标已删前序=${extra.danglingTarget}`);

  const metaNow = hasTable(db, "inquiry_serial_meta")
    ? Object.fromEntries(db.prepare("SELECT key, value FROM inquiry_serial_meta").all().map((r) => [r.key, r.value])) : {};
  const metaProblems = [];
  for (const [k, before] of Object.entries(s.serialMeta)) {
    const now = metaNow[k];
    if (now === undefined) metaProblems.push(`${k} 缺失`);
    else if (Number.isFinite(Number(before)) && Number.isFinite(Number(now))) {
      if (Number(now) < Number(before)) metaProblems.push(`${k} ${before}→${now}（回退）`);
    } else if (now !== before) metaProblems.push(`${k} 变更`);
  }
  add("inquiry_serial_meta-unchanged", metaProblems.length === 0, metaProblems.join("；") || `高水位基线 ${s.highWater}`);

  const shrink = [];
  const now = tableCounts(db, NEVER_SHRINK_TABLES);
  for (const [t, before] of Object.entries(s.neverShrink)) if ((now[t] ?? 0) < before) shrink.push(`${t} ${before}→${now[t] ?? 0}`);
  add("never-shrink-tables", shrink.length === 0, shrink.join("；") || "保持现状表与全局状态表行数未减");

  const secNow = securityCounts(ctx.Database, ctx.auditDb);
  if (s.security && secNow) {
    const secShrink = Object.entries(s.security).filter(([t, before]) => (secNow[t] ?? 0) < before).map(([t, before]) => `${t} ${before}→${secNow[t] ?? 0}`);
    add("security.sqlite-not-shrunk", secShrink.length === 0, secShrink.join("；") || "security.sqlite 行数未减");
  } else {
    add("security.sqlite-not-shrunk", true, "SKIPPED：security.sqlite 不可读（本地演练或权限）");
  }

  const purged = hasTable(db, "audit_maintenance_log") ? db.prepare(
    "SELECT COUNT(*) c FROM audit_maintenance_log WHERE event_type = 'inquiry_retention_purge' AND actor = 'system:audit-retention' AND ts >= ?"
  ).get(iso(s.seededAt)).c : 0;
  add("purge-maintenance-log", purged > 0, `播种后的 inquiry_retention_purge 维护日志 ${purged} 条`);

  const highNow = positiveHighWater(db);
  if (ctx.flags["expect-new-inquiry"] === true) {
    add("new-inquiry-above-high-water", highNow > s.highWater, `原高水位 ${s.highWater}，当前最大正序号 ${highNow}`);
  }
  const failed = checks.filter((c) => !c.ok);
  for (const c of checks) console.log(`${c.ok ? "PASS" : "FAIL"}  ${c.id}  ${c.detail}`);
  console.log(JSON.stringify({ command: "t-verify", ok: failed.length === 0, failed: failed.map((c) => c.id), checks: checks.length, highWaterNow: highNow }));
  return failed.length === 0 ? 0 : 1;
}

// ---------------------------------------------------------------------------
// Sc：365 天义务表规模种子
// ---------------------------------------------------------------------------

function seedScaleHost({ flags }) {
  const profile = flags["migration-30d"] === true ? "migration-30d" : String(flags.profile || "obligation-365d");
  const script = path.join(HERE, "seed-scale-audit-rows.mjs");
  const args = [script, "--profile", profile];
  const env = { ...process.env };
  if (flags.local === true) {
    resolveIorTarget(flags, { write: false });
    args.push("--local");
  } else {
    const target = resolveIorTarget(flags, { write: true });
    args.push("--container", target.container, WRITE_CONFIRM);
  }
  if (flags.clean === true) args.push("--clean");
  if (flags["health-url"]) env.UAT_HEALTH_URL = String(flags["health-url"]);
  console.log(`[sc-seed] ${profile} → ${flags.local === true ? "local " + env.AUDIT_DB : args[args.indexOf("--container") + 1]}`);
  return spawnSync(process.execPath, args, { stdio: "inherit", env }).status ?? 1;
}

async function cmdScVerify(ctx) {
  const db = ctx.db;
  const days = num(ctx.flags.days, Number(process.env.UAT_OBLIGATION_DAYS || 365));
  const perDay = num(ctx.flags["calls-per-day"], Number(process.env.UAT_OBLIGATION_CALLS_PER_DAY || 1));
  const cpd = Math.max(1, Math.floor(perDay));
  const one = (sql, ...p) => db.prepare(sql).get(...p).c;
  const rows = [];
  const expectEq = (table, label, sql, expected, ...p) => {
    if (!hasTable(db, table)) return;
    const actual = one(sql, ...p);
    rows.push({ table: label, expected, actual, ok: actual === expected });
  };
  expectEq("conversation_turns", "conversation_turns", "SELECT COUNT(*) c FROM conversation_turns WHERE turn_id LIKE 'uat-scale-turn-%'", days);
  expectEq("inferred_turns", "inferred_turns", "SELECT COUNT(*) c FROM inferred_turns WHERE inferred_turn_id LIKE 'uat-scale-inf-%'", days);
  expectEq("inferred_turn_access_logs", "inferred_turn_access_logs", "SELECT COUNT(*) c FROM inferred_turn_access_logs WHERE inferred_turn_id LIKE 'uat-scale-inf-%'", days);
  expectEq("inquiry_correlation_serial", "inquiry_correlation_serial", "SELECT COUNT(*) c FROM inquiry_correlation_serial WHERE correlation_key LIKE 'uat-scale-%'", days * 2);
  expectEq("association_revisions", "association_revisions", "SELECT COUNT(*) c FROM association_revisions WHERE original_turn_id LIKE 'uat-scale-turn-%'", days);
  expectEq("access_log", "access_log(义务调用)", "SELECT COUNT(*) c FROM access_log WHERE request_id LIKE 'uat-scale-obl-%'", days * (cpd + 1));
  expectEq("access_log_sources", "access_log_sources(义务)", "SELECT COUNT(*) c FROM access_log_sources s JOIN access_log a ON a.id = s.access_log_id WHERE a.request_id LIKE 'uat-scale-obl-%'", days * cpd);
  expectEq("access_trace_span", "access_trace_span", "SELECT COUNT(*) c FROM access_trace_span WHERE trace_id LIKE 'uat-scale-trace-%'", days);
  expectEq("access_log_attribution_mutations", "access_log_attribution_mutations", "SELECT COUNT(*) c FROM access_log_attribution_mutations m JOIN access_log a ON a.id = m.access_log_id WHERE a.request_id LIKE 'uat-scale-obl-%'", days);
  expectEq("query_artifact_access_log", "query_artifact_access_log", "SELECT COUNT(*) c FROM query_artifact_access_log WHERE actor = 'uat-scale-seed'", days);
  expectEq("permission_snapshots", "permission_snapshots", "SELECT COUNT(*) c FROM permission_snapshots WHERE hash LIKE 'uat-scale-perm-%'", days);
  expectEq("security_operation_projection", "security_operation_projection", "SELECT COUNT(*) c FROM security_operation_projection WHERE operation_id LIKE 'uat-scale-op-%'", days);
  expectEq("audit_maintenance_log", "audit_maintenance_log", "SELECT COUNT(*) c FROM audit_maintenance_log WHERE actor = 'uat-scale-seed'", days);
  expectEq("ingress_reconcile_window", "ingress_reconcile_window", "SELECT COUNT(*) c FROM ingress_reconcile_window WHERE resume_stage = 'uat-scale-seed'", days);
  expectEq("trace_events", "trace_events(义务，容量上限不得提前删)", "SELECT COUNT(*) c FROM trace_events WHERE trace_id LIKE 'uat-scale-trace-%'", days);
  expectEq("evidence_events", "evidence_events(义务，容量上限不得提前删)", "SELECT COUNT(*) c FROM evidence_events WHERE trace_id LIKE 'uat-scale-trace-%'", days);

  const checks = rows.map((r) => ({ id: `rows:${r.table}`, ok: r.ok, detail: `期望 ${r.expected}／实际 ${r.actual}` }));
  const oldest = hasTable(db, "conversation_turns")
    ? db.prepare("SELECT MIN(created_at) m FROM conversation_turns WHERE turn_id LIKE 'uat-scale-turn-%'").get().m : null;
  const oldestDays = oldest ? (Date.now() - Date.parse(oldest)) / MS_DAY : null;
  checks.push({
    id: "oldest-day-coverage",
    ok: oldestDays !== null && oldestDays >= Math.min(days - 1, 364) - 0.01,
    detail: `最旧义务问询距今 ${oldestDays === null ? "无" : oldestDays.toFixed(2)} 天（要求 ≥ ${Math.min(days - 1, 364)}）`
  });
  const fields = ["args_exec", "attempts", "sql_text", "sql_sent", "sql_exec"].filter((c) => hasColumn(db, "access_log", c));
  if (fields.length > 0) {
    const incomplete = db.prepare(
      `SELECT COUNT(*) c FROM access_log WHERE request_id LIKE 'uat-scale-obl-%' AND (${fields.map((c) => `${c} IS NULL OR ${c} = ''`).join(" OR ")})`
    ).get().c;
    checks.push({ id: "obligation-fields-complete", ok: incomplete === 0, detail: `义务调用中 ${fields.join("／")} 有空值的行 ${incomplete}` });
  }
  if (hasTable(db, "inquiry_registration_requests")) {
    const reg = one("SELECT COUNT(*) c FROM inquiry_registration_requests WHERE session_key LIKE 'uat-scale-%'");
    checks.push({ id: "registration-ttl-note", ok: true, detail: `登记请求按 30 分钟到期，清理后剩 ${reg}／${days}（不计失败）` });
  }
  const failed = checks.filter((c) => !c.ok);
  for (const c of checks) console.log(`${c.ok ? "PASS" : "FAIL"}  ${c.id}  ${c.detail}`);
  console.log(JSON.stringify({ command: "sc-verify", ok: failed.length === 0, failed: failed.map((c) => c.id), days, callsPerDay: cpd }));
  return failed.length === 0 ? 0 : 1;
}

// ---------------------------------------------------------------------------

export const USAGE = [
  "用法：node scripts/uat/ior-retention-fixture.mjs <命令> <目标> [参数]",
  `目标（必须显式，仅 IOR 隔离栈）：--compose-project ${DEFAULT_COMPOSE_PROJECT}｜--container <名>｜UAT_LUCY_CONTAINER｜UAT_LUCY_COMPOSE_PROJECT；写命令加 ${WRITE_CONFIRM}`,
  "命令：t-seed｜t-backfill｜purge｜t-verify｜t-clean｜serial-ensure｜sc-seed｜sc-verify（详见文件头注释）"
].join("\n");

export const COMMANDS = {
  "t-seed": { write: true, inside: cmdTSeed },
  "t-backfill": { write: true, inside: cmdTBackfill },
  purge: { write: true, inside: cmdPurge },
  "t-verify": { write: false, inside: cmdTVerify },
  "t-clean": { write: true, inside: cmdTClean },
  "serial-ensure": { write: true, inside: cmdSerialEnsure },
  "sc-seed": { write: true, host: seedScaleHost },
  "sc-verify": { write: false, inside: cmdScVerify }
};

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectRun) {
  await runCli({ entryFile: SELF_FILE, commands: COMMANDS, usage: USAGE });
}
