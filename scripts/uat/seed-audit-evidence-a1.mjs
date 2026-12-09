#!/usr/bin/env node
/**
 * seed-audit-evidence-a1.mjs — UAT-SUITE-AUDIT-EVIDENCE-A1 夹具（Seed-A1 / REQ-0127）。
 *
 * 优先复用 scale-baseline 审计水位（`seed-scale-audit-rows.mjs`），再幂等注入
 * SC-A1-04 complete-可达增量（confirmed 问询＋snapshot＋sources＋ledger_seq）。
 *
 * 规模下限（本套件，非全局百万水位）：access_log ≥10_000；去重 Agent ≥5；
 * 问询 reported＋inferred；inquiryKind 业务（real）／管理（session_visit）各 ≥1。
 *
 * 用法：
 *   node scripts/uat/seed-audit-evidence-a1.mjs
 *   node scripts/uat/seed-audit-evidence-a1.mjs --ensure-scale   # 不足时先灌 scale 审计行
 *   node scripts/uat/seed-audit-evidence-a1.mjs --dry-run        # 只读计数，不写库
 *
 * 覆盖：UAT_LUCY_CONTAINER、LUCY_DEMO_WEBUI_HOST_PORT
 *
 * SOT：docs/qa/uat/suites/audit-evidence-chain-a1/fixtures.md
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const LUCY = process.env.UAT_LUCY_CONTAINER || resolveLucyContainer();
const AUDIT_DB = "/data/lucy/.ktx-ui/audit.sqlite";
const HEALTH_URL = `http://127.0.0.1:${process.env.LUCY_DEMO_WEBUI_HOST_PORT || 55176}/api/health`;
const PREFIX = "uat-aec-a1-";
const FLOOR_ACCESS = 10_000;
const FLOOR_AGENTS = 5;
const argv = new Set(process.argv.slice(2));
const ENSURE_SCALE = argv.has("--ensure-scale");
const DRY_RUN = argv.has("--dry-run");

const SESSION_VISIT_PREFIX = "会话建立：";

function resolveLucyContainer() {
  for (const name of ["compose-lucy-1", "project-lucy-lucy-1"]) {
    try {
      if (execFileSync("docker", ["inspect", "-f", "{{.State.Running}}", name], { stdio: ["pipe", "pipe", "pipe"] })
        .toString().trim() === "true") return name;
    } catch { /* next */ }
  }
  return "compose-lucy-1";
}

function docker(...args) {
  return execFileSync("docker", args, { stdio: ["pipe", "pipe", "pipe"] });
}

function containerRunning(name) {
  try {
    return docker("inspect", "-f", "{{.State.Running}}", name).toString().trim() === "true";
  } catch {
    return false;
  }
}

function dockerNodeEval(js) {
  const out = docker("exec", "-e", `AUDIT_DB=${AUDIT_DB}`, LUCY, "node", "-e", js).toString().trim();
  return out ? JSON.parse(out) : {};
}

function readCounts() {
  const js = [
    'const D=require("/app/node_modules/better-sqlite3");',
    "const db=new D(process.env.AUDIT_DB,{readonly:true,fileMustExist:true});",
    'const accessLog=db.prepare("SELECT COUNT(*) c FROM access_log").get().c;',
    'const agents=db.prepare("SELECT COUNT(DISTINCT user_id) c FROM access_log").get().c;',
    'const reported=db.prepare("SELECT COUNT(*) c FROM conversation_turns WHERE question_source IN (\'reported\',\'reported_tool\')").get().c;',
    'const inferred=db.prepare("SELECT COUNT(*) c FROM inferred_turns").get().c;',
    'const completeAnchor=db.prepare(`SELECT COUNT(*) c FROM access_log WHERE request_id=?`).get("uat-aec-a1-complete-req").c;',
    "console.log(JSON.stringify({accessLog,agents,reported,inferred,completeAnchor}));",
    "db.close();",
  ].join("");
  return dockerNodeEval(js);
}

const SNAP_HASH = createHash("sha256").update("uat-aec-a1-permission-snapshot-v1").digest("hex");

