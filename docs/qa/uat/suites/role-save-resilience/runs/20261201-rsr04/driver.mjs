// RSR-04 驱动（候选栈）— KTX 真故障与有限恢复。
// 阶段：baseline → fault(SIGKILL ktx) → observe(recovery) → verify(3 连贯金样) → sustained(反复击杀超预算) → release/verify。
// 用法：node runs/20261201-rsr04/driver.mjs <outDir>
import { mkdirSync, readFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const WEB = process.env.RSR_WEB ?? "http://127.0.0.1:55396";
const MCP = process.env.RSR_MCP ?? "http://127.0.0.1:58005/mcp";
const SECRET_DIR = process.env.RSR_SECRET_DIR ?? "/private/tmp/lucy-rsr-private";
const CONTAINER = process.env.RSR_CONTAINER ?? "lucy-rsr-uat-lucy-1";
const outDir = process.argv[2] ?? path.join("docs/qa/uat/suites/role-save-resilience/runs/20261201-rsr04");
mkdirSync(outDir, { recursive: true });
const log = (o) => { appendFileSync(path.join(outDir, "observations.jsonl"), JSON.stringify({ at: new Date().toISOString(), t: Date.now() - T0, ...o }) + "\n"); console.log(JSON.stringify(o).slice(0, 400)); };
const T0 = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const tokens = JSON.parse(readFileSync(path.join(SECRET_DIR, "rsr-tokens.json"), "utf8"));
const tok = tokens["rsr_unaffected.main"];
let sid = null;
async function mcpQuery(timeoutMs = 20000) {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${tok}` };
  if (sid) headers["mcp-session-id"] = sid;
  const started = Date.now();
  try {
    const res = await fetch(MCP, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: `q${Date.now()}`, method: "tools/call", params: { name: "lucy_query", arguments: { connectionId: "uat_t3m_scale", measures: ["rsr_allowed.golden_total"], dimensions: [{ field: "rsr_allowed.tenant" }], limit: 5 } } }), signal: AbortSignal.timeout(timeoutMs) });
    sid = res.headers.get("mcp-session-id") ?? sid;
    const text = await res.text();
    return { status: res.status, ms: Date.now() - started, ok: res.status === 200 && !text.includes('"isError":true'), golden: text.includes("4213"), head: text.slice(0, 120) };
  } catch (e) {
    return { status: 0, ms: Date.now() - started, ok: false, err: String(e?.cause?.code ?? e).slice(0, 60) };
  }
}
async function mcpInit() {
  const res = await fetch(MCP, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${tok}` }, body: JSON.stringify({ jsonrpc: "2.0", id: "init", method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "rsr04", version: "0" } } }) });
  sid = res.headers.get("mcp-session-id");
  await fetch(MCP, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${tok}`, "mcp-session-id": sid }, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) }).catch(() => {});
}
// 容器内独立 KTX 探测（不经 Lucy 代理）
function ktxDirectProbe() {
  try {
    const out = execFileSync("docker", ["exec", CONTAINER, "node", "-e",
      `fetch('http://127.0.0.1:7878/mcp',{method:'POST',headers:{'content-type':'application/json','accept':'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'probe',version:'0'}}}),signal:AbortSignal.timeout(4000)}).then(r=>{console.log(r.status);process.exit(0)}).catch(e=>{console.log('ERR');process.exit(0)})`], { timeout: 15000, encoding: "utf8" });
    return out.trim();
  } catch { return "ERR"; }
}
function ktxPid() {
  try {
    const out = execFileSync("docker", ["exec", CONTAINER, "sh", "-c",
      `for p in /proc/[0-9]*; do cmd=$(tr "\\0" " " < $p/cmdline 2>/dev/null); case "$cmd" in *ktx\\ mcp*) echo "\${p##*/}"; break;; esac; done`], { timeout: 10000, encoding: "utf8" });
    return out.trim();
  } catch { return ""; }
}
function killKtx() {
  const pid = ktxPid();
  if (!pid) return false;
  try { execFileSync("docker", ["exec", CONTAINER, "sh", "-c", `kill -9 ${pid} 2>/dev/null; true`], { timeout: 10000 }); return true; } catch { return false; }
}
function selfHealEvents() {
  try {
    const out = execFileSync("docker", ["exec", CONTAINER, "sh", "-c",
      `wc -l /data/lucy/.ktx-ui/self-heal-events.jsonl 2>/dev/null; tail -2 /data/lucy/.ktx-ui/self-heal-events.jsonl 2>/dev/null`], { timeout: 10000, encoding: "utf8" });
    return out.trim().slice(0, 500);
  } catch (e) { return "read-err"; }
}

await mcpInit();
log({ phase: "baseline", query: await mcpQuery(), ktxPid: ktxPid() });

// 阶段 1：真故障
log({ phase: "fault-kill", killed: killKtx(), ktxDirectProbeAfter: ktxDirectProbe() });
const faultStart = Date.now();
let recovered = false;
let consecutive = 0;
for (let i = 0; i < 60; i++) {
  await sleep(3000);
  const q = await mcpQuery();
  const direct = ktxDirectProbe();
  const heal = selfHealEvents();
  log({ phase: "recover-watch", elapsed: Date.now() - faultStart, query: q, ktxDirect: direct, heal: heal.split("\n").pop()?.slice(0, 220) });
  if (q.ok && q.golden) { consecutive++; if (consecutive >= 3) { recovered = true; break; } } else consecutive = 0;
}
log({ phase: "recover-result", recovered, elapsed: recovered ? Date.now() - faultStart : null });

// 阶段 2：持续失败臂 — 反复击杀 90s（超过单次恢复预算量级）
if (recovered) {
  log({ phase: "sustained-kill-start" });
  const sustainedStart = Date.now();
  const killTimer = setInterval(() => { killKtx(); }, 2000);
  const samples = [];
  for (let i = 0; i < 30; i++) {
    await sleep(3000);
    const q = await mcpQuery(8000);
    const direct = ktxDirectProbe();
    samples.push({ at: Date.now() - sustainedStart, qStatus: q.status, ok: q.ok, direct, heal: selfHealEvents().split("\n")[0] });
    log({ phase: "sustained", elapsed: Date.now() - sustainedStart, query: q, ktxDirect: direct, healLine: selfHealEvents().split("\n")[0]?.slice(0, 200) });
  }
  clearInterval(killTimer);
  log({ phase: "sustained-end", samples: samples.length, failures: samples.filter((s) => !s.ok).length });
  // 释放故障
  log({ phase: "release" });
  let rc = 0;
  for (let i = 0; i < 40; i++) {
    await sleep(3000);
    const q = await mcpQuery();
    if (q.ok && q.golden) { rc++; if (rc >= 3) break; } else rc = 0;
    log({ phase: "release-watch", elapsed: Date.now() - sustainedStart, query: q, heal: selfHealEvents().split("\n").pop()?.slice(0, 200) });
  }
  log({ phase: "release-result", recovered: rc >= 3 });
}
console.log("DONE", outDir);
