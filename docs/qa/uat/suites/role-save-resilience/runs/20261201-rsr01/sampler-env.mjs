// RSR-01 自然臂采样器 — 与 scripts/uat/role-save-resilience-sampler.mjs 同构，
// 但 WEB/MCP/输出目录经环境变量/argv 参数化，用于事故栈（55406/58015）。
// 用法：node runs/20261201-rsr01/sampler-env.mjs <outDir> <durationSec>
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

const WEB = process.env.RSR_WEB ?? "http://127.0.0.1:55406";
const MCP = process.env.RSR_MCP ?? "http://127.0.0.1:58015/mcp";
const SECRET_DIR = process.env.RSR_SECRET_DIR ?? "/private/tmp/lucy-rsr-private";
const outDir = process.argv[2];
const durationSec = Number(process.argv[3] ?? 180);
mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, "sampler.jsonl");

const cred = JSON.parse(readFileSync(path.join(SECRET_DIR, "admin.json"), "utf8"));
const tokens = JSON.parse(readFileSync(path.join(SECRET_DIR, "rsr-tokens.json"), "utf8"));
const login = await fetch(`${WEB}/api/auth/login`, {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cred),
});
const cookie = (login.headers?.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");

async function timed(url, opts = {}) {
  const started = performance.now();
  let status = 0, ok = false, bodyHead = "";
  try {
    const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(8000) });
    ok = res.ok;
    bodyHead = (await res.text()).slice(0, 160);
    status = res.status;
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
console.log(JSON.stringify({ out, durationSec }));
