#!/usr/bin/env node
/**
 * seed-scale-audit-rows.mjs — UAT 规模基线造数 ③：审计调用行灌库。
 *
 * SOT：docs/qa/uat/scale-baseline.md。写入 audit.sqlite 的 access_log（+
 * 少量 access_log_sources），ops_calls／ops_call_tables 为视图即时可见。
 * 行量：30 天窗 20 万（近7天50%／7–14天25%／14–30天25%）＋全历史 100 万
 * （窗内 20 万＋31–365 天 80 万），另加 RACS fixtures §3 边界用例行。
 * 分布：80% 集中在 20% Agent；最热单 Agent ≥ 窗内 20%（≥4 万行）；
 * 含无历史 Agent、仅 90 天前活跃 Agent、同毫秒不同 id、窗边界前后各一条。
 *
 * 幂等：所有造数行 request_id 以 'uat-scale-' 前缀，重跑先按前缀删除（含 sources）。
 * 机制：不停机——先 sqlite .backup() 在线一致性备份，再 WAL 并发灌库；
 * ops_calls／ops_call_tables 为视图即时可见，无需重启。
 *
 * 用法（必须显式选择写入目标，默认拒绝）：
 *   本地临时库：AUDIT_DB=/tmp/audit.sqlite node scripts/uat/seed-scale-audit-rows.mjs --local
 *   指定容器：node scripts/uat/seed-scale-audit-rows.mjs --container <name> --i-know-this-writes-container
 * 覆盖：UAT_WINDOW_ROWS（200000）、UAT_HISTORY_ROWS（800000）、LUCY_DEMO_WEBUI_HOST_PORT（55176）
 *
 * REQ-0219 IOR-09／IOR-10 档位（`--profile`，显式环境变量仍优先）：
 *   obligation-365d：窗内 2000／历史 0／义务表 365 天，每天义务调用数取 UAT_OBLIGATION_CALLS_PER_DAY（默认 20，
 *                    应改为样本峰值日速率）；对应夹具 Sc。
 *   migration-30d  ：窗内 20 万／历史 0／义务表 30 天；30 天规模副本，仅用于迁移计时。
 * IOR 档位只允许写 IOR 隔离栈：目标须由 --container／UAT_LUCY_CONTAINER／--compose-project 显式给出，
 * 名称须含 ior，且拒绝 lucy-demo*（除非 UAT_IOR_ALLOW_CONTAINER=<同名容器>）。
 * 健康检查地址可用 UAT_HEALTH_URL 覆盖（隔离栈端口与 demo 不同）。
 */
import { execFileSync } from "node:child_process";
import Database from "better-sqlite3";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const CONTAINER_AUDIT_DB = "/data/lucy/.ktx-ui/audit.sqlite";
const CONTAINER_WRITE_CONFIRM = "--i-know-this-writes-container";
const USAGE = [
  "用法：",
  "  本地临时库：AUDIT_DB=/tmp/audit.sqlite node scripts/uat/seed-scale-audit-rows.mjs --local",
  `  指定容器：node scripts/uat/seed-scale-audit-rows.mjs --container <name> ${CONTAINER_WRITE_CONFIRM}`,
  "默认拒绝写入：缺少显式目标时不会执行任何写操作。"
].join("\n");
const PROFILES = {
  "obligation-365d": { windowRows: 2_000, historyRows: 0, obligationDays: 365, callsPerDay: 20 },
  "migration-30d": { windowRows: 200_000, historyRows: 0, obligationDays: 30, callsPerDay: 1 }
};
const PROFILE_INDEX = process.argv.indexOf("--profile");
const PROFILE_NAME = PROFILE_INDEX >= 0 ? String(process.argv[PROFILE_INDEX + 1] || "") : "";
if (PROFILE_NAME && !PROFILES[PROFILE_NAME]) {
  console.error(`未知 --profile：${PROFILE_NAME}（可选 ${Object.keys(PROFILES).join("／")}）`);
  process.exit(1);
}
const PROFILE = PROFILES[PROFILE_NAME] || {};
const envOr = (name, fallback) => (process.env[name] === undefined || process.env[name] === "" ? fallback : Number(process.env[name]));
const WINDOW_ROWS = envOr("UAT_WINDOW_ROWS", PROFILE.windowRows ?? 200_000);
const HISTORY_ROWS = envOr("UAT_HISTORY_ROWS", PROFILE.historyRows ?? 800_000);
const OBLIGATION_DAYS = envOr("UAT_OBLIGATION_DAYS", PROFILE.obligationDays ?? 365);
// 每天义务调用数（报表调用）：1＝历史行为；IOR Sc 按样本峰值日速率调高。另有每天 1 条推断问询调用。
const OBLIGATION_CALLS_PER_DAY = Math.max(1, Math.floor(envOr("UAT_OBLIGATION_CALLS_PER_DAY", PROFILE.callsPerDay ?? 1)));
// 窗内多灌 500 行余量：任何晚于灌库时刻的校验（now-30d 切边）都会掉几十行，
// 余量保证视图口径计数仍 ≥ 基线 20 万
const WINDOW_HEADROOM = Number(process.env.UAT_WINDOW_HEADROOM || 500);
const HEALTH_URL = process.env.UAT_HEALTH_URL
  || `http://127.0.0.1:${process.env.LUCY_DEMO_WEBUI_HOST_PORT || 55176}/api/health`;
const SEED = 20261123;
const MS_DAY = 86_400_000;

/**
 * 本地临时库验证用的最小义务表结构（`UAT_SEED_CREATE_SCHEMA=1` 时执行）。
 * 真实实例已有完整 schema；`IF NOT EXISTS` 不会覆盖任何现有表。
 */