const INSERTER_JS = String.raw`
const D = require("/app/node_modules/better-sqlite3");
const crypto = require("crypto");
const PREFIX = "${PREFIX}";
const SNAP_HASH = "${SNAP_HASH}";
const SESSION_VISIT_PREFIX = "${SESSION_VISIT_PREFIX}";

const db = new D(process.env.AUDIT_DB, { fileMustExist: true });

function delByRequest(prefix) {
  db.prepare("DELETE FROM access_log_sources WHERE access_log_id IN (SELECT id FROM access_log WHERE request_id LIKE ?)").run(prefix + "%");
  db.prepare("DELETE FROM inferred_turn_access_logs WHERE access_log_id IN (SELECT id FROM access_log WHERE request_id LIKE ?)").run(prefix + "%");
  db.prepare("DELETE FROM access_log WHERE request_id LIKE ?").run(prefix + "%");
}
function delTurns(prefix) {
  db.prepare("DELETE FROM conversation_turns WHERE turn_id LIKE ?").run(prefix + "%");
  db.prepare("DELETE FROM inferred_turn_access_logs WHERE inferred_turn_id LIKE ?").run(prefix + "%");
  db.prepare("DELETE FROM inferred_turns WHERE inferred_turn_id LIKE ?").run(prefix + "%");
}
db.transaction(() => {
  delByRequest(PREFIX);
  delTurns(PREFIX);
})();

// F-02 as-of S：scale 灌库不经过 ensureAsOfBaseline；若 meta 无基线则正式 complete 409。
db.exec(
  "CREATE TABLE IF NOT EXISTS access_log_asof_meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)"
);
const metaBaseline = db
  .prepare("SELECT value FROM access_log_asof_meta WHERE key = 'attribution_journal_baseline_seq'")
  .get();
if (!metaBaseline) {
  db.prepare(
    "INSERT INTO access_log_asof_meta (key, value) VALUES ('attribution_journal_baseline_seq', ?)"
  ).run("0");
}

const maxSeq = db.prepare("SELECT COALESCE(MAX(ledger_seq), 0) m FROM access_log").get().m;
let ledgerSeq = maxSeq;

const agents = ["uat_agent_001", "uat_agent_002", "uat_agent_003", "uat_agent_004", "uat_agent_005"];
const iso = (d) => new Date(d).toISOString();
const now = Date.now();
const tsComplete = iso(now - 3600_000);

db.prepare(
  "INSERT OR IGNORE INTO permission_snapshots (hash, created_at, roles_json, resolved_json, capability_digest, tool_classification_version) VALUES (?, ?, ?, ?, ?, ?)"
).run(SNAP_HASH, tsComplete, '["uat_role_001"]', '{"demo-mysql":{"dataforai.superstore_orders":"read"}}',
  "uat-aec-a1-cap-digest", "ac-p0-cls-1");

const insertCall = db.prepare(
  "INSERT INTO access_log (" +
  "ts, user_id, token_label, tool, outcome, duration_ms, request_id, response_row_count, role_ids, " +
  "lucy_turn_id, original_turn_id, effective_turn_id, association_status, " +
  "event_type, transport_sub_type, transport_status, authorization_status, execution_status, usability_status, " +
  "permission_snapshot_hash, ledger_seq, classification_version, decision_reason" +
  ") VALUES (" +
  "?, ?, 'tk1', ?, 'ok', ?, ?, ?, ?, " +
  "?, ?, ?, 'confirmed', " +
  "'tool_call', 'other', 'succeeded', 'allowed', 'succeeded', 'usable', " +
  "?, ?, 'v2p5-1', 'allowed')"
);

const insertSrc = db.prepare(
  "INSERT INTO access_log_sources (" +
  "access_log_id, ts, user_id, tool, connection_id, schema_name, source_name, physical_table, " +
  "extraction_method, confidence, created_at, ledger_seq" +
  ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'parser', 'high', ?, ?)"
);

const insertTurn = db.prepare(
  "INSERT OR REPLACE INTO conversation_turns (" +
  "turn_id, user_id, question_hash, question_preview, question_summary, question_source, created_at, association_status" +
  ") VALUES (?, ?, ?, ?, ?, ?, ?, 'confirmed')"
);

const insertInferred = db.prepare(
  "INSERT OR REPLACE INTO inferred_turns (" +
  "inferred_turn_id, user_id, started_at, ended_at, call_count, business_call_count, " +
  "tool_summary, source_summary, question_summary, confidence, evidence_json, created_at, updated_at" +
  ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'high', '{}', ?, ?)"
);

const insertLink = db.prepare(
  "INSERT OR IGNORE INTO inferred_turn_access_logs (inferred_turn_id, access_log_id) VALUES (?, ?)"
);

// SC-A1-04 complete-可达锚点
const completeTurn = "uat-aec-a1-complete-turn";
ledgerSeq += 1;
insertTurn.run(completeTurn, agents[0], "uat-aec-a1-qhash-complete", "各地区销售额？", "各地区销售额？", "reported", tsComplete);
const completeInfo = insertCall.run(
  tsComplete, agents[0], "lucy_query", 120, "uat-aec-a1-complete-req", 12,
  '["uat_role_001"]', completeTurn, completeTurn, completeTurn, SNAP_HASH, ledgerSeq
);
insertSrc.run(completeInfo.lastInsertRowid, tsComplete, agents[0], "lucy_query",
  "demo-mysql", "dataforai", "superstore_orders", "dataforai.superstore_orders", tsComplete, ledgerSeq);

// reported 多样性（业务 real）
for (let i = 1; i <= 2; i++) {
  const turn = PREFIX + "reported-turn-" + i;
  const ts = iso(now - (i + 1) * 7200_000);
  ledgerSeq += 1;
  insertTurn.run(turn, agents[i], PREFIX + "qh-r" + i, "预览" + i, "Superstore 利润对比", "reported_tool", ts);
  const info = insertCall.run(ts, agents[i], "lucy_query", 90, PREFIX + "reported-req-" + i, 8,
    '["uat_role_00' + (i + 1) + '"]', turn, turn, turn, SNAP_HASH, ledgerSeq);
  insertSrc.run(info.lastInsertRowid, ts, agents[i], "lucy_query",
    "demo-mysql", "dataforai", "superstore_returns", "dataforai.superstore_returns", ts, ledgerSeq);
}

// inferred 多样性（业务 unreported_query）
for (let i = 3; i <= 4; i++) {
  const inf = PREFIX + "inferred-" + i;
  const ts0 = iso(now - (i + 2) * 5400_000);
  const ts1 = iso(now - (i + 2) * 5300_000);
  ledgerSeq += 1;
  const info = insertCall.run(ts1, agents[i], "lucy_query", 80, PREFIX + "inferred-req-" + i, 5,
    '["uat_role_00' + (i + 1) + '"]', null, null, null, SNAP_HASH, ledgerSeq);
  insertSrc.run(info.lastInsertRowid, ts1, agents[i], "lucy_query",
    "demo-mysql", "dataforai", "superstore_people", "dataforai.superstore_people", ts1, ledgerSeq);
  insertInferred.run(inf, agents[i], ts0, ts1, 1, 1, "lucy_query", "superstore_people", "未上报问数夹具", ts1, ts1);
  insertLink.run(inf, info.lastInsertRowid);
}

// management：session_visit（inferred + 会话建立摘要）
const mgmtInf = PREFIX + "session-visit";
const mgmtTs = iso(now - 900_000);
ledgerSeq += 1;
const mgmtCall = insertCall.run(mgmtTs, agents[4], "tools/list", 15, PREFIX + "session-req", 0,
  '["uat_role_005"]', null, null, null, SNAP_HASH, ledgerSeq);
insertInferred.run(
  mgmtInf, agents[4], mgmtTs, mgmtTs, 1, 0,
  "tools/list", "—", SESSION_VISIT_PREFIX + "Cursor", mgmtTs, mgmtTs
);
insertLink.run(mgmtInf, mgmtCall.lastInsertRowid);

const anchorRow = db
  .prepare(
    "SELECT ts, ledger_seq FROM access_log WHERE request_id = ?"
  )
  .get("uat-aec-a1-complete-req");
const baselineValue = db
  .prepare("SELECT value FROM access_log_asof_meta WHERE key = 'attribution_journal_baseline_seq'")
  .get()?.value ?? null;
const summary = {
  injectedCalls: db.prepare("SELECT COUNT(*) c FROM access_log WHERE request_id LIKE ?").get(PREFIX + "%").c,
  completeAnchor: db.prepare("SELECT COUNT(*) c FROM access_log WHERE request_id = ?").get("uat-aec-a1-complete-req").c,
  maxLedgerSeq: db.prepare("SELECT COALESCE(MAX(ledger_seq),0) m FROM access_log").get().m,
  attributionJournalBaselineSeq: baselineValue,
  completeAnchorTs: anchorRow?.ts ?? null,
  completeAnchorLedgerSeq: anchorRow?.ledger_seq ?? null,
};
console.log(JSON.stringify(summary));
db.close();
`;

