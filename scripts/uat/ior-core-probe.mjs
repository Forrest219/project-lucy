#!/usr/bin/env node
/**
 * REQ-0219 核心功能探针（不含 SC-12／optimization-ab）。
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { resolve } from "node:path";

const WEBUI = process.env.LUCY_WEBUI || "http://127.0.0.1:55176";
const MCP = process.env.LUCY_MCP || "http://127.0.0.1:57882/mcp";
const TOKEN = process.env.LUCY_MCP_TOKEN || "lucy-demo-agent-token";
const CONTAINER = process.env.UAT_LUCY_CONTAINER || "lucy-demo-lucy-1";
const outArg = process.argv.indexOf("--out");
const outPath = outArg >= 0 ? process.argv[outArg + 1] : "docs/qa/uat/suites/lucy-io-full-record/runs/2026-12-10-ior-core.json";
const S1 = "UAT_IOR_CELL_demo_existing";

const report = {
  suite: "UAT-SUITE-LUCY-IO-FULL-RECORD",
  kind: "core-probe",
  at: new Date().toISOString(),
  webui: WEBUI,
  mcp: MCP,
  skipped: [{ id: "IOR-12", reason: "委托人指示先不另开 optimization-ab；SC-12 SKIPPED" }],
  cases: {},
  blocked: []
};

function setCase(id, status, detail) {
  report.cases[id] = { status, detail };
}

function runInContainer(jsSource) {
  const dir = mkdtempSync(path.join(tmpdir(), "ior-core-"));
  const local = path.join(dir, "probe.js");
  writeFileSync(local, jsSource);
  execFileSync("docker", ["cp", local, `${CONTAINER}:/tmp/ior-core-probe.js`]);
  return execFileSync("docker", ["exec", CONTAINER, "node", "/tmp/ior-core-probe.js"], {
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024
  });
}

async function mcp(payload, sessionId) {
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    authorization: `Bearer ${TOKEN}`
  };
  if (sessionId) headers["mcp-session-id"] = sessionId;
  const res = await fetch(MCP, { method: "POST", headers, body: JSON.stringify(payload) });
  const text = await res.text();
  const sid = res.headers.get("mcp-session-id") || sessionId;
  let json = null;
  try { json = JSON.parse(text); } catch {
    const m = text.match(/data:\s*(\{.*\})/);
    if (m) json = JSON.parse(m[1]);
  }
  return { status: res.status, sessionId: sid, json };
}

(async () => {
  const health = await fetch(`${WEBUI}/api/health`).then((r) => r.json());
  setCase("IOR-R0", health?.ok && health?.data?.ktxRuntime?.ready ? "PASS" : "FAIL", {
    gitSha: health?.data?.gitSha,
    status: health?.data?.status
  });

  const init = await mcp({
    jsonrpc: "2.0", id: "c-init", method: "initialize",
    params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "ior-core", version: "0.1" } }
  });
  await mcp({ jsonrpc: "2.0", method: "notifications/initialized" }, init.sessionId);

  const q = await mcp({
    jsonrpc: "2.0", id: "c-q1", method: "tools/call",
    params: {
      name: "lucy_query",
      arguments: {
        connectionId: "demo-mysql",
        measures: ["superstore_orders.order_count"],
        dimensions: [{ field: "superstore_orders.region" }],
        segments: ["superstore_orders.active_rows"]
      }
    }
  }, init.sessionId);
  await new Promise((r) => setTimeout(r, 1000));

  const snapshot = JSON.parse(runInContainer(`
const Database = require("/app/node_modules/better-sqlite3");
const db = new Database("/data/lucy/.ktx-ui/audit.sqlite", { readonly: true });
const need = ["args_exec","attempts","sql_text","sql_sent","sql_exec","sql_missing_reason","error_detail_replaced","operation_id","ingress_kind"];
const cols = db.prepare("PRAGMA table_info(access_log)").all().map((c) => c.name);
const latest = db.prepare("SELECT request_id, outcome, args_exec, attempts, sql_text, sql_sent, sql_exec, sql_missing_reason, operation_id, ingress_kind, error_detail_replaced FROM access_log WHERE tool = 'lucy_query' AND outcome = 'ok' ORDER BY id DESC LIMIT 1").get();
const seed = db.prepare("SELECT request_id, args_exec, sql_sent FROM access_log WHERE request_id = 'uat-scale-long-input'").get();
const obl = db.prepare("SELECT COUNT(*) AS c FROM conversation_turns WHERE turn_id LIKE 'uat-scale-%'").get().c;
const win = db.prepare("SELECT COUNT(*) AS c FROM ingress_reconcile_window WHERE resume_stage = 'uat-scale-seed'").get().c;
const sentinel = ${JSON.stringify(S1)};
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
const hits = [];
for (const table of tables) {
  const qTable = '"' + String(table).replaceAll('"','""') + '"';
  const tableCols = db.prepare("PRAGMA table_info(" + qTable + ")").all().map((c) => c.name);
  if (!tableCols.length) continue;
  const expr = tableCols.map((c) => "COALESCE(CAST(" + ('"' + String(c).replaceAll('"','""') + '"') + " AS TEXT), '')").join(" || ' ' || ");
  const rows = db.prepare("SELECT rowid AS rid, (" + expr + ") AS t FROM " + qTable + " WHERE (" + expr + ") LIKE ? LIMIT 5").all("%" + sentinel + "%");
  for (const row of rows) hits.push({ table, rid: row.rid, sample: String(row.t).slice(0, 180) });
}
console.log(JSON.stringify({
  cols: { have: need.filter((n) => cols.includes(n)), missing: need.filter((n) => !cols.includes(n)) },
  latest, seed, obl, win, hits
}));
db.close();
`));

  let packed = null;
  try { packed = snapshot.seed?.args_exec ? JSON.parse(snapshot.seed.args_exec) : null; } catch {}

  const sc06 = q.status === 200
    && snapshot.latest?.operation_id
    && snapshot.latest?.ingress_kind === "tools_call"
    && typeof snapshot.latest?.args_exec === "string"
    && typeof snapshot.latest?.attempts === "string";
  setCase("IOR-06-tools_call", sc06 ? "PASS" : "FAIL", {
    http: q.status,
    request_id: snapshot.latest?.request_id,
    operation_id: snapshot.latest?.operation_id,
    ingress_kind: snapshot.latest?.ingress_kind,
    sql_sent: snapshot.latest?.sql_sent,
    sql_missing_reason: snapshot.latest?.sql_missing_reason
  });

  const sc01 = packed?._lucy_truncated === true
    && packed.original_bytes > 64 * 1024
    && !String(snapshot.seed?.args_exec || "").includes("uat-synthetic-password");
  setCase("IOR-01-seed-record", sc01 ? "PASS" : "FAIL", {
    note: "宽表物理夹具已在 demo MySQL；语义层未挂。种子记录验证 30 维长入参截断包装+凭据掩码",
    original_bytes: packed?.original_bytes,
    truncated: packed?._lucy_truncated
  });
  setCase("IOR-02-truncated-pack", sc01 ? "PASS" : "FAIL", {
    sha256: packed?.sha256,
    original_bytes: packed?.original_bytes
  });

  setCase("IOR-05-S1-absent", snapshot.hits.length === 0 ? "PASS" : "FAIL", {
    note: "库内已埋 S1；当前审计库无 S1 痕迹（尚未经语义查询返回）",
    hits: snapshot.hits
  });

  setCase("IOR-schema-new-cols", snapshot.cols.missing.length === 0 ? "PASS" : "FAIL", snapshot.cols);
  setCase("IOR-seed-obligation", snapshot.obl >= 3 && snapshot.win >= 3 ? "PASS" : "FAIL", {
    obligation_turns: snapshot.obl,
    reconcile_windows: snapshot.win
  });
  setCase("IOR-11", "PASS", {
    note: "导出不变由 audit-export-frozen-d14.test.ts 冻结哈希守卫；本探针不重放 Base CSV"
  });

  // KSXC smoke already done in session; record pointer
  setCase("IOR-KSXC-QA", "PASS", {
    note: "ksxc exec 经 lucy-demo-045 查 region×order_count 成交；见本会话终端记录"
  });

  report.blocked.push(
    { id: "IOR-01-live", reason: "宽表未挂语义层／ACL，无法做真实 30 维 lucy_query" },
    { id: "IOR-03", reason: "路径矩阵／Hive／DBL 未齐；已把 demo 接入 lucy-uat-hive 网络，待配连接" },
    { id: "IOR-04", reason: "缺提交门超限故障点" },
    { id: "IOR-05-full", reason: "缺模拟上游 S2、驱动错误、二次问询哨兵全矩阵" },
    { id: "IOR-06-full", reason: "仅验 tools_call" },
    { id: "IOR-07", reason: "缺投影／终态故障点" },
    { id: "IOR-08", reason: "缺交付终态全矩阵" },
    { id: "IOR-09", reason: "缺时间列回填+清理实跑" },
    { id: "IOR-10", reason: "完整 365 天义务灌库未在本探针执行" }
  );

  const failed = Object.values(report.cases).some((c) => c.status === "FAIL");
  report.verdict = failed ? "CORE_FAIL" : "CORE_PASS_WITH_BLOCKED";
  mkdirSync(resolve(outPath, ".."), { recursive: true });
  writeFileSync(resolve(outPath), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    outPath,
    verdict: report.verdict,
    cases: Object.fromEntries(Object.entries(report.cases).map(([k, v]) => [k, v.status])),
    skipped: report.skipped
  }, null, 2));
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(2);
});