export const OBLIGATION_DDL = `
  CREATE TABLE IF NOT EXISTS access_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL, user_id TEXT NOT NULL, token_label TEXT, token_hash_prefix TEXT,
    lucy_session_id TEXT, lucy_turn_id TEXT, effective_turn_id TEXT, original_turn_id TEXT,
    tool TEXT NOT NULL, tables TEXT, args_summary TEXT, args_exec TEXT, attempts TEXT,
    query_hash TEXT, query_length INTEGER,
    query_preview TEXT, generated_sql TEXT, sql_text TEXT, sql_missing_reason TEXT,
    sql_sent TEXT, sql_exec TEXT, outcome TEXT NOT NULL, error_detail TEXT, error_detail_replaced INTEGER,
    duration_ms INTEGER NOT NULL, response_bytes INTEGER, response_row_count INTEGER,
    response_column_count INTEGER, response_truncated INTEGER, request_id TEXT NOT NULL,
    trace_id TEXT, role_ids TEXT, permission_snapshot_hash TEXT, eval_mark INTEGER
  );
  CREATE TABLE IF NOT EXISTS access_log_sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT, access_log_id INTEGER NOT NULL,
    ts TEXT NOT NULL, user_id TEXT NOT NULL, tool TEXT NOT NULL,
    connection_id TEXT, schema_name TEXT, source_name TEXT, physical_table TEXT NOT NULL,
    extraction_method TEXT NOT NULL, confidence TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS access_trace_span (
    span_id TEXT PRIMARY KEY, trace_id TEXT NOT NULL, access_log_id INTEGER NOT NULL,
    parent_span_id TEXT, seq INTEGER NOT NULL, stage TEXT NOT NULL,
    started_at_ms INTEGER NOT NULL, duration_ms INTEGER NOT NULL, status TEXT NOT NULL,
    reason_code TEXT, reason_param TEXT, error_category TEXT, attrs_json TEXT,
    derivation_version TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS access_log_attribution_mutations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, access_log_id INTEGER NOT NULL,
    ledger_seq INTEGER, kind TEXT NOT NULL, before_turn_id TEXT, after_turn_id TEXT,
    before_mode TEXT, after_mode TEXT, before_confidence TEXT, after_confidence TEXT,
    before_association_status TEXT, after_association_status TEXT, ts TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS query_artifact_access_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, actor TEXT NOT NULL,
    artifact_ref TEXT NOT NULL, request_id TEXT, query_hash TEXT, access_log_id INTEGER,
    outcome TEXT NOT NULL, error_detail TEXT
  );
  CREATE TABLE IF NOT EXISTS conversation_turns (
    turn_id TEXT PRIMARY KEY, session_id TEXT, user_id TEXT NOT NULL,
    token_hash_prefix TEXT, platform TEXT, client TEXT, question_hash TEXT,
    question_preview TEXT, question_summary TEXT, question_source TEXT NOT NULL,
    redaction_version TEXT, created_at TEXT NOT NULL, follow_up_of TEXT, inquiry_no INTEGER
  );
  CREATE TABLE IF NOT EXISTS inferred_turns (
    inferred_turn_id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
    started_at TEXT NOT NULL, ended_at TEXT NOT NULL, call_count INTEGER NOT NULL,
    business_call_count INTEGER NOT NULL, tool_summary TEXT NOT NULL,
    source_summary TEXT NOT NULL, question_summary TEXT, confidence TEXT NOT NULL,
    evidence_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    inquiry_no INTEGER
  );
  CREATE TABLE IF NOT EXISTS inferred_turn_access_logs (
    inferred_turn_id TEXT NOT NULL, access_log_id INTEGER NOT NULL,
    PRIMARY KEY(inferred_turn_id, access_log_id)
  );
  CREATE TABLE IF NOT EXISTS inquiry_correlation_serial (
    correlation_key TEXT PRIMARY KEY, inquiry_no INTEGER NOT NULL UNIQUE
  );
  CREATE TABLE IF NOT EXISTS inquiry_serial_meta (
    key TEXT PRIMARY KEY, value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS association_revisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, original_turn_id TEXT NOT NULL,
    effective_turn_id TEXT, original_association_status TEXT,
    effective_association_status TEXT NOT NULL, reason TEXT NOT NULL,
    reference_doc TEXT, attribution_rule_version TEXT NOT NULL, actor_kind TEXT NOT NULL,
    actor_id TEXT, instance_id TEXT, instance_start_generation INTEGER,
    ts TEXT NOT NULL, classification_version TEXT NOT NULL,
    expected_revision TEXT, ledger_seq INTEGER,
    UNIQUE(original_turn_id, attribution_rule_version)
  );
  CREATE TABLE IF NOT EXISTS permission_snapshots (
    hash TEXT PRIMARY KEY, created_at TEXT NOT NULL,
    roles_json TEXT NOT NULL, resolved_json TEXT NOT NULL,
    capability_digest TEXT, tool_classification_version TEXT
  );
  CREATE TABLE IF NOT EXISTS security_operation_projection (
    operation_id TEXT PRIMARY KEY, kind TEXT NOT NULL, state TEXT NOT NULL,
    first_seq INTEGER NOT NULL, last_seq INTEGER NOT NULL,
    actor TEXT NOT NULL, actor_type TEXT NOT NULL, network_info TEXT NOT NULL DEFAULT '',
    session_fingerprint TEXT NOT NULL DEFAULT '', trace_id TEXT NOT NULL DEFAULT '',
    policy_version TEXT NOT NULL DEFAULT '', context_version TEXT NOT NULL DEFAULT '',
    method TEXT NOT NULL DEFAULT '', tool TEXT NOT NULL DEFAULT '',
    response_status INTEGER, response_bytes INTEGER, response_sha256 TEXT NOT NULL DEFAULT '',
    detail TEXT NOT NULL DEFAULT '', admitted_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS inquiry_registration_requests (
    session_key TEXT NOT NULL, request_id TEXT NOT NULL, request_signature TEXT NOT NULL,
    result_inquiry_id TEXT NOT NULL, created_at TEXT NOT NULL,
    PRIMARY KEY(session_key, request_id)
  );
  CREATE TABLE IF NOT EXISTS audit_maintenance_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, event_type TEXT NOT NULL,
    actor TEXT NOT NULL, reason TEXT NOT NULL, request_id TEXT,
    algorithm_version TEXT NOT NULL, scanned INTEGER NOT NULL, matched INTEGER NOT NULL,
    updated INTEGER NOT NULL, before_digest TEXT NOT NULL, after_digest TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS trace_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, trace_id TEXT NOT NULL, session_id TEXT,
    turn_id TEXT, span_id TEXT NOT NULL, parent_span_id TEXT, span_type TEXT NOT NULL,
    actor_kind TEXT NOT NULL, actor_id TEXT, status TEXT NOT NULL,
    started_at TEXT NOT NULL, ended_at TEXT, request_id TEXT,
    policy_decision_json TEXT, artifact_hashes_json TEXT NOT NULL DEFAULT '[]',
    metadata_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS evidence_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, trace_event_id INTEGER, trace_id TEXT NOT NULL,
    evidence_kind TEXT NOT NULL, evidence_ref TEXT NOT NULL, evidence_version TEXT,
    evidence_hash TEXT, relation TEXT NOT NULL, reviewer_json TEXT,
    metadata_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ingress_reconcile_window (
    window_start_ms INTEGER PRIMARY KEY, window_end_ms INTEGER NOT NULL,
    state TEXT NOT NULL, pending_reasons TEXT NOT NULL DEFAULT '[]',
    oldest_live_at_ms INTEGER, ingress_count INTEGER NOT NULL DEFAULT 0,
    missing_count INTEGER NOT NULL DEFAULT 0, duplicate_count INTEGER NOT NULL DEFAULT 0,
    no_terminal_count INTEGER NOT NULL DEFAULT 0,
    missing_keys TEXT NOT NULL DEFAULT '[]', duplicate_keys TEXT NOT NULL DEFAULT '[]',
    no_terminal_keys TEXT NOT NULL DEFAULT '[]', late_count INTEGER NOT NULL DEFAULT 0,
    metadata_only_count INTEGER NOT NULL DEFAULT 0, settled_at_ms INTEGER,
    updated_at_ms INTEGER NOT NULL, resume_stage TEXT
  );
`;