function ensureScaleAudit() {
  console.log("[seed-aec-a1] 审计行不足，调用 seed-scale-audit-rows.mjs …");
  const r = spawnSync("node", ["scripts/uat/seed-scale-audit-rows.mjs",
    "--container", LUCY, "--i-know-this-writes-container"], {
    cwd: ROOT,
    env: { ...process.env, UAT_LUCY_CONTAINER: LUCY },
    stdio: "inherit",
  });
  if (r.status !== 0) {
    console.warn("[seed-aec-a1] seed-scale-audit-rows 未完全成功（可能部分达标）");
  }
}

function printReport(counts, status) {
  const payload = {
    status,
    prefix: PREFIX,
    completeSnapshotHash: SNAP_HASH,
    floors: { access_log: FLOOR_ACCESS, distinctAgents: FLOOR_AGENTS, inquiryKinds: 2 },
    counts,
    floorsMet: counts.accessLog >= FLOOR_ACCESS
      && counts.agents >= FLOOR_AGENTS
      && counts.reported >= 1
      && counts.inferred >= 1
      && counts.completeAnchor >= 1,
  };
  console.log(JSON.stringify(payload, null, 2));
  return payload;
}

function main() {
  if (!containerRunning(LUCY)) {
    printReport({ accessLog: null, agents: null, reported: null, inferred: null, completeAnchor: null },
      "BLOCKED: no_demo_stack");
    process.exit(0);
  }

  let before;
  try {
    before = readCounts();
  } catch (e) {
    printReport({ error: String(e).slice(0, 200) }, "BLOCKED: audit_db_unavailable");
    process.exit(0);
  }

  console.log(`[seed-aec-a1] 灌库前：access_log=${before.accessLog} agents=${before.agents} reported=${before.reported} inferred=${before.inferred}`);

  if (!DRY_RUN && before.accessLog < FLOOR_ACCESS && ENSURE_SCALE) {
    ensureScaleAudit();
    before = readCounts();
  }

  if (!DRY_RUN) {
    const tmp = mkdtempSync(path.join(tmpdir(), "uat-seed-aec-a1-"));
    const inserter = path.join(tmp, "inserter.js");
    writeFileSync(inserter, INSERTER_JS);
    docker("cp", inserter, `${LUCY}:/tmp/uat-aec-a1-inserter.js`);
    const out = docker("exec", "-e", `AUDIT_DB=${AUDIT_DB}`, LUCY,
      "node", "/tmp/uat-aec-a1-inserter.js").toString();
    console.log(out.trim());
  }

  const after = readCounts();
  const status = after.accessLog >= FLOOR_ACCESS ? "OK" : "SCALE_FLOOR_GAP";
  const report = printReport(after, DRY_RUN ? "DRY_RUN" : status);

  if (!DRY_RUN && !report.floorsMet) {
    if (before.accessLog < FLOOR_ACCESS && !ENSURE_SCALE) {
      console.warn("[seed-aec-a1] 提示：先 `npm run uat:scale-baseline:ensure` 或加 --ensure-scale");
    }
    process.exit(1);
  }
  process.exit(0);
}

main();
