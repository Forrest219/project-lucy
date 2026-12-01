// RSR-05 驱动（候选栈）— 约束与合法路径同窗验证。
// Phase1 授权基线（授权查金样/未授权拒/工具级拒绝）→ Phase2 授予 lucy_freshness 同窗断言
// → Phase3 撤权提交＋连续查询跨越策略切换（撤权不泄漏、仍允许对象正向对照、哨兵不泄漏）
// → Phase4 目录代次推进（overlay 变更触发重核验）后再授权一遍验证映射复用。
// 用法：node runs/20261201-rsr05/driver.mjs <outDir>
import { mkdirSync, readFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";

const WEB = process.env.RSR_WEB ?? "http://127.0.0.1:55396";
const MCP = process.env.RSR_MCP ?? "http://127.0.0.1:58005/mcp";
const SECRET_DIR = process.env.RSR_SECRET_DIR ?? "/private/tmp/lucy-rsr-private";
const CONTAINER = process.env.RSR_CONTAINER ?? "lucy-rsr-uat-lucy-1";
const outDir = process.argv[2] ?? path.join("docs/qa/uat/suites/role-save-resilience/runs/20261201-rsr05");
mkdirSync(outDir, { recursive: true });
const log = (o) => { appendFileSync(path.join(outDir, "observations.jsonl"), JSON.stringify({ at: new Date().toISOString(), t: Date.now() - T0, ...o }) + "\n"); console.log(JSON.stringify(o).slice(0, 380)); };
const T0 = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SENTINEL = "RSR_SENTINEL_DO_NOT_LEAK_20261130";

const tokens = JSON.parse(readFileSync(path.join(SECRET_DIR, "rsr-tokens.json"), "utf8"));
const sessions = new Map();
async function mcp(token, name, args) {
  let s = sessions.get(token);
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` };
  if (s) headers["mcp-session-id"] = s;
  const started = Date.now();
  try {
    const res = await fetch(MCP, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: `c${Date.now()}`, method: "tools/call", params: { name, arguments: args } }), signal: AbortSignal.timeout(30000) });
    const newSid = res.headers.get("mcp-session-id");
    if (newSid && !s) {
      sessions.set(token, newSid);
      await fetch(MCP, { method: "POST", headers: { ...headers, "mcp-session-id": newSid }, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) }).catch(() => {});
      return mcp(token, name, args);
    }
    const text = await res.text();
    const denied = /tool_forbidden|Access denied|forbidden|denied/i.test(text);
    return { status: res.status, ms: Date.now() - started, ok: res.status === 200 && !text.includes('"isError":true') && !denied, denied, text: text.slice(0, 220) };
  } catch (e) { return { status: 0, ms: Date.now() - started, ok: false, err: String(e?.cause?.code ?? e).slice(0, 60) }; }
}
async function initAll() {
  for (const k of ["rsr_edited.main", "rsr_negative.main"]) {
    const tok = tokens[k];
    const res = await fetch(MCP, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${tok}` }, body: JSON.stringify({ jsonrpc: "2.0", id: "i", method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "rsr05", version: "0" } } }) });
    const sid = res.headers.get("mcp-session-id");
    sessions.set(tok, sid);
    await fetch(MCP, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${tok}`, "mcp-session-id": sid }, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) }).catch(() => {});
  }
}
const QUERY_ARGS = { connectionId: "uat_t3m_scale", measures: ["rsr_allowed.golden_total"], dimensions: [{ field: "rsr_allowed.tenant" }], limit: 5 };
const FRESH_ARGS = { connectionId: "uat_t3m_scale", sourceName: "rsr_allowed" };

// API 会话（写角色）
const cred = JSON.parse(readFileSync(path.join(SECRET_DIR, "admin.json"), "utf8"));
let cookie = "";
async function api(p, m = "GET", body) {
  const res = await fetch(`${WEB}${p}`, { method: m, headers: { cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(120_000) });
  if (res.status === 401) {
    const l = await fetch(`${WEB}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cred) });
    cookie = (l.headers?.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
    return api(p, m, body);
  }
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = undefined; }
  return { status: res.status, json, textHead: text.slice(0, 200) };
}
async function setTools(tools) {
  const g = await api(`/api/admin/roles/rsr_role_edited`);
  const allow = JSON.parse(JSON.stringify(g.json.data.role.allow)); allow.tools = tools;
  const d = await api(`/api/admin/roles/rsr_role_edited`, "PATCH", { patch: { allow }, dryRun: true, baseObjectVersion: g.json.data.baseObjectVersion });
  const r = await api(`/api/admin/roles/rsr_role_edited`, "PATCH", { patch: { allow }, dryRun: false, baseObjectVersion: g.json.data.baseObjectVersion, previewToken: d.json?.data?.previewToken, operationId: randomUUID() });
  return { status: r.status, head: r.textHead.slice(0, 120) };
}