function docker(...args) {
  return execFileSync("docker", args, { stdio: ["pipe", "pipe", "pipe"] });
}

// 在容器内执行的灌库脚本：确定性 PRNG + 分事务批量插入
const INSERTER_JS = String.raw`
const D = require(process.env.AUDIT_SQLITE_MODULE || "/app/node_modules/better-sqlite3");
const SEED = ${SEED};
const WINDOW_ROWS = ${WINDOW_ROWS};
const HISTORY_ROWS = ${HISTORY_ROWS};
const WINDOW_HEADROOM = ${WINDOW_HEADROOM};
const OBLIGATION_DAYS = ${OBLIGATION_DAYS};
const OBLIGATION_CALLS_PER_DAY = ${OBLIGATION_CALLS_PER_DAY};
const MS_DAY = 86400000;
const OBLIGATION_DDL = ${JSON.stringify(OBLIGATION_DDL)};

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(SEED);
const int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const iso = (d) => new Date(d).toISOString();

// ---- Agent 人口（与 access.yaml 对齐：uat_agent_001..499 + demo 两个） ----
// 498＝无历史、497＝仅 90 天前活跃，均为边界夹具；窗内活跃须 ≥499（§1.1），
// 纯 seed（无 demo 真实用量叠加）需人口 499 才能自足达标。
const AGENTS = [];
for (let i = 1; i <= 499; i++) AGENTS.push("uat_agent_" + String(i).padStart(3, "0"));
AGENTS.push("demo_agent", "demo_ops");
const NO_HISTORY_AGENT = "uat_agent_498";      // 无历史用户
const NINETY_DAY_AGENT = "uat_agent_497";      // 仅 90 天前活跃
const HOTTEST = "uat_agent_001";               // 最热单 Agent ≥ 窗内 20%
const HOT_COUNT = 100;                          // 20% 热 Agent（不含 hottest）
const hot = AGENTS.filter(a => a !== HOTTEST && a !== NO_HISTORY_AGENT && a !== NINETY_DAY_AGENT)
  .sort(() => rand() - 0.5).slice(0, HOT_COUNT);
const warm = AGENTS.filter(a => !hot.includes(a) && a !== HOTTEST &&
  a !== NO_HISTORY_AGENT && a !== NINETY_DAY_AGENT);

const TOOLS = ["lucy_query", "lucy_query", "lucy_query", "lucy_read_source",
  "wiki_search", "wiki_read", "lucy_catalog", "dictionary_search"];
const SOURCES = [
  ["demo-mysql", "dataforai", "superstore_orders"],
  ["demo-mysql", "dataforai", "superstore_orders"],
  ["demo-mysql", "dataforai", "superstore_returns"],
  ["demo-mysql", "dataforai", "superstore_people"],
  ["demo-mysql", "dataforai", "superstore_wide_30d"],
];

const now = Date.now();
const DAY_START = (daysBack) => now - daysBack * MS_DAY;

let seq = 0;
const nextReq = (tag) => "uat-scale-" + tag + "-" + String(++seq).padStart(9, "0");

const db = new D(process.env.AUDIT_DB, { fileMustExist: true });
if ((process.env.UAT_SEED_CREATE_SCHEMA || "") === "1") db.exec(OBLIGATION_DDL);

const hasTable = (name) => db.prepare(
  "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name) !== undefined;

// 幂等清理：所有造数行按 uat-scale- 标记删除，不碰真实行。
function cleanupSeededRows() {
  const seededAccess = "SELECT id FROM access_log WHERE request_id LIKE 'uat-scale-%'";
  db.transaction(() => {
    if (hasTable("access_log_sources")) {
      db.prepare("DELETE FROM access_log_sources WHERE access_log_id IN (" + seededAccess + ")").run();
    }
    if (hasTable("access_trace_span")) {
      db.prepare("DELETE FROM access_trace_span WHERE trace_id LIKE 'uat-scale-%' OR access_log_id IN (" + seededAccess + ")").run();
    }
    if (hasTable("access_log_attribution_mutations")) {
      db.prepare("DELETE FROM access_log_attribution_mutations WHERE access_log_id IN (" + seededAccess + ")").run();
    }
    if (hasTable("query_artifact_access_log")) {
      db.prepare("DELETE FROM query_artifact_access_log WHERE actor = 'uat-scale-seed' OR access_log_id IN (" + seededAccess + ")").run();
    }
    if (hasTable("inferred_turn_access_logs")) {
      db.prepare("DELETE FROM inferred_turn_access_logs WHERE inferred_turn_id LIKE 'uat-scale-%' OR access_log_id IN (" + seededAccess + ")").run();
    }
    if (hasTable("association_revisions")) {
      db.prepare("DELETE FROM association_revisions WHERE original_turn_id LIKE 'uat-scale-%' OR effective_turn_id LIKE 'uat-scale-%'").run();
    }
    if (hasTable("permission_snapshots")) {
      db.prepare("DELETE FROM permission_snapshots WHERE hash LIKE 'uat-scale-%'").run();
    }
    if (hasTable("security_operation_projection")) {
      db.prepare("DELETE FROM security_operation_projection WHERE operation_id LIKE 'uat-scale-%'").run();
    }
    if (hasTable("inquiry_registration_requests")) {
      db.prepare("DELETE FROM inquiry_registration_requests WHERE session_key LIKE 'uat-scale-%'").run();
    }
    if (hasTable("audit_maintenance_log")) {
      db.prepare("DELETE FROM audit_maintenance_log WHERE actor = 'uat-scale-seed'").run();
    }
    if (hasTable("evidence_events")) {
      db.prepare("DELETE FROM evidence_events WHERE trace_id LIKE 'uat-scale-%'").run();
    }
    if (hasTable("trace_events")) {
      db.prepare("DELETE FROM trace_events WHERE trace_id LIKE 'uat-scale-%'").run();
    }
    if (hasTable("conversation_turns")) {
      db.prepare("DELETE FROM conversation_turns WHERE turn_id LIKE 'uat-scale-%'").run();
    }
    if (hasTable("inferred_turns")) {
      db.prepare("DELETE FROM inferred_turns WHERE inferred_turn_id LIKE 'uat-scale-%'").run();
    }
    if (hasTable("inquiry_correlation_serial")) {
      db.prepare("DELETE FROM inquiry_correlation_serial WHERE correlation_key LIKE 'uat-scale-%'").run();
    }
    if (hasTable("ingress_reconcile_window")) {
      db.prepare("DELETE FROM ingress_reconcile_window WHERE resume_stage = 'uat-scale-seed'").run();
    }
    db.prepare("DELETE FROM access_log WHERE request_id LIKE 'uat-scale-%'").run();
  })();
}

cleanupSeededRows();
if ((process.env.UAT_SEED_CLEAN || "") === "1") {
  const left = db.prepare("SELECT COUNT(*) AS c FROM access_log WHERE request_id LIKE 'uat-scale-%'").get().c;
  console.log(JSON.stringify({ cleaned: true, remaining: left }));
  db.close();
  process.exit(0);
}
console.log("[inserter] 旧造数行已清理");

const insLog = db.prepare(
  "INSERT INTO access_log (ts, user_id, token_label, tool, outcome, duration_ms, request_id, response_row_count, role_ids, eval_mark) " +
  "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)");
const insSrc = db.prepare(
  "INSERT INTO access_log_sources (access_log_id, ts, user_id, tool, connection_id, schema_name, source_name, physical_table, extraction_method, confidence, created_at) " +
  "VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'parser', 'high', ?)");

function makeRow(ts, agent, tag, withSource) {
  const tool = pick(TOOLS);
  const outcome = rand() < 0.95 ? "ok" : "denied";
  const req = nextReq(tag);
  const info = insLog.run(
    iso(ts), agent, "tk" + int(1, 3), tool, outcome,
    int(15, 900), req, outcome === "ok" ? int(0, 500) : 0,
    JSON.stringify(["uat_role_" + String(int(1, 197)).padStart(3, "0")]));
  if (withSource && tool === "lucy_query") {
    const s = pick(SOURCES);
    insSrc.run(info.lastInsertRowid, iso(ts), agent, tool, s[0], s[1], s[2],
      s[1] + "." + s[2], iso(ts));
  }
}

// ---- 30 天窗：20 万＋500 余量 ----------------------------------------------
// 近7天 50%、7–14 天 25%、14–30 天 25%；hottest 占窗内 20%
const windowTotal = WINDOW_ROWS + WINDOW_HEADROOM;
const windowSpec = [
  { rows: Math.floor(windowTotal * 0.5), fromDays: 0, toDays: 7 },
  { rows: Math.floor(windowTotal * 0.25), fromDays: 7, toDays: 14 },
  { rows: windowTotal - Math.floor(windowTotal * 0.5) - Math.floor(windowTotal * 0.25), fromDays: 14, toDays: 30 },
];
let hottestRemaining = Math.ceil(windowTotal * 0.2);
function windowAgent() {
  if (hottestRemaining > 0) { hottestRemaining--; return HOTTEST; }
  const r = rand();
  if (r < 0.8) return hot[Math.floor(rand() * hot.length)];
  return warm[Math.floor(rand() * warm.length)];
}

let inserted = 0;
for (const spec of windowSpec) {
  const chunk = 25_000;
  for (let done = 0; done < spec.rows; done += chunk) {
    const n = Math.min(chunk, spec.rows - done);
    db.transaction(() => {
      for (let i = 0; i < n; i++) {
        const ts = DAY_START(spec.fromDays) - Math.floor(rand() * (spec.toDays - spec.fromDays) * MS_DAY);
        makeRow(ts, windowAgent(), "w", true);
      }
    })();
    inserted += n;
    console.log("[inserter] 窗内行累计 " + inserted);
  }
}

// ---- 全历史：80 万（31–365 天） --------------------------------------------
const histChunk = 50_000;
for (let done = 0; done < HISTORY_ROWS; done += histChunk) {
  const n = Math.min(histChunk, HISTORY_ROWS - done);
  db.transaction(() => {
    for (let i = 0; i < n; i++) {
      const ts = DAY_START(31) - Math.floor(rand() * 335 * MS_DAY);
      const agent = rand() < 0.8 ? hot[Math.floor(rand() * hot.length)]
        : warm[Math.floor(rand() * warm.length)];
      makeRow(ts, agent, "h", false);
    }
  })();
  inserted += n;
  console.log("[inserter] 全历史累计 " + inserted);
}

// ---- 边界用例行（RACS fixtures §3） ----------------------------------------
const cutoffTs = DAY_START(30);
db.transaction(() => {
  const cutoff = cutoffTs;
  makeRow(cutoff - 1, "uat_agent_002", "boundary", false);   // 窗边界前一条
  makeRow(cutoff, "uat_agent_003", "boundary", false);       // 边界恰一条（窗内）
  makeRow(cutoff + 1, "uat_agent_004", "boundary", false);   // 窗边界后一条
  const sameMs = DAY_START(2);
  makeRow(sameMs, "uat_agent_005", "samems", false);         // 同毫秒不同 id
  makeRow(sameMs, "uat_agent_005", "samems", false);
  makeRow(DAY_START(90), NINETY_DAY_AGENT, "n90", false);    // 仅 90 天前活跃
  makeRow(DAY_START(90) - int(0, 5) * MS_DAY, NINETY_DAY_AGENT, "n90", false);
  // NO_HISTORY_AGENT 不造行（无历史用户）
})();
console.log("[inserter] 边界用例行已写入");

// ---- 365 天义务表：按表回填各自的时间列（UAT-only，负序号不占高水位） ----------
function padDay(day) { return String(day).padStart(4, "0"); }

// 产品在「已有序号却无 backfill_complete 标记」时 fail-closed（问询列表／CSV 500、新问询写入失败）。
// 负序号种子行会触发该状态，播种前按产品语义补写标记；仍有未编号问询时拒绝，须先让产品回填。
function ensureSerialBackfillMarker() {
  if (!hasTable("inquiry_serial_meta")) return;
  if (db.prepare("SELECT 1 FROM inquiry_serial_meta WHERE key = 'backfill_complete'").get()) return;
  let highWater = 0;
  for (const table of ["conversation_turns", "inferred_turns"]) {
    if (!hasTable(table)) continue;
    const loose = db.prepare("SELECT COUNT(*) c FROM " + table + " WHERE inquiry_no IS NULL").get().c;
    if (loose > 0) throw new Error(table + " 有 " + loose + " 行未编号且产品回填标记缺失；先让产品完成一次回填再播种。");
    highWater = Math.max(highWater, Number(db.prepare("SELECT MAX(inquiry_no) m FROM " + table + " WHERE inquiry_no > 0").get().m || 0));
  }
  if (hasTable("inquiry_correlation_serial")) {
    highWater = Math.max(highWater, Number(db.prepare("SELECT MAX(inquiry_no) m FROM inquiry_correlation_serial WHERE inquiry_no > 0").get().m || 0));
  }
  const put = db.prepare("INSERT INTO inquiry_serial_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
  db.transaction(() => { put.run("high_water", String(highWater)); put.run("backfill_complete", "1"); })();
}

function seedObligationRows() {
  if (OBLIGATION_DAYS <= 0) return;
  ensureSerialBackfillMarker();
  const insTurn = db.prepare(
    "INSERT INTO conversation_turns (turn_id, session_id, user_id, platform, client, question_summary, question_source, created_at, follow_up_of, inquiry_no) "
    + "VALUES (?, ?, 'uat_agent_001', 'mcp', 'uat-seed', '义务表问询', 'reported_tool', ?, NULL, ?)");
  const insInferred = db.prepare(
    "INSERT INTO inferred_turns (inferred_turn_id, user_id, started_at, ended_at, call_count, business_call_count, tool_summary, source_summary, question_summary, confidence, evidence_json, created_at, updated_at, inquiry_no) "
    + "VALUES (?, 'uat_agent_001', ?, ?, 1, 1, '[\"lucy_query\"]', '[\"dataforai.superstore_orders\"]', '未上报问询原文', 'high', '{}', ?, ?, ?)");
  const insCallFull = db.prepare(
    "INSERT INTO access_log (ts, user_id, lucy_turn_id, effective_turn_id, original_turn_id, tool, args_summary, generated_sql, outcome, duration_ms, request_id, response_row_count, role_ids, permission_snapshot_hash, eval_mark) "
    + "VALUES (?, 'uat_agent_001', ?, ?, ?, 'lucy_query', ?, ?, 'ok', 12, ?, 1, '[\"uat_role_001\"]', ?, 0)");
  const insSource = db.prepare(
    "INSERT INTO access_log_sources (access_log_id, ts, user_id, tool, connection_id, schema_name, source_name, physical_table, extraction_method, confidence, created_at) "
    + "VALUES (?, ?, 'uat_agent_001', 'lucy_query', 'demo-mysql', 'dataforai', ?, ?, 'parser', 'high', ?)");
  const insSpan = db.prepare(
    "INSERT INTO access_trace_span (span_id, trace_id, access_log_id, seq, stage, started_at_ms, duration_ms, status, derivation_version) "
    + "VALUES (?, ?, ?, 1, 'admission', ?, 1, 'ok', 'v2p5-2')");
  const insMutation = db.prepare(
    "INSERT INTO access_log_attribution_mutations (access_log_id, kind, ts) VALUES (?, 'seed', ?)");
  const insArtifactAccess = db.prepare(
    "INSERT INTO query_artifact_access_log (ts, actor, artifact_ref, request_id, access_log_id, outcome) "
    + "VALUES (?, 'uat-scale-seed', ?, ?, ?, 'ok')");
  const insSerial = db.prepare(
    "INSERT INTO inquiry_correlation_serial (correlation_key, inquiry_no) VALUES (?, ?)");
  const insRevision = db.prepare(
    "INSERT INTO association_revisions (original_turn_id, effective_turn_id, effective_association_status, reason, attribution_rule_version, actor_kind, ts, classification_version) "
    + "VALUES (?, ?, 'confirmed', 'uat_scale_seed', 'uat-scale-v1', 'system', ?, 'v1')");
  const insPermission = db.prepare(
    "INSERT INTO permission_snapshots (hash, created_at, roles_json, resolved_json) VALUES (?, ?, '[\"uat_role_001\"]', '{}')");
  const insRegistration = db.prepare(
    "INSERT INTO inquiry_registration_requests (session_key, request_id, request_signature, result_inquiry_id, created_at) VALUES (?, ?, ?, ?, ?)");
  const insProjection = db.prepare(
    "INSERT INTO security_operation_projection (operation_id, kind, state, first_seq, last_seq, actor, actor_type, admitted_at, updated_at) "
    + "VALUES (?, 'tools/call', 'delivered', 1, 1, 'uat_agent_001', 'agent', ?, ?)");
  const insMaintenance = db.prepare(
    "INSERT INTO audit_maintenance_log (ts, event_type, actor, reason, algorithm_version, scanned, matched, updated, before_digest, after_digest) "
    + "VALUES (?, 'uat_scale_seed', 'uat-scale-seed', ?, 'uat-scale', 0, 0, 0, '', '')");
  const insTrace = db.prepare(
    "INSERT INTO trace_events (trace_id, turn_id, span_id, span_type, actor_kind, status, started_at, request_id, created_at) "
    + "VALUES (?, ?, ?, 'tool_call', 'agent', 'ok', ?, ?, ?)");
  const insEvidence = db.prepare(
    "INSERT INTO evidence_events (trace_id, evidence_kind, evidence_ref, relation, created_at) VALUES (?, 'supporting', ?, 'supporting', ?)");
  const insInferredLink = db.prepare(
    "INSERT INTO inferred_turn_access_logs (inferred_turn_id, access_log_id) VALUES (?, ?)");

  const apply = db.transaction(() => {
    for (let d = 0; d < OBLIGATION_DAYS; d += 1) {
      const dayMs = DAY_START(d);
      const ts = iso(dayMs);
      const tag = padDay(d);
      const turnKey = "uat-scale-turn-" + tag;
      const infKey = "uat-scale-inf-" + tag;
      const permHash = "uat-scale-perm-" + tag;
      const args = JSON.stringify({ dimensions: ["region", "category", "day_" + d] });

      insTurn.run(turnKey, "uat-scale-session-" + tag, ts, -1 - d);
      insInferred.run(infKey, ts, ts, ts, ts, -1001 - d);
      insSerial.run(turnKey, -1 - d);
      insSerial.run(infKey, -1001 - d);
      insPermission.run(permHash, ts);

      const reportCall = insCallFull.run(
        ts, turnKey, turnKey, turnKey, args, "SELECT region, category FROM dataforai.superstore_orders",
        "uat-scale-obl-report-" + tag, permHash
      );
      const inferredCall = insCallFull.run(
        ts, null, null, null, args, "SELECT 1 FROM dataforai.superstore_orders",
        "uat-scale-obl-inferred-" + tag, null
      );
      const reportId = Number(reportCall.lastInsertRowid);
      const inferredId = Number(inferredCall.lastInsertRowid);
      insInferredLink.run(infKey, inferredId);
      // 峰值日速率：同一问询下追加报表调用，各带一条来源行
      for (let k = 2; k <= OBLIGATION_CALLS_PER_DAY; k += 1) {
        const extra = insCallFull.run(
          ts, turnKey, turnKey, turnKey, args, "SELECT region, category FROM dataforai.superstore_orders",
          "uat-scale-obl-extra-" + tag + "-" + String(k).padStart(4, "0"), permHash
        );
        insSource.run(
          Number(extra.lastInsertRowid), ts, "superstore_orders", "dataforai.superstore_orders", ts
        );
      }

      insSource.run(
        reportId, ts,
        d % 30 === 0 ? "superstore_wide_30d" : "superstore_orders",
        d % 30 === 0 ? "dataforai.superstore_wide_30d" : "dataforai.superstore_orders",
        ts
      );
      insSpan.run("uat-scale-span-" + tag, "uat-scale-trace-" + tag, reportId, dayMs);
      insMutation.run(reportId, ts);
      insArtifactAccess.run(ts, "uat-scale-artifact-" + tag, "uat-scale-obl-report-" + tag, reportId);
      insRevision.run(turnKey, turnKey, ts);
      insRegistration.run(
        "uat-scale-session-" + tag, "uat-scale-reg-" + tag, "sig-" + tag, turnKey, ts
      );
      insProjection.run("uat-scale-op-" + tag, dayMs, dayMs);
      insMaintenance.run(ts, "day=" + d);
      insTrace.run(
        "uat-scale-trace-" + tag, turnKey, "uat-scale-trace-span-" + tag, ts,
        "uat-scale-obl-report-" + tag, ts
      );
      insEvidence.run("uat-scale-trace-" + tag, "uat-scale-evidence-" + tag, ts);
    }
  });
  apply();
}

seedObligationRows();

// ---- 宽表来源、长入参（D7 截断包装）与对账窗口 ------------------------------
const crypto = require("crypto");
const hasColumn = (table, column) => {
  if (!hasTable(table)) return false;
  return db.prepare("PRAGMA table_info(" + table + ")").all().some((c) => c.name === column);
};
const sha256hex = (text) => crypto.createHash("sha256").update(text).digest("hex");
function maskCredentials(value) {
  if (Array.isArray(value)) return value.map(maskCredentials);
  if (!value || typeof value !== "object") return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (/(?:password|passwd|pwd|token|secret|api[-_]?key|authorization|credential|bearer|session)|(?:^|[-_])key$/i.test(k)
      && typeof v === "string") {
      out[k] = "[REDACTED]";
    } else {
      out[k] = maskCredentials(v);
    }
  }
  return out;
}
function encodeExecArgs(value) {
  const masked = maskCredentials(value);
  const canonical = JSON.stringify(masked);
  const originalBytes = Buffer.byteLength(canonical, "utf8");
  const digest = sha256hex(canonical);
  if (originalBytes <= 64 * 1024) {
    return { json: canonical, originalBytes, sha256: digest, truncated: false };
  }
  return {
    json: JSON.stringify({
      _lucy_truncated: true,
      original_bytes: originalBytes,
      sha256: digest,
      preview: canonical.slice(0, 256)
    }),
    originalBytes,
    sha256: digest,
    truncated: true
  };
}
function encodeSqlText(sql) {
  const originalBytes = Buffer.byteLength(sql, "utf8");
  const digest = sha256hex(sql);
  if (originalBytes <= 256 * 1024) {
    return { text: sql, originalBytes, sha256: digest, truncated: false };
  }
  let end = 256 * 1024;
  while (end > 0 && (sql.charCodeAt(end) & 0xc0) === 0x80) end -= 1;
  return { text: sql.slice(0, end), originalBytes, sha256: digest, truncated: true };
}

const WIDE_TABLE = "dataforai.superstore_wide_30d";
const longDimensions = Array.from({ length: 30 }, (_, i) => "dim_" + String(i + 1).padStart(2, "0"));
const longArgsObject = {
  dimensions: longDimensions.map((name) => ({ name, values: ["v_" + name] })),
  filters: Array.from({ length: 5 }, (_, i) => ({ field: "dim_" + (i + 1), values: ["值\"" + i, "带引号'"] })),
  nestedCredential: { password: "uat-synthetic-password", token: "uat-synthetic-token" },
  padding: "x".repeat(70 * 1024)
};
const encodedArgs = encodeExecArgs(longArgsObject);
const longSqlRaw = "SELECT " + longDimensions.join(", ")
  + " FROM " + WIDE_TABLE + " WHERE col = 'wide' AND " + "x".repeat(260 * 1024);
const encodedSql = encodeSqlText(longSqlRaw);
const attemptsJson = JSON.stringify([{
  target: "KTX", via: "direct", result: "sent",
  at: iso(DAY_START(2)), reason: "allowed"
}]);

db.transaction(() => {
  const cols = ["ts", "user_id", "tool", "args_summary", "generated_sql", "query_preview",
    "outcome", "duration_ms", "request_id", "response_row_count", "role_ids", "eval_mark"];
  const vals = [iso(DAY_START(2)), "uat_agent_001", "lucy_query",
    JSON.stringify({ note: "wide-30d-long-input", dims: 30 }),
    encodedSql.truncated ? null : encodedSql.text,
    "SELECT 30 dimensions FROM " + WIDE_TABLE, "ok", 250, "uat-scale-long-input", 1,
    '["uat_role_001"]', 0];
  if (hasColumn("access_log", "args_exec")) { cols.push("args_exec"); vals.push(encodedArgs.json); }
  if (hasColumn("access_log", "attempts")) { cols.push("attempts"); vals.push(attemptsJson); }
  if (hasColumn("access_log", "sql_text")) { cols.push("sql_text"); vals.push(encodedSql.text); }
  if (hasColumn("access_log", "sql_missing_reason")) { cols.push("sql_missing_reason"); vals.push(null); }
  if (hasColumn("access_log", "sql_sent")) { cols.push("sql_sent"); vals.push("unknown"); }
  if (hasColumn("access_log", "sql_exec")) { cols.push("sql_exec"); vals.push("unknown"); }
  if (hasColumn("access_log", "error_detail_replaced")) { cols.push("error_detail_replaced"); vals.push(0); }
  const placeholders = cols.map(() => "?").join(", ");
  const wideInfo = db.prepare(
    "INSERT INTO access_log (" + cols.join(", ") + ") VALUES (" + placeholders + ")"
  ).run(...vals);
  db.prepare(
    "INSERT INTO access_log_sources (access_log_id, ts, user_id, tool, connection_id, schema_name, source_name, physical_table, extraction_method, confidence, created_at) "
    + "VALUES (?, ?, 'uat_agent_001', 'lucy_query', 'demo-mysql', 'dataforai', 'superstore_wide_30d', ?, 'parser', 'high', ?)")
    .run(Number(wideInfo.lastInsertRowid), iso(DAY_START(2)), WIDE_TABLE, iso(DAY_START(2)));
})();

if (hasTable("ingress_reconcile_window")) {
  const insWin = db.prepare(
    "INSERT INTO ingress_reconcile_window (window_start_ms, window_end_ms, state, pending_reasons, ingress_count, missing_count, duplicate_count, no_terminal_count, missing_keys, duplicate_keys, no_terminal_keys, late_count, metadata_only_count, settled_at_ms, updated_at_ms, resume_stage) "
    + "VALUES (?, ?, 'settled', '[]', 1, 0, 0, 0, '[]', '[]', '[]', 0, 0, ?, ?, 'uat-scale-seed')");
  db.transaction(() => {
    for (let d = 0; d < OBLIGATION_DAYS; d += 1) {
      const start = DAY_START(d);
      const end = start + 3_600_000;
      insWin.run(start, end, end + 60_000, end + 60_000);
    }
  })();
}
// 义务行补齐 A3 列
if (hasColumn("access_log", "args_exec")) {
  const oblArgs = encodeExecArgs({
    dimensions: Array.from({ length: 30 }, (_, i) => ({ name: "dim_" + (i + 1), values: ["v"] })),
    filters: [{ field: "region", values: ["华东"] }]
  });
  db.prepare(
    "UPDATE access_log SET args_exec = ?, attempts = ?, sql_text = COALESCE(sql_text, generated_sql), sql_sent = COALESCE(sql_sent, 'unknown'), sql_exec = COALESCE(sql_exec, 'unknown') "
    + "WHERE request_id LIKE 'uat-scale-obl-%'"
  ).run(oblArgs.json, JSON.stringify([{ target: "KTX", via: "direct", result: "sent" }]));
}
console.log("[inserter] 义务表与宽表/长入参/对账窗口已写入");

const total = db.prepare("SELECT COUNT(*) c FROM access_log WHERE request_id LIKE 'uat-scale-%'").get().c;
const win = db.prepare("SELECT COUNT(*) c FROM access_log WHERE request_id LIKE 'uat-scale-%' AND ts >= ?").get(iso(new Date(cutoffTs)));
const hotCount = db.prepare("SELECT COUNT(*) c FROM access_log WHERE user_id = ? AND ts >= ?").get(HOTTEST, iso(new Date(cutoffTs)));
const obligation = db.prepare("SELECT COUNT(*) c FROM conversation_turns WHERE turn_id LIKE 'uat-scale-%'").get().c;
console.log(JSON.stringify({ total, window30: win.c, hottest30: hotCount.c, obligation }));
db.close();
`;

