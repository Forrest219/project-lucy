#!/usr/bin/env node
// RWD-10 step 5 (target-10k stack): compiled-entry tamper branch + subdirectory disable.
// Usage: node rwd10-tamper.mjs <bearer-token-file>
// Env: UAT_LUCY_CONTAINER, LUCY_DEMO_PROXY_HOST_PORT, LUCY_DEMO_WEBUI_HOST_PORT, DOCKER_CONTEXT.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const [tokenFile] = process.argv.slice(2);
const token = readFileSync(tokenFile, "utf8").trim();
const C = process.env.UAT_LUCY_CONTAINER;
const MCP = `http://127.0.0.1:${process.env.LUCY_DEMO_PROXY_HOST_PORT}/mcp`;
const READYZ = `http://127.0.0.1:${process.env.LUCY_DEMO_WEBUI_HOST_PORT}/api/readyz`;
const outDir = process.env.OUT_DIR || path.dirname(new URL(import.meta.url).pathname);
const YAML = "/data/lucy/semantic-layer/demo-mysql/_schema/dataforai.yaml";
const DIR = "/data/lucy/.lucy-access/compiled-manifests";
const HEALTHY = "/data/lucy/.uat-rwd10-healthy.plain.json";
const STATE = "/data/lucy/.ktx-ui/supervisor/lucy-control-plane.state.json";
const EVENTS = "/data/lucy/.ktx-ui/supervisor/events.ndjson";
const sh = (args, input) => execFileSync("docker", args, { encoding: "utf8", timeout: 120_000, input, maxBuffer: 64 << 20 });
const inC = (script) => sh(["exec", C, "sh", "-c", script]).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = [];
const note = (m) => { const l = `${new Date().toISOString()} ${m}`; log.push(l); console.log(l); };
const sha = (file) => inC(`sha256sum ${file} | cut -d' ' -f1`);
const cpState = () => { try { const s = JSON.parse(inC(`cat ${STATE}`)); return { pid: s.pid, generation: s.generation, phase: s.phase }; } catch { return null; } };
const readyz = async () => { try { return (await fetch(READYZ, { signal: AbortSignal.timeout(2000) })).status; } catch { return 0; } };

async function restartControlPlane(tag) {
  const offset = Number(inC(`stat -c %s ${EVENTS}`));
  const before = cpState();
  const t0 = Date.now();
  inC(`kill -TERM ${Number(before.pid)}`);
  let after;
  for (;;) {
    await sleep(1000);
    const s = cpState();
    if (s && s.generation !== before.generation && s.phase === "ready" && (await readyz()) === 200) { after = s; break; }
    if (Date.now() - t0 > 300_000) throw new Error(`${tag}: control plane not ready within 300 s`);
  }
  const readyMs = Date.now() - t0;
  await sleep(10_000);
  const events = inC(`tail -c +${offset + 1} ${EVENTS}`).split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } })
    .filter((e) => e.child === "lucy-control-plane" && e.type !== "memory_sample");
  const fresh = events.filter((e) => e.generation !== before.generation);
  const spawns = fresh.filter((e) => e.type === "child_spawn");
  const ready = fresh.filter((e) => e.type === "child_ready");
  const bad = fresh.filter((e) => ["child_exit", "child_replace", "budget_rss_replace", "child_restart"].includes(e.type) || JSON.stringify(e.detail ?? {}).includes("startup-timeout"));
  const end = cpState();
  const onceReady = spawns.length === 1 && ready.length === 1 && ready[0].generation === spawns[0].generation && bad.length === 0 && end.generation === after.generation;
  note(`${tag}: control plane ${before.pid}/gen${before.generation} -> ${after.pid}/gen${after.generation} ready in ${readyMs} ms; onceReady=${onceReady}`);
  return { tag, restartedAt: new Date(t0).toISOString(), readyMs, before, after, end, onceReady, events: events.map(({ ts, type, pid, generation, detail }) => ({ ts, type, pid, generation, detail })) };
}

async function mcp(tool, args, id) {
  const res = await fetch(MCP, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: tool, arguments: args } })
  });
  const text = await res.text();
  const body = JSON.parse(text.startsWith("event:") || text.startsWith("data:") ? text.split("\n").find((l) => l.startsWith("data:")).slice(5) : text);
  const content = body.result?.content?.[0]?.text ?? "";
  let parsed; try { parsed = JSON.parse(content); } catch { parsed = content; }
  return { http: res.status, isError: Boolean(body.result?.isError || body.error), result: parsed };
}
const Q = { connectionId: "demo-mysql", measures: ["superstore_orders.order_count"], dimensions: [{ field: "superstore_orders.region" }] };
const business = async (tag) => ({
  readSource: await mcp("lucy_read_source", { connectionId: "demo-mysql", sourceName: "superstore_orders" }, `rwd10-${tag}-read`),
  query: await mcp("lucy_query", Q, `rwd10-${tag}-query`)
});
function diffPaths(a, b, p = "$", out = []) {
  if (typeof a !== typeof b || Array.isArray(a) !== Array.isArray(b) || a === null || b === null || typeof a !== "object") {
    if (JSON.stringify(a) !== JSON.stringify(b)) out.push(p);
    return out;
  }
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diffPaths(a[k], b[k], `${p}.${k}`, out);
  return out;
}
const compare = (base, cur) => ({
  readSource: { ok: !cur.readSource.isError, diff: diffPaths(base.readSource.result, cur.readSource.result) },
  query: { ok: !cur.query.isError, diff: diffPaths(base.query.result, cur.query.result) }
});

