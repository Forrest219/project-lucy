#!/usr/bin/env node
/**
 * REQ-0296 AAGC-06 (FIX-AAGC-SOURCES-3500): spread t_00001..t_03500 of
 * uat_scale_mysql (seeded by seed-customer-stability.mjs) across the
 * uat_cs_conn_* `_schema/*.yaml` files, then cold-start the container while
 * probing `/api/livez` every 200ms and collecting event-loop stall evidence.
 *
 * Usage:
 *   node scripts/uat/req0296-aagc06-coldstart.mjs --seed      # backup + write 3,500 sources
 *   node scripts/uat/req0296-aagc06-coldstart.mjs --measure   # stop/start + probe
 *   node scripts/uat/req0296-aagc06-coldstart.mjs --restore   # put the backup back
 * Env: UAT_WEB, UAT_CONTAINER, UAT_OUT, UAT_SOURCES (3500), UAT_OBSERVE_MS (120000).
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";

const WEB = process.env.UAT_WEB ?? "http://127.0.0.1:55296";
const CONTAINER = process.env.UAT_CONTAINER ?? "lucy-req0296-0297-lucy-1";
const OUT = process.env.UAT_OUT;
const SOURCES = Number(process.env.UAT_SOURCES ?? 3500);
const OBSERVE_MS = Number(process.env.UAT_OBSERVE_MS ?? 120_000);
const BACKUP = "/data/lucy/.uat-req0296-aagc06-backup";
const mode = process.argv[2];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dockerNode = (script) => execFileSync("docker", ["exec", "-i", "-w", "/app/webui", CONTAINER, "node", "-"], { input: script }).toString();

if (mode === "--seed") {
  console.log(dockerNode(`
    const fs = require("fs"), path = require("path"), Y = require("yaml");
    const root = "/data/lucy/config/semantic-layer";
    const BACKUP = ${JSON.stringify(BACKUP)};
    const ktxPath = "/data/lucy/ktx.yaml";
    const ktx = Y.parse(fs.readFileSync(ktxPath, "utf8"));
    const conns = Object.keys(ktx.connections).filter((id) => id.startsWith("uat_cs_conn_")).sort();
    if (!fs.existsSync(BACKUP)) {
      fs.mkdirSync(BACKUP, { recursive: true });
      fs.copyFileSync(ktxPath, path.join(BACKUP, "ktx.yaml"));
      for (const id of conns) fs.cpSync(path.join(root, id), path.join(BACKUP, id), { recursive: true });
    }
    const files = conns.flatMap((id) => (ktx.connections[id].schemas || []).map((s) => ({ id, file: path.join(root, id, "_schema", s + ".yaml") })));
    const template = Y.parse(fs.readFileSync(files[0].file, "utf8")).tables;
    const columns = Object.values(template)[0].columns;
    const perFile = files.map(() => ({}));
    const enabled = Object.fromEntries(conns.map((id) => [id, []]));
    for (let i = 1; i <= ${SOURCES}; i += 1) {
      const name = "t_" + String(i).padStart(5, "0");
      const slot = (i - 1) % files.length;
      perFile[slot][name] = { table: "uat_scale_mysql." + name, columns: structuredClone(columns) };
      enabled[files[slot].id].push("uat_scale_mysql." + name);
    }
    files.forEach((f, slot) => fs.writeFileSync(f.file, Y.stringify({ tables: perFile[slot] })));
    for (const id of conns) ktx.connections[id].enabled_tables = enabled[id];
    fs.writeFileSync(ktxPath, Y.stringify(ktx));
    console.log(JSON.stringify({ connections: conns.length, schemaFiles: files.length, sources: ${SOURCES} }));
  `));
} else if (mode === "--restore") {
  console.log(dockerNode(`
    const fs = require("fs"), path = require("path");
    const BACKUP = ${JSON.stringify(BACKUP)};
    if (!fs.existsSync(BACKUP)) { console.log("no backup"); process.exit(0); }
    const root = "/data/lucy/config/semantic-layer";
    fs.copyFileSync(path.join(BACKUP, "ktx.yaml"), "/data/lucy/ktx.yaml");
    for (const id of fs.readdirSync(BACKUP)) {
      if (id === "ktx.yaml") continue;
      fs.rmSync(path.join(root, id), { recursive: true, force: true });
      fs.cpSync(path.join(BACKUP, id), path.join(root, id), { recursive: true });
    }
    fs.rmSync(BACKUP, { recursive: true, force: true });
    console.log("restored");
  `));
} else if (mode === "--measure") {
  if (!OUT) throw new Error("UAT_OUT is required");
  mkdirSync(OUT, { recursive: true });
  const count = JSON.parse(dockerNode(`
    const fs = require("fs"), path = require("path"), Y = require("yaml");
    const root = "/data/lucy/config/semantic-layer"; let tables = 0;
    for (const c of fs.readdirSync(root)) { const d = path.join(root, c, "_schema"); if (!fs.existsSync(d)) continue;
      for (const f of fs.readdirSync(d)) if (/\\.ya?ml$/.test(f)) tables += Object.keys((Y.parse(fs.readFileSync(path.join(d, f), "utf8")) || {}).tables || {}).length; }
    console.log(JSON.stringify({ tables }));
  `));

  execFileSync("docker", ["stop", CONTAINER]);
  const probes = [];
  let probing = true;
  const t0 = performance.now();
  const prober = (async () => {
    while (probing) {
      const a = performance.now();
      let status = 0;
      try {
        const res = await fetch(`${WEB}/api/livez`, { signal: AbortSignal.timeout(5000) });
        status = res.status;
        await res.arrayBuffer();
      } catch { /* not listening yet */ }
      probes.push({ atMs: Math.round(a - t0), status, ms: Math.round(performance.now() - a) });
      await sleep(200);
    }
  })();
  execFileSync("docker", ["start", CONTAINER]);
  await sleep(OBSERVE_MS);
  probing = false;
  await prober;

  const hb = JSON.parse(dockerNode(`console.log(require("fs").readFileSync("/data/lucy/.ktx-ui/runtime-heartbeat.json","utf8"))`));
  const stalls = JSON.parse(dockerNode(`
    const run = ${JSON.stringify(hb.processRunId)};
    const lines = require("fs").readFileSync("/data/lucy/.ktx-ui/causal-diagnostics.jsonl","utf8").trim().split("\\n");
    const out = [];
    for (const l of lines) { try { const e = JSON.parse(l); if (e.processRunId === run && e.kind === "event_loop_stall") out.push({ ts: e.ts, stallMs: e.evidence?.stallMs, inFlight: e.evidence?.topInFlightRoute ?? null }); } catch {} }
    console.log(JSON.stringify(out));
  `));
  const health = await (await fetch(`${WEB}/api/health`)).json().catch(() => null);

  const firstOk = probes.findIndex((p) => p.status === 200);
  const afterListen = firstOk >= 0 ? probes.slice(firstOk) : [];
  const maxStallMs = Math.max(0, ...stalls.map((s) => s.stallMs ?? 0));
  const livez = {
    samples: probes.length,
    firstOkAtMs: firstOk >= 0 ? probes[firstOk].atMs : null,
    beforeListen: firstOk >= 0 ? firstOk : probes.length,
    afterListenSamples: afterListen.length,
    afterListenNon200: afterListen.filter((p) => p.status !== 200).length,
    afterListenMaxMs: Math.max(0, ...afterListen.map((p) => p.ms))
  };
  const checks = [
    { name: "fixture ≥ 3,500 semantic sources", pass: count.tables >= 3500, detail: count },
    { name: "/api/livez 200 on every probe once listening", pass: afterListen.length > 0 && livez.afterListenNon200 === 0, detail: livez },
    { name: "max event-loop stall < 1,000ms (causal stalls, heartbeat max, probe max)", pass: maxStallMs < 1000 && (hb.eventLoopMaxMs ?? 0) < 1000 && livez.afterListenMaxMs < 1000, detail: { maxStallMs, heartbeatEventLoopMaxMs: hb.eventLoopMaxMs, probeMaxMs: livez.afterListenMaxMs, stalls } },
    { name: "runtime ready after cold start", pass: health?.data?.ktxRuntime?.ready === true && health?.data?.policy?.healthy === true, detail: { ktxRuntime: health?.data?.ktxRuntime, policy: health?.data?.policy && { healthy: health.data.policy.healthy, degradedGlobal: health.data.policy.degradedGlobal } } }
  ];
  const verdict = checks.every((c) => c.pass) ? "PASS" : "FAIL";
  const record = { case: "AAGC-06", verdict, observeMs: OBSERVE_MS, processRunId: hb.processRunId, checks, probes };
  writeFileSync(path.join(OUT, "AAGC-06.json"), JSON.stringify(record, null, 2));
  console.log(JSON.stringify({ verdict, checks: checks.map((c) => ({ name: c.name, pass: c.pass, detail: c.name.startsWith("max") ? { ...c.detail, stalls: c.detail.stalls.length } : c.detail })) }, null, 2));
} else {
  console.error("usage: --seed | --measure | --restore");
  process.exit(1);
}