await initAll();
const tE = tokens["rsr_edited.main"], tN = tokens["rsr_negative.main"];

// Phase 1 授权基线
log({ phase: "P1-baseline", editedAllowedQuery: await mcp(tE, "lucy_query", QUERY_ARGS), editedDeniedQuery: await mcp(tE, "lucy_query", { ...QUERY_ARGS, measures: ["rsr_denied.row_count"] }), editedFreshness: await mcp(tE, "lucy_freshness", FRESH_ARGS), negativeOk: await mcp(tN, "lucy_query", { ...QUERY_ARGS, measures: ["rsr_negative_ok.row_count"] }), negativeDenied: await mcp(tN, "lucy_query", { ...QUERY_ARGS, measures: ["rsr_denied.row_count"] }) });

// Phase 2 授予 lucy_freshness
log({ phase: "P2-grant-start", grant: await setTools(["lucy_catalog", "lucy_query", "lucy_read_source", "lucy_freshness"]) });
await sleep(2000);
log({ phase: "P2-grant-assert", freshnessNowAllowed: await mcp(tE, "lucy_freshness", FRESH_ARGS), deniedStillDenied: await mcp(tE, "lucy_query", { ...QUERY_ARGS, measures: ["rsr_denied.row_count"] }), goldenStillOk: await mcp(tE, "lucy_query", QUERY_ARGS) });

// Phase 3 撤权跨越策略切换：连续查询 lucy_freshness 的同时提交撤权
log({ phase: "P3-revoke-start" });
let stop = false;
const loopResults = [];
const looper = (async () => {
  while (!stop) {
    const r = await mcp(tE, "lucy_freshness", FRESH_ARGS);
    loopResults.push({ t: Date.now() - T0, ok: r.ok, denied: r.denied, status: r.status, text: r.text.slice(0, 90) });
    await sleep(200);
  }
})();
await sleep(1500);
const revoke = await setTools(["lucy_catalog", "lucy_query", "lucy_read_source"]);
log({ phase: "P3-revoke-commit", revoke });
await sleep(2500);
stop = true;
await looper;
const leak = loopResults.filter((r) => r.ok && r.t > (Date.now() - T0 - 10000));
log({ phase: "P3-revoke-result", totalSamples: loopResults.length, deniedCount: loopResults.filter((r) => r.denied).length, okCount: loopResults.filter((r) => r.ok).length, sentinelLeak: loopResults.some((r) => r.text.includes(SENTINEL)), postSwitchTail: loopResults.slice(-6) });
log({ phase: "P3-positive-control", goldenStillOk: await mcp(tE, "lucy_query", QUERY_ARGS), negativeSentinelCheck: await mcp(tN, "lucy_query", { ...QUERY_ARGS, measures: ["rsr_denied.row_count"] }) });

// Phase 4 目录代次推进：改 overlay（rsr_allowed 追加 measure）触发重核验，再走一遍授权链
log({ phase: "P4-catalog-bump-start" });
try {
  execFileSync("docker", ["exec", CONTAINER, "sh", "-c",
    `printf 'name: rsr_allowed\\n\\ngrain:\\n  - id\\n\\nmeasures:\\n  - name: golden_total\\n    expr: sum(metric_value)\\n    description: 金样合计（tenant_a 行 metric_value=4213）。\\n\\n  - name: row_count\\n    expr: count(*)\\n    description: 行数。\\n\\n  - name: row_count_r5\\n    expr: count(*)\\n    description: RSR-05 目录代次推进验证度量。\\n' > /data/lucy/runtime/semantic-layer/uat_t3m_scale/rsr_allowed.yaml; chown 10001:10001 /data/lucy/runtime/semantic-layer/uat_t3m_scale/rsr_allowed.yaml`], { timeout: 15000 });
  log({ phase: "P4-overlay-updated" });
} catch (e) { log({ phase: "P4-overlay-error", err: String(e).slice(0, 120) }); }
await sleep(15000); // 等事件驱动核验
log({ phase: "P4-after-bump", golden: await mcp(tE, "lucy_query", QUERY_ARGS), freshnessDenied: await mcp(tE, "lucy_freshness", FRESH_ARGS) });
const grant2 = await setTools(["lucy_catalog", "lucy_query", "lucy_read_source", "lucy_freshness"]);
await sleep(2000);
log({ phase: "P4-reg grant-after-catalog-bump", grant2, freshnessAllowed: await mcp(tE, "lucy_freshness", FRESH_ARGS) });
const rev2 = await setTools(["lucy_catalog", "lucy_query", "lucy_read_source"]);
log({ phase: "P4-cleanup-revoke", rev2, freshnessDeniedAgain: await mcp(tE, "lucy_freshness", FRESH_ARGS) });
console.log("DONE", outDir);
