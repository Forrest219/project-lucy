#!/usr/bin/env node
// RWD-13 Docker arm (cases.md RWD-13 step 2). Usage:
//   node rwd13-arm.mjs <bearer-token-file> <label>
// Env: UAT_LUCY_CONTAINER, LUCY_DEMO_PROXY_HOST_PORT, DOCKER_CONTEXT.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const [tokenFile, label = "run"] = process.argv.slice(2);
const token = readFileSync(tokenFile, "utf8").trim();
const C = process.env.UAT_LUCY_CONTAINER;
const MCP = `http://127.0.0.1:${process.env.LUCY_DEMO_PROXY_HOST_PORT}/mcp`;
const outDir = process.env.OUT_DIR || path.dirname(new URL(import.meta.url).pathname);
const STATE = "/data/lucy/.ktx-ui/supervisor/lucy-mcp-proxy.state.json";
const sh = (args) => execFileSync("docker", args, { encoding: "utf8", timeout: 60_000 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = [];
const note = (m) => { const l = `${new Date().toISOString()} ${m}`; log.push(l); console.log(l); };

const proxyState = () => { try { const s = JSON.parse(sh(["exec", C, "cat", STATE])); return { pid: s.pid, generation: s.generation, phase: s.phase }; } catch { return null; } };

async function rpc(method, params, id, signal) {
  const res = await fetch(MCP, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    signal
  });
  const text = await res.text();
  return { status: res.status, text };
}
function payloadOf(text) {
  const body = JSON.parse(text.startsWith("event:") || text.startsWith("data:") ? text.split("\n").find((l) => l.startsWith("data:")).slice(5) : text);
  delete body.id;
  return { isError: Boolean(body.result?.isError), payload: JSON.stringify(body.result ?? body.error) };
}

async function restartProxy(tag) {
  const before = proxyState();
  sh(["exec", C, "sh", "-c", `kill -TERM ${Number(before.pid)}`]);
  const t = Date.now();
  for (;;) {
    await sleep(500);
    const s = proxyState();
    if (s && s.generation !== before.generation && s.phase === "ready") {
      try { const r = await rpc("tools/list", {}, `${label}-${tag}-probe`); if (r.status === 200) { note(`${tag}: proxy restarted pid ${before.pid}->${s.pid} gen ${before.generation}->${s.generation} in ${Date.now() - t} ms`); return { before, after: s, restartedAt: new Date(t).toISOString() }; } } catch {}
    }
    if (Date.now() - t > 120_000) throw new Error(`${tag}: proxy did not come back in 120 s`);
  }
}
const call = (id, signal) => rpc("tools/call", { name: "lucy_catalog", arguments: {} }, id, signal);

const env = sh(["exec", C, "env"]);
const cacheDisabled = /^LUCY_CATALOG_CACHE_DISABLED=/m.test(env);
note(`LUCY_CATALOG_CACHE_DISABLED set: ${cacheDisabled}`);

// Success group: cold, 10 concurrent.
const r1 = await restartProxy("success");
const okIds = Array.from({ length: 10 }, (_, i) => `${label}-ok-${i}`);
const okRes = await Promise.all(okIds.map(async (id) => { const t = Date.now(); const r = await call(id); return { id, ms: Date.now() - t, status: r.status, ...payloadOf(r.text) }; }));
const ref = okRes[0].payload;
const okSummary = okRes.map(({ id, ms, status, isError, payload }) => ({ id, ms, status, isError, bytes: payload.length, sameAsFirst: payload === ref }));
note(`success: ${okSummary.filter((r) => r.status === 200 && !r.isError).length}/10 ok, byte-equal ${okSummary.filter((r) => r.sameAsFirst).length}/10, ms ${okSummary.map((r) => r.ms).join(",")}`);

// Serial cold single for comparison.
const r2 = await restartProxy("serial");
const ts = Date.now();
const single = await call(`${label}-serial-0`);
const singleMs = Date.now() - ts;
const singlePayload = payloadOf(single.text);
note(`serial cold single: ${singleMs} ms, byte-equal to success group ${singlePayload.payload === ref}`);

// Cancel group: cold, 10 concurrent, abort one at a fixed delay.
const attempts = [];
let delay = Math.max(20, Math.floor(singleMs / 2));
for (let attempt = 1; attempt <= 3; attempt++) {
  const rc = await restartProxy(`cancel-${attempt}`);
  const ids = Array.from({ length: 10 }, (_, i) => `${label}-cancel${attempt}-${i}`);
  const ctl = new AbortController();
  const victim = ids[3];
  const started = Date.now();
  const timer = setTimeout(() => ctl.abort(), delay);
  const results = await Promise.all(ids.map(async (id) => {
    const t = Date.now();
    try { const r = await call(id, id === victim ? ctl.signal : undefined); return { id, ms: Date.now() - t, status: r.status, ...payloadOf(r.text) }; }
    catch (e) { return { id, ms: Date.now() - t, aborted: e.name === "AbortError", error: e.name }; }
  }));
  clearTimeout(timer);
  await sleep(3000);
  const auditRow = sh(["exec", C, "node", "-e", `
    const D=require("/app/webui/node_modules/better-sqlite3");const db=new D("/data/lucy/.ktx-ui/audit.sqlite",{readonly:true});
    console.log(JSON.stringify(db.prepare("SELECT request_id, outcome, error_detail, ts FROM access_log WHERE request_id IN (${ids.map(() => "?").join(",")}) ORDER BY id").all(...${JSON.stringify(ids)})));`]);
  const audit = JSON.parse(auditRow);
  const victimAudit = audit.find((a) => a.request_id === victim) ?? null;
  const others = results.filter((r) => r.id !== victim);
  const othersOk = others.every((r) => r.status === 200 && !r.isError);
  const othersEqual = others.every((r) => r.payload === ref);
  const valid = victimAudit?.error_detail === "client_disconnected";
  const otherError = victimAudit && victimAudit.outcome !== "ok" && !valid;
  attempts.push({ attempt, delayMs: delay, restart: rc, victim, victimResult: results.find((r) => r.id === victim), victimAudit, othersOk, othersByteEqual: othersEqual,
    others: others.map(({ id, ms, status, isError }) => ({ id, ms, status, isError })), auditRows: audit.length, verdict: valid ? (othersOk && othersEqual ? "PASS" : "FAIL") : otherError ? "FAIL" : "invalid_sample" });
  note(`cancel attempt ${attempt}: delay ${delay} ms, victim audit ${JSON.stringify(victimAudit)}, others ok ${othersOk}, byte-equal ${othersEqual} → ${attempts.at(-1).verdict}`);
  if (attempts.at(-1).verdict !== "invalid_sample") break;
  delay = Math.max(10, Math.floor(delay / 2));
}
const final = attempts.at(-1);
const summary = {
  label, cacheDisabled,
  success: { restart: r1, results: okSummary, allOk: okSummary.every((r) => r.status === 200 && !r.isError), allByteEqual: okSummary.every((r) => r.sameAsFirst) },
  serial: { restart: r2, ms: singleMs, byteEqual: singlePayload.payload === ref },
  cancel: { attempts, verdict: final.verdict === "invalid_sample" ? "BLOCKED" : final.verdict }
};
writeFileSync(path.join(outDir, `rwd13-${label}-summary.json`), JSON.stringify(summary, null, 2));
writeFileSync(path.join(outDir, `rwd13-${label}.log`), log.join("\n") + "\n");
console.log(JSON.stringify({ success: { allOk: summary.success.allOk, allByteEqual: summary.success.allByteEqual }, serialMs: singleMs, cancel: summary.cancel.verdict }, null, 2));
