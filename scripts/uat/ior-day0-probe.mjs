#!/usr/bin/env node
/**
 * REQ-0219 UAT Day-0 探针（IOR-R0 + 主路径成交 + 审计新列存在性）。
 * 不替代完整 UAT-SUITE-LUCY-IO-FULL-RECORD；缺基建夹具的用例记 BLOCKED。
 *
 * 用法：
 *   LUCY_ADMIN_ID=.. LUCY_ADMIN_PASSWORD=.. \
 *   LUCY_WEBUI=http://127.0.0.1:55176 LUCY_MCP=http://127.0.0.1:57882/mcp \
 *   node scripts/uat/ior-day0-probe.mjs --out docs/qa/uat/suites/lucy-io-full-record/runs/...
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const WEBUI = process.env.LUCY_WEBUI || "http://127.0.0.1:55176";
const MCP = process.env.LUCY_MCP || "http://127.0.0.1:57882/mcp";
const CONTAINER = process.env.UAT_LUCY_CONTAINER || "lucy-demo-lucy-1";
const outArg = process.argv.indexOf("--out");
const outPath = outArg >= 0 ? process.argv[outArg + 1] : `inbox/uat-ior-day0/day0-${Date.now()}.json`;

const report = {
  suite: "UAT-SUITE-LUCY-IO-FULL-RECORD",
  kind: "day0-probe",
  at: new Date().toISOString(),
  webui: WEBUI,
  mcp: MCP,
  container: CONTAINER,
  cases: {},
  blocked: [],
  notes: []
};

function setCase(id, status, detail) {
  report.cases[id] = { status, detail };
}

async function login() {
  const res = await fetch(`${WEBUI}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      adminId: process.env.LUCY_ADMIN_ID,
      password: process.env.LUCY_ADMIN_PASSWORD
    })
  });
  const cookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  if (!res.ok || !cookie) throw new Error(`login ${res.status}`);
  return cookie;
}

async function issueToken(cookie) {
  const res = await fetch(`${WEBUI}/api/admin/agents/demo_agent/tokens`, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ label: `ior-day0-${Date.now()}`, expires_in: "1d", device_name: "ior-day0" })
  });
  const body = await res.json().catch(() => ({}));
  const token = body?.data?.token || body?.token || body?.data?.plainToken;
  if (!res.ok || !token) throw new Error(`token ${res.status} ${JSON.stringify(body).slice(0, 200)}`);
  return token;
}

async function mcp(token, payload, sessionId) {
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    authorization: `Bearer ${token}`
  };
  if (sessionId) headers["mcp-session-id"] = sessionId;
  const res = await fetch(MCP, { method: "POST", headers, body: JSON.stringify(payload) });
  const text = await res.text();
  const sid = res.headers.get("mcp-session-id") || sessionId;
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    const match = text.match(/data:\s*(\{.*\})/);
    if (match) json = JSON.parse(match[1]);
  }
  return { status: res.status, sessionId: sid, json, text: text.slice(0, 500) };
}

function readAudit(requestId) {
  const js = `
const D=require("better-sqlite3");
const db=new D("/data/lucy/.ktx-ui/audit.sqlite",{readonly:true});
const row=db.prepare("SELECT request_id,tool,outcome,args_exec,attempts,sql_text,sql_missing_reason,sql_sent,sql_exec,error_detail,error_detail_replaced,operation_id,ingress_kind FROM access_log WHERE request_id=?").get(${JSON.stringify(requestId)});
const cols=db.prepare("PRAGMA table_info(access_log)").all().map(c=>c.name).filter(n=>/args_exec|sql_|attempts|error_detail_replaced|operation_id|ingress_kind/.test(n));
console.log(JSON.stringify({row,cols}));
db.close();
`;
  return JSON.parse(execFileSync("docker", ["exec", CONTAINER, "node", "-e", js], { encoding: "utf8" }));
}

(async () => {
  // IOR-R0
  const health = await fetch(`${WEBUI}/api/health`).then((r) => r.json());
  const inspect = execFileSync("docker", ["inspect", CONTAINER, "--format",
    "{{.Image}} {{.State.Health.Status}} {{range .Mounts}}{{if eq .Destination \"/data/lucy\"}}{{.Name}}{{end}}{{end}}"
  ], { encoding: "utf8" }).trim();
  const [imageId, healthStatus, volume] = inspect.split(/\s+/);
  const r0ok = health?.ok === true
    && health?.data?.status === "ok"
    && health?.data?.ktxRuntime?.ready === true
    && healthStatus === "healthy"
    && volume === "lucy-demo_lucy-demo-data";
  setCase("IOR-R0", r0ok ? "PASS" : "FAIL", {
    gitSha: health?.data?.gitSha,
    lucyVersion: health?.data?.lucyVersion,
    imageId,
    healthStatus,
    volume,
    mcp: MCP,
    webui: WEBUI
  });

  let token = process.env.LUCY_MCP_TOKEN || "";
  if (!token) {
    const cookie = await login();
    token = await issueToken(cookie);
  } else {
    report.notes.push("使用 LUCY_MCP_TOKEN，跳过管理员登录签发");
  }

  const init = await mcp(token, {
    jsonrpc: "2.0", id: "ior-init", method: "initialize",
    params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "ior-day0", version: "0.1" } }
  });
  if (init.status !== 200 || !init.sessionId) throw new Error(`initialize failed ${init.status}`);
  await mcp(token, { jsonrpc: "2.0", method: "notifications/initialized" }, init.sessionId);

  const reqId = `ior-day0-query-${Date.now()}`;
  const query = await mcp(token, {
    jsonrpc: "2.0", id: reqId, method: "tools/call",
    params: {
      name: "lucy_query",
      arguments: {
        connectionId: "demo-mysql",
        measures: ["superstore_orders.order_count"],
        dimensions: [{ field: "superstore_orders.region" }]
      }
    }
  }, init.sessionId);

  let audit = null;
  for (let i = 0; i < 40; i += 1) {
    await new Promise((r) => setTimeout(r, 250));
    const js = `
const D=require("better-sqlite3");
const db=new D("/data/lucy/.ktx-ui/audit.sqlite",{readonly:true});
const row=db.prepare("SELECT request_id,tool,outcome,args_exec,attempts,sql_text,sql_missing_reason,sql_sent,sql_exec,error_detail,error_detail_replaced,operation_id,ingress_kind FROM access_log WHERE tool='lucy_query' AND args_exec LIKE '%superstore_orders.order_count%' ORDER BY id DESC LIMIT 1").get()
  || db.prepare("SELECT request_id,tool,outcome,args_exec,attempts,sql_text,sql_missing_reason,sql_sent,sql_exec,error_detail,error_detail_replaced,operation_id,ingress_kind FROM access_log WHERE tool='lucy_query' ORDER BY id DESC LIMIT 1").get();
console.log(JSON.stringify(row));
db.close();
`;
    audit = JSON.parse(execFileSync("docker", ["exec", CONTAINER, "node", "-e", js], { encoding: "utf8" }));
    if (audit && audit.request_id && audit.outcome === "ok") break;
    if (audit && audit.request_id && i > 8) break;
  }

  const mainOk = query.status === 200
    && audit
    && audit.outcome === "ok"
    && typeof audit.args_exec === "string"
    && audit.args_exec.length > 0
    && typeof audit.attempts === "string"
    && audit.attempts.includes("result")
    && audit.operation_id
    && (audit.sql_sent == null || audit.sql_sent === "unknown" || audit.sql_sent === "yes" || audit.sql_sent === "no");
  setCase("IOR-DAY0-MAINPATH", mainOk ? "PASS" : "FAIL", {
    httpStatus: query.status,
    hasResult: Boolean(query.json?.result || query.text.includes("result")),
    audit: {
      request_id: audit?.request_id,
      outcome: audit?.outcome,
      has_args_exec: Boolean(audit?.args_exec),
      has_attempts: Boolean(audit?.attempts),
      sql_sent: audit?.sql_sent,
      sql_exec: audit?.sql_exec,
      sql_missing_reason: audit?.sql_missing_reason,
      operation_id: audit?.operation_id,
      ingress_kind: audit?.ingress_kind,
      error_detail_replaced: audit?.error_detail_replaced
    }
  });

  // Seed smoke with tiny counts (idempotent)
  try {
    execFileSync("node", ["scripts/uat/seed-scale-audit-rows.mjs", "--container", CONTAINER, "--i-know-this-writes-container"], {
      env: {
        ...process.env,
        UAT_WINDOW_ROWS: "20",
        UAT_HISTORY_ROWS: "20",
        UAT_WINDOW_HEADROOM: "0",
        UAT_OBLIGATION_DAYS: "3",
        LUCY_DEMO_WEBUI_HOST_PORT: new URL(WEBUI).port || "55176"
      },
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 120_000
    });
    const seedJs = `
const D=require("better-sqlite3");
const db=new D("/data/lucy/.ktx-ui/audit.sqlite",{readonly:true});
const long=db.prepare("SELECT args_exec,sql_sent FROM access_log WHERE request_id='uat-scale-long-input'").get();
const obl=db.prepare("SELECT COUNT(*) c FROM conversation_turns WHERE turn_id LIKE 'uat-scale-%'").get().c;
const win=db.prepare("SELECT COUNT(*) c FROM ingress_reconcile_window WHERE resume_stage='uat-scale-seed'").get().c;
console.log(JSON.stringify({long,obl,win}));
db.close();
`;
    const seed = JSON.parse(execFileSync("docker", ["exec", CONTAINER, "node", "-e", seedJs], { encoding: "utf8" }));
    const packed = seed.long?.args_exec ? JSON.parse(seed.long.args_exec) : null;
    const seedOk = packed?._lucy_truncated === true && packed.original_bytes > 64 * 1024 && seed.obl >= 3 && seed.win >= 3;
    setCase("IOR-DAY0-SEED", seedOk ? "PASS" : "FAIL", seed);
  } catch (err) {
    const detail = {
      message: String(err?.message || err).slice(0, 300),
      stderr: Buffer.isBuffer(err?.stderr) ? err.stderr.toString("utf8").slice(0, 800) : String(err?.stderr || "").slice(0, 800),
      stdout: Buffer.isBuffer(err?.stdout) ? err.stdout.toString("utf8").slice(0, 400) : String(err?.stdout || "").slice(0, 400)
    };
    setCase("IOR-DAY0-SEED", "FAIL", detail);
  }

  report.blocked = [
    { id: "IOR-01", reason: "缺宽表来源夹具 W（superstore_wide_30d 未进 demo MySQL）与完整期望记录脚本" },
    { id: "IOR-02", reason: "缺超大入参实时调用夹具 L／DBL oracle" },
    { id: "IOR-03", reason: "缺路径矩阵 F／Hive／DBL；步骤 0 隔离实测此前 SKIPPED" },
    { id: "IOR-04", reason: "缺提交门超限故障点 Wf" },
    { id: "IOR-05", reason: "缺哨兵库单元格 S1／模拟上游 S2／驱动错误 DE／出口清单 EP" },
    { id: "IOR-06", reason: "缺入口类别全矩阵 X／ledger.admit 故障点" },
    { id: "IOR-07", reason: "缺投影写入／终态故障点与调度暂停开关（基建）" },
    { id: "IOR-08", reason: "缺交付终态矩阵夹具与进程停点" },
    { id: "IOR-09", reason: "缺时间列回填手动清理触发与 30 天迁移计时副本" },
    { id: "IOR-10", reason: "缺 Cap 上限夹具；完整 365 天义务造数未在本 Day-0 灌满" },
    { id: "IOR-11", reason: "导出冻结守卫已在单测覆盖；本 Docker 跑次未重放 Base 导出哈希" },
    { id: "IOR-12", reason: "缺改前 MIP optimization-ab 基线与产品专项工具测程 runner" }
  ];

  const failed = Object.values(report.cases).some((c) => c.status === "FAIL");
  report.verdict = failed ? "DAY0_FAIL" : "DAY0_PASS_WITH_BLOCKED_SUITE";
  report.notes.push("完整套件不得因 Day-0 记 PASS；必做用例缺基建一律 BLOCKED。");

  mkdirSync(resolve(outPath, ".."), { recursive: true });
  writeFileSync(resolve(outPath), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ outPath, verdict: report.verdict, cases: report.cases }, null, 2));
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error(String(err?.stack || err));
  process.exit(2);
});
