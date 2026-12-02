/**
 * role-save-resilience-sampler.mjs — REQ-0141 RSR 采集器（RSR-R0 §3 口径）。
 *
 * 每 1s 采 livez/readyz/health（单请求独立截止，一路失败不跳过其他路）；
 * 每 3s 各发一条管理员展示读（角色列表 / Agent 名册 / 来源列表）；
 * 每 5s 由独立合法 Token（rsr_unaffected）发一次真实 MCP 查询，记录 HTTP/RPC 与事实行。
 * 输出 JSONL 到 runs 目录，供各臂对照空闲/压力窗。
 *
 * 用法：node scripts/uat/role-save-resilience-sampler.mjs <runId> <durationSec>
 */
import { mkdirSync, appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WEB, MCP, SECRET_DIR } from "./role-save-resilience-stack.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const runId = process.argv[2] ?? new Date().toISOString().replace(/[-:T.]/g, "").slice(0, 14);
const durationSec = Number(process.argv[3] ?? 60);
const arm = process.argv[4] ?? "r0";
const runDir = path.join(ROOT, `docs/qa/uat/suites/role-save-resilience/runs/${runId}-${arm}`);
mkdirSync(runDir, { recursive: true });
const out = path.join(runDir, "sampler.jsonl");

const cred = JSON.parse(readFileSync(path.join(SECRET_DIR, "admin.json"), "utf8"));
const tokens = JSON.parse(readFileSync(path.join(SECRET_DIR, "rsr-tokens.json"), "utf8"));

const login = await fetch(`${WEB}/api/auth/login`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ adminId: cred.adminId, password: cred.password }),
});
const cookie = (login.headers?.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
if (!cookie) { console.error("管理员登录失败"); process.exit(2); }

async function timed(url, opts = {}) {
  const started = performance.now();
  let status = 0, ok = false, bodyHead = "";
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000), ...opts });
    status = res.status;
    ok = res.ok;
    bodyHead = (await res.text()).slice(0, 160);
  } catch (error) {
    bodyHead = `ERR:${String(error?.cause?.code ?? error).slice(0, 60)}`;
  }
  return { ms: Math.round(performance.now() - started), status, ok, bodyHead };
}

const mcpToken = tokens["rsr_unaffected.main"];
let mcpSession = null;
async function mcpProbe() {
  const rpc = async (body) => {
    const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${mcpToken}` };
    if (mcpSession) headers["mcp-session-id"] = mcpSession;
    const started = performance.now();
    try {
      const res = await fetch(MCP, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
      mcpSession = res.headers.get("mcp-session-id") ?? mcpSession;
      const json = await res.text().then((t) => { try { return JSON.parse(t); } catch { return undefined; } });
      return { ms: Math.round(performance.now() - started), status: res.status, json };
    } catch (error) {
      return { ms: Math.round(performance.now() - started), status: 0, json: undefined, err: String(error?.cause?.code ?? error).slice(0, 60) };
    }
  };
  if (!mcpSession) {
    const init = await rpc({ jsonrpc: "2.0", id: "init", method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "rsr-sampler", version: "0" } } });
    if (init.json?.result) await rpc({ jsonrpc: "2.0", method: "notifications/initialized" });
  }
  const call = await rpc({ jsonrpc: "2.0", id: `q${Date.now()}`, method: "tools/call", params: { name: "lucy_query", arguments: { connectionId: "uat_t3m_scale", measures: ["rsr_allowed.golden_total"], dimensions: [{ field: "rsr_allowed.tenant" }], limit: 5 } } });
  const text = call.json?.result?.content?.[0]?.text ?? "";
  return { ms: call.ms, status: call.status, ok: !call.json?.result?.isError && call.status === 200, hasGolden: text.includes("4213") };
}

const started = Date.now();
let n = 0;
const timers = [];
const every = (ms, fn) => {
  const t = setInterval(async () => {
    const at = Date.now() - started;
    const rec = { at, ...(await fn()) };
    appendFileSync(out, JSON.stringify(rec) + "\n");
  }, ms);
  timers.push(t);
};

every(1000, async () => ({
  kind: "probes",
  livez: await timed(`${WEB}/api/livez`),
  readyz: await timed(`${WEB}/api/readyz`),
  health: await timed(`${WEB}/api/health`),
}));
every(3000, async () => ({
  kind: "display",
  roles: await timed(`${WEB}/api/admin/roles`, { headers: { cookie } }),
  agents: await timed(`${WEB}/api/admin/agents`, { headers: { cookie } }),
  sources: await timed(`${WEB}/api/sources`, { headers: { cookie } }),
}));
every(5000, async () => ({ kind: "mcp", ...(await mcpProbe()) }));

await new Promise((r) => setTimeout(r, durationSec * 1000));
for (const t of timers) clearInterval(t);
console.log(JSON.stringify({ out, durationSec, samples: n }));