const report = { yaml: YAML, steps: [] };
const yamlSha = sha(YAML);
const ENTRY = `${DIR}/${yamlSha}.plain.json`;
report.yamlSha = yamlSha;
report.entry = ENTRY;

report.clean = await restartControlPlane("clean");
report.entryExists = inC(`test -f ${ENTRY} && echo yes || echo no`) === "yes";
if (!report.entryExists) throw new Error(`entry ${ENTRY} missing after clean restart`);
const healthySha = sha(ENTRY);
report.healthy = { sha: healthySha, header: inC(`head -n 1 ${ENTRY}`), mode: inC(`stat -c %a ${ENTRY}`) };
inC(`cp -p ${ENTRY} ${HEALTHY}`);
const base = await business("healthy");
report.baseline = { readSource: { http: base.readSource.http, isError: base.readSource.isError }, query: { http: base.query.http, isError: base.query.isError } };
writeFileSync(path.join(outDir, "rwd10-tamper-baseline.json"), JSON.stringify(base, null, 2));
note(`healthy baseline: entry ${healthySha.slice(0, 12)} read_source isError=${base.readSource.isError} query isError=${base.query.isError}`);

const corruptions = {
  truncate: `node -e 'const fs=require("fs");const f=process.argv[1];const b=fs.readFileSync(f);const nl=b.indexOf(10);const cut=nl+1+Math.floor((b.length-nl-1)/2);fs.truncateSync(f,cut)' ${ENTRY}`,
  rewrite: `node -e 'const fs=require("fs");const f=process.argv[1];const s=fs.readFileSync(f,"utf8");const nl=s.indexOf("\\n");const p=JSON.parse(s.slice(nl+1));let done=false;const walk=(o)=>{if(done||!o||typeof o!=="object")return;for(const k of Object.keys(o)){if(done)return;if(typeof o[k]==="string"&&o[k].length>0){o[k]="uat-tampered-"+o[k];done=k;return}walk(o[k])}};walk(p);fs.writeFileSync(f,s.slice(0,nl+1)+JSON.stringify(p));console.log(done)' ${ENTRY}`
};
for (const [kind, script] of Object.entries(corruptions)) {
  inC(`cp ${HEALTHY} ${ENTRY}`);
  const restored = sha(ENTRY);
  if (restored !== healthySha) throw new Error(`${kind}: restore failed`);
  const field = inC(script);
  const corruptSha = sha(ENTRY);
  const headerKept = inC(`head -n 1 ${ENTRY}`) === report.healthy.header;
  note(`${kind}: corrupted ${corruptSha.slice(0, 12)} (healthy ${healthySha.slice(0, 12)}) headerKept=${headerKept}${field ? ` field=${field}` : ""}`);
  const restart = await restartControlPlane(`tamper-${kind}`);
  const cur = await business(kind);
  const cmp = compare(base, cur);
  const step = { kind, restoredSha: restored, corruptSha, changed: corruptSha !== healthySha, headerKept, field: field || null, restart, compare: cmp, yamlShaUnchanged: sha(YAML) === yamlSha, entryShaAfter: inC(`test -f ${ENTRY} && sha256sum ${ENTRY} | cut -d' ' -f1 || echo missing`) };
  report.steps.push(step);
  writeFileSync(path.join(outDir, `rwd10-tamper-${kind}.json`), JSON.stringify(cur, null, 2));
  note(`${kind}: onceReady=${restart.onceReady} readSource ok=${cmp.readSource.ok} diff=${JSON.stringify(cmp.readSource.diff)} query ok=${cmp.query.ok} diff=${JSON.stringify(cmp.query.diff)} entryAfter=${step.entryShaAfter.slice(0, 12)}`);
}
inC(`cp ${HEALTHY} ${ENTRY}`);
report.restoredFinal = sha(ENTRY) === healthySha;

// Subdirectory disable: 0755 on compiled-manifests only.
inC(`chmod 0755 ${DIR}`);
const sub = { modeSet: inC(`stat -c %a ${DIR}`) };
const restartSince = Math.floor(Date.now() / 1000);
sub.restart = await restartControlPlane("subdir-0755");
sub.logLine = Number(execFileSync("sh", ["-c", `docker logs --since ${restartSince} ${C} 2>&1 | grep -c '\\[compiled-manifest\\] private directory unverified' || true`], { encoding: "utf8", maxBuffer: 64 << 20 }).trim());
const subCur = await business("subdir");
sub.compare = compare(base, subCur);
sub.newEntries = Number(inC(`find ${DIR} -type f -newermt @${restartSince} | wc -l`));
inC(`chmod 0700 ${DIR}`);
sub.modeRestored = inC(`stat -c %a ${DIR}`);
sub.reenable = await restartControlPlane("subdir-restored");
report.subdir = sub;
inC(`rm -f ${HEALTHY}`);
note(`subdir: mode ${sub.modeSet} logLine=${sub.logLine} onceReady=${sub.restart.onceReady} readSource diff=${JSON.stringify(sub.compare.readSource.diff)} query diff=${JSON.stringify(sub.compare.query.diff)} newEntries=${sub.newEntries} restored=${sub.modeRestored} reenableOnceReady=${sub.reenable.onceReady}`);

writeFileSync(path.join(outDir, "rwd10-tamper-summary.json"), JSON.stringify(report, null, 2));
writeFileSync(path.join(outDir, "rwd10-tamper.log"), log.join("\n") + "\n");