function ensureRunning(container) {
  let running = false;
  try {
    running = docker("inspect", "-f", "{{.State.Running}}", container).toString().trim() === "true";
  } catch {
    running = false;
  }
  if (running) return;
  docker("start", container);
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    try {
      const out = execFileSync("curl", ["-sf", HEALTH_URL], { stdio: ["pipe", "pipe", "pipe"] }).toString();
      if (out.includes("gitSha")) return;
    } catch {
      // retry
    }
    execFileSync("sleep", ["3"]);
  }
  throw new Error("健康检查超时：" + HEALTH_URL);
}

// 在容器内执行的一致性备份（VACUUM INTO，不依赖停机、不受 readonly 连接限制）
const BACKUP_JS = String.raw`
const D = require(process.env.AUDIT_SQLITE_MODULE || "/app/node_modules/better-sqlite3");
const db = new D(process.env.AUDIT_DB, { fileMustExist: true });
const target = process.argv[2];
db.exec("VACUUM INTO '" + target + "'");
db.close();
console.log("backed-up " + target);
`;

const CLEAN = process.argv.includes("--clean");

function localVerify(auditDb) {
  const database = new Database(auditDb, { readonly: true, fileMustExist: true });
  try {
    const total = database
      .prepare("SELECT COUNT(*) c FROM access_log WHERE request_id LIKE 'uat-scale-%'")
      .get().c;
    const obligation = database
      .prepare("SELECT COUNT(*) c FROM conversation_turns WHERE turn_id LIKE 'uat-scale-%'")
      .get().c;
    const hasArgsExec = database.prepare("PRAGMA table_info(access_log)").all().some((c) => c.name === "args_exec");
    const longRow = database
      .prepare("SELECT args_summary, " + (hasArgsExec ? "args_exec" : "NULL AS args_exec") + ", generated_sql, sql_text FROM access_log WHERE request_id = 'uat-scale-long-input'")
      .get() || {};
    let longOriginalBytes = 0;
    if (typeof longRow.args_exec === "string" && longRow.args_exec.includes("_lucy_truncated")) {
      try { longOriginalBytes = JSON.parse(longRow.args_exec).original_bytes || 0; } catch { longOriginalBytes = 0; }
    } else {
      longOriginalBytes = Buffer.byteLength(String(longRow.args_summary || ""), "utf8");
    }
    const wideSources = database
      .prepare("SELECT COUNT(*) c FROM access_log_sources WHERE physical_table = 'dataforai.superstore_wide_30d'")
      .get().c;
    const reconcile = database.prepare(
      "SELECT COUNT(*) c FROM sqlite_master WHERE type='table' AND name='ingress_reconcile_window'"
    ).get().c
      ? database.prepare("SELECT COUNT(*) c FROM ingress_reconcile_window WHERE resume_stage = 'uat-scale-seed'").get().c
      : 0;
    return { total, obligation, longOriginalBytes, wideSources, reconcile };
  } finally {
    database.close();
  }
}

/** IOR 档位只写隔离栈：拒绝 lucy-demo*，名称须含 ior（可用 UAT_IOR_ALLOW_CONTAINER 精确放行）。 */
export function assertIorIsolationTarget(container) {
  if (/^lucy-demo(-|$)/.test(container)) {
    throw new Error(`拒绝写入 demo 容器：${container}。IOR 夹具只允许隔离栈（如 lucy-ior-uat）。`);
  }
  if (process.env.UAT_IOR_ALLOW_CONTAINER === container) return;
  if (!/ior/i.test(container)) {
    throw new Error(`目标容器名未含 ior：${container}。IOR 夹具只允许隔离栈；确需放行请设 UAT_IOR_ALLOW_CONTAINER=${container}。`);
  }
}

function resolveTarget() {
  const args = process.argv.slice(2);
  const local = args.includes("--local");
  const confirmContainer = args.includes(CONTAINER_WRITE_CONFIRM);
  const containerIndex = args.indexOf("--container");
  const projectIndex = args.indexOf("--compose-project");
  const composeProject = projectIndex >= 0
    ? String(args[projectIndex + 1] || "")
    : (PROFILE_NAME ? String(process.env.UAT_LUCY_COMPOSE_PROJECT || "") : "");
  let container = containerIndex >= 0 ? String(args[containerIndex + 1] || "") : "";
  if (PROFILE_NAME && !local) {
    // IOR 档位：目标必须显式（--container／UAT_LUCY_CONTAINER／--compose-project），且只允许 IOR 隔离栈
    if (!container) container = String(process.env.UAT_LUCY_CONTAINER || "");
    if (!container && composeProject) container = `${composeProject}-lucy-1`;
    if (!container) {
      throw new Error(`--profile ${PROFILE_NAME} 必须显式给出 --container／UAT_LUCY_CONTAINER／--compose-project（隔离栈 lucy-ior-uat）。\n${USAGE}`);
    }
    assertIorIsolationTarget(container);
  }
  if (local) {
    if (confirmContainer || container) {
      throw new Error(`--local 与容器模式互斥。\n${USAGE}`);
    }
    const auditDb = process.env.AUDIT_DB || process.env.LUCY_AUDIT_DB || "";
    if (!auditDb) {
      throw new Error(`--local 必须设置 AUDIT_DB（或 LUCY_AUDIT_DB）指向临时审计库。\n${USAGE}`);
    }
    return { local: true, auditDb, container: null };
  }
  if (confirmContainer || container) {
    if (!confirmContainer || !container) {
      throw new Error(`容器模式必须同时显式给出 --container <name> 与 ${CONTAINER_WRITE_CONFIRM}。\n${USAGE}`);
    }
    return { local: false, auditDb: CONTAINER_AUDIT_DB, container };
  }
  throw new Error(`默认拒绝写入容器：请显式选择目标后重试。\n${USAGE}`);
}

function main() {
  const target = resolveTarget();
  console.log(`[seed-audit] 目标：窗内 ${WINDOW_ROWS}／全历史 ${HISTORY_ROWS}＋义务表 ${OBLIGATION_DAYS} 天`);
  const tmp = mkdtempSync(path.join(tmpdir(), "uat-seed-audit-"));
  const inserter = path.join(tmp, "inserter.js");
  writeFileSync(inserter, INSERTER_JS);
  // docker cp preserves a restrictive host umask. Only this generated fixture is shared with container UID 10001.
  chmodSync(inserter, 0o644);

  const inserterEnv = {
    ...process.env,
    AUDIT_DB: target.auditDb,
    ...(CLEAN ? { UAT_SEED_CLEAN: "1" } : {}),
    ...(process.env.UAT_SEED_CREATE_SCHEMA ? { UAT_SEED_CREATE_SCHEMA: process.env.UAT_SEED_CREATE_SCHEMA } : {})
  };

  if (target.local) {
    const modulePath = process.env.AUDIT_SQLITE_MODULE
      || path.join(process.cwd(), "node_modules", "better-sqlite3");
    execFileSync(process.execPath, [inserter], {
      env: { ...inserterEnv, AUDIT_SQLITE_MODULE: modulePath },
      stdio: ["pipe", "pipe", "pipe"]
    });
    const r = localVerify(target.auditDb);
    console.log(`[seed-audit] 本地复核：调用行 ${r.total}／义务问询 ${r.obligation}／长入参原始 ${r.longOriginalBytes} 字节／宽表来源 ${r.wideSources}／对账窗口 ${r.reconcile}`);
    process.exit(0);
  }

  const container = target.container;
  ensureRunning(container);

  // 1) 一致性备份（容器运行态，不停止服务）
  const stamp = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 17);
  const backupJs = path.join(tmp, "backup.js");
  writeFileSync(backupJs, BACKUP_JS);
  // docker cp preserves a restrictive host umask. Only this generated fixture is shared with container UID 10001.
  chmodSync(backupJs, 0o644);
  docker("cp", backupJs, `${container}:/tmp/uat-audit-backup.js`);
  execFileSync("docker", ["exec", "-e", `AUDIT_DB=${CONTAINER_AUDIT_DB}`, container, "node",
    "/tmp/uat-audit-backup.js", `${CONTAINER_AUDIT_DB}.bak-${stamp}`], { stdio: ["pipe", "pipe", "pipe"] });
  console.log(`[seed-audit] 已备份 ${CONTAINER_AUDIT_DB}.bak-${stamp}`);

  // 2) 灌库（WAL 并发读写；视图即时可见，无需重启）
  docker("cp", inserter, `${container}:/tmp/uat-audit-inserter.js`);
  console.log("[seed-audit] 开始灌库（约 1–3 分钟）…");
  const envArgs = [
    "-e", `AUDIT_DB=${CONTAINER_AUDIT_DB}`,
    ...(process.env.AUDIT_SQLITE_MODULE ? ["-e", `AUDIT_SQLITE_MODULE=${process.env.AUDIT_SQLITE_MODULE}`] : []),
    ...(CLEAN ? ["-e", "UAT_SEED_CLEAN=1"] : [])
  ];
  const out = execFileSync("docker", ["exec", ...envArgs, container,
    "node", "/tmp/uat-audit-inserter.js"], { stdio: ["pipe", "pipe", "pipe"] }).toString();
  console.log(out.trim().split("\n").slice(-8).join("\n"));

  // 3) 复核（经 ops_calls 视图口径）
  const verifyJs = [
    'const D=require(process.env.AUDIT_SQLITE_MODULE||"/app/node_modules/better-sqlite3");',
    "const db=new D(process.env.AUDIT_DB,{readonly:true,fileMustExist:true});",
    'const total=db.prepare("SELECT COUNT(*) c FROM ops_calls WHERE request_id LIKE \'uat-scale-%\'").get().c;',
    // 30 天切边直接用 now-30d；窗内 500 行余量吸收切边漂移
    "const cutoff=new Date(Date.now()-30*86400000).toISOString();",
    'const win=db.prepare("SELECT COUNT(*) c FROM ops_calls WHERE request_id LIKE \'uat-scale-%\' AND ts>=?").get(cutoff).c;',
    'const agents=db.prepare("SELECT COUNT(DISTINCT agent_id) c FROM ops_calls WHERE ts>=?").get(cutoff).c;',
    'const hot=db.prepare("SELECT COUNT(*) c FROM ops_calls WHERE agent_id=\'uat_agent_001\' AND ts>=?").get(cutoff).c;',
    'const obligation=db.prepare("SELECT COUNT(*) c FROM conversation_turns WHERE turn_id LIKE \'uat-scale-%\'").get().c;',
    'const hasArgsExec=db.prepare("PRAGMA table_info(access_log)").all().some(c=>c.name==="args_exec");',
    'const longRow=db.prepare("SELECT args_summary,"+(hasArgsExec?"args_exec":"NULL AS args_exec")+" FROM access_log WHERE request_id=\'uat-scale-long-input\'").get()||{};',
    'let longInput=0; try{const p=JSON.parse(String(longRow.args_exec||"")); longInput=p&&p.original_bytes||0;}catch{longInput=Buffer.byteLength(String(longRow.args_summary||""),"utf8");}',
    'const wide=db.prepare("SELECT COUNT(*) c FROM access_log_sources WHERE physical_table=\'dataforai.superstore_wide_30d\'").get().c;',
    'const reconcile=db.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE type=\'table\' AND name=\'ingress_reconcile_window\'").get().c?db.prepare("SELECT COUNT(*) c FROM ingress_reconcile_window WHERE resume_stage=\'uat-scale-seed\'").get().c:0;',
    "console.log(JSON.stringify({total,window30:win,activeAgents30d:agents,hottest30:hot,obligation,longInput,wide,reconcile}));",
    "db.close();",
  ].join("");
  const r = JSON.parse(execFileSync("docker", ["exec", "-e", `AUDIT_DB=${CONTAINER_AUDIT_DB}`, container,
    "node", "-e", verifyJs], { stdio: ["pipe", "pipe", "pipe"] }).toString());
  console.log(`[seed-audit] 复核（视图口径）：窗内 ${r.window30}／全历史 ${r.total}／30天活跃 Agent ${r.activeAgents30d}／最热 Agent ${r.hottest30}／义务问询 ${r.obligation}／长入参原始 ${r.longInput} 字节／宽表来源 ${r.wide}／对账窗口 ${r.reconcile}`);
  const needAgents = Math.min(100, Math.max(1, Math.floor(WINDOW_ROWS / 2)));
  const ok = r.window30 >= WINDOW_ROWS && r.total >= WINDOW_ROWS + HISTORY_ROWS && r.activeAgents30d >= needAgents
    && (r.obligation ?? 0) >= Math.min(OBLIGATION_DAYS, 1)
    && (r.longInput ?? 0) > 64 * 1024
    && (r.wide ?? 0) >= 1;
  console.log(ok ? "[seed-audit] 完成，基线达标" : "[seed-audit] 复核未达标");
  process.exit(ok ? 0 : 1);
}

const isDirectRun = process.argv[1]
  && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectRun) {
  try {
    main();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
