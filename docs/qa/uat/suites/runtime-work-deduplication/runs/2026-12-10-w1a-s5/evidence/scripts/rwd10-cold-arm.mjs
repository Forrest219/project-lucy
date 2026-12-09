#!/usr/bin/env node
// RWD-10 cold-start arm (cases.md RWD-10 step 3). Usage:
//   node rwd10-cold-arm.mjs <tier-label> [steadySeconds=300]
// Env: UAT_LUCY_CONTAINER, LUCY_DEMO_WEBUI_HOST_PORT, DOCKER_CONTEXT.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const tier = process.argv[2] ?? "tier";
const steadyS = Number(process.argv[3] ?? 300);
const C = process.env.UAT_LUCY_CONTAINER;
const port = process.env.LUCY_DEMO_WEBUI_HOST_PORT;
const scriptDir = path.dirname(new URL(import.meta.url).pathname);
const outDir = process.env.OUT_DIR || scriptDir;
const ARM_DEADLINE_MS = 15 * 60_000;
const EVENTS = "/data/lucy/.ktx-ui/supervisor/events.ndjson";
const STATE = "/data/lucy/.ktx-ui/supervisor/lucy-control-plane.state.json";
const SAMPLES = `/data/lucy/.uat-rwd10-${tier}.tsv`;

const sh = (args, opts = {}) => execFileSync("docker", args, { encoding: "utf8", timeout: 30_000, ...opts });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function readyz() {
  const t = Date.now();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/readyz`, { signal: AbortSignal.timeout(2000) });
    return { code: res.status, ms: Date.now() - t };
  } catch (e) {
    return { code: 0, ms: Date.now() - t, err: e.name };
  }
}
function cpState() {
  try {
    const s = JSON.parse(sh(["exec", C, "cat", STATE]));
    return { pid: s.pid, generation: s.generation, phase: s.phase };
  } catch {
    return null;
  }
}

const log = [];
const note = (m) => { const line = `${new Date().toISOString()} ${m}`; log.push(line); console.log(line); };

const offset = Number(sh(["exec", C, "sh", "-c", `stat -c %s ${EVENTS} 2>/dev/null || echo 0`]).trim());
note(`events offset before restart=${offset}`);
sh(["cp", path.join(scriptDir, "rss-sampler.sh"), `${C}:/tmp/rss-sampler.sh`]);
note("docker stop");
sh(["stop", "-t", "30", C], { timeout: 60_000 });
const t0 = Date.now();
note("docker start (T0)");
sh(["start", C]);
sh(["cp", path.join(scriptDir, "rss-sampler.sh"), `${C}:/tmp/rss-sampler.sh`]);
sh(["exec", "-d", C, "sh", "/tmp/rss-sampler.sh", SAMPLES, String(Math.ceil(ARM_DEADLINE_MS / 1000))]);
note("rss sampler started");

let ready = null;
const polls = [];
while (Date.now() - t0 < ARM_DEADLINE_MS) {
  const started = Date.now();
  const r = await readyz();
  polls.push({ t: started - t0, ...r });
  if (r.code === 200) { ready = { elapsedMs: started - t0 + r.ms, state: cpState() }; break; }
  await sleep(Math.max(0, 1000 - (Date.now() - started)));
}
if (!ready) note("FAIL: readyz never 200 within the 15-minute arm deadline");
else note(`first readyz 200 at ${ready.elapsedMs} ms; control plane ${JSON.stringify(ready.state)}`);

const steady = [];
if (ready) {
  const steadyStart = Date.now();
  while (Date.now() - steadyStart < steadyS * 1000 && Date.now() - t0 < ARM_DEADLINE_MS) {
    const started = Date.now();
    steady.push({ t: started - t0, ...(await readyz()) });
    await sleep(Math.max(0, 5000 - (Date.now() - started)));
  }
}
const endState = cpState();
note(`steady window samples=${steady.length} non200=${steady.filter((s) => s.code !== 200).length}; end state ${JSON.stringify(endState)}`);

sh(["exec", C, "touch", `${SAMPLES}.stop`]);
await sleep(1500);
const samples = sh(["exec", C, "cat", SAMPLES]).trim().split("\n").filter(Boolean)
  .map((l) => { const [ms, pid, gen, kb, n] = l.split(" "); return { ms: Number(ms), pid, gen, kb: Number(kb), n: Number(n) }; });
const peak = samples.reduce((a, s) => (s.kb > a.kb ? s : a), { kb: 0 });

const rawEvents = sh(["exec", C, "sh", "-c", `tail -c +${offset + 1} ${EVENTS}`], { maxBuffer: 64 << 20 });
const events = rawEvents.split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return { unparsable: l }; } });
const cpAll = events.filter((e) => e.child === "lucy-control-plane" && e.type !== "memory_sample");
// Events before T0 belong to the stopped container's shutdown (e.g. the old generation's drain exit).
const preStart = cpAll.filter((e) => Date.parse(e.ts) < t0);
const cp = cpAll.filter((e) => Date.parse(e.ts) >= t0);
const spawns = cp.filter((e) => e.type === "child_spawn");
const bad = cp.filter((e) => ["child_exit", "child_replace", "budget_rss_replace", "child_restart"].includes(e.type));
const timeouts = cp.filter((e) => JSON.stringify(e.detail ?? {}).includes("startup-timeout"));
const readyEv = cp.filter((e) => e.type === "child_ready");
const singleGeneration = spawns.length === 1 && readyEv.length >= 1 && readyEv[0].generation === spawns[0].generation
  && bad.length === 0 && timeouts.length === 0;
const pidGenStable = ready?.state && endState && ready.state.pid === endState.pid && ready.state.generation === endState.generation;
const steadyAll200 = steady.length > 0 && steady.every((s) => s.code === 200);

const summary = {
  tier, container: C, t0: new Date(t0).toISOString(), eventsOffset: offset,
  readyElapsedMs: ready?.elapsedMs ?? null, readyPolls: polls.length,
  steadySamples: steady.length, steadyNon200: steady.filter((s) => s.code !== 200),
  readyState: ready?.state ?? null, endState, pidGenStable, steadyAll200,
  preStartEvents: preStart.map((e) => ({ ts: e.ts, type: e.type, pid: e.pid, generation: e.generation, detail: e.detail })),
  controlPlaneEvents: cp.map((e) => ({ ts: e.ts, type: e.type, pid: e.pid, generation: e.generation, detail: e.detail })),
  singleGeneration, startupTimeouts: timeouts.length,
  rss: { samples: samples.length, peakKiB: peak.kb, peakMiB: Math.round((peak.kb / 1024) * 10) / 10, peakAtMs: peak.ms ? peak.ms - t0 : null, peakPid: peak.pid, peakProcs: peak.n },
  hardGates: { onceReady: singleGeneration, zeroReplace: bad.length === 0, steadyReadyz: steadyAll200 && pidGenStable }
};
writeFileSync(path.join(outDir, `rwd10-${tier}-summary.json`), JSON.stringify(summary, null, 2));
writeFileSync(path.join(outDir, `rwd10-${tier}-samples.tsv`), samples.map((s) => `${s.ms - t0}\t${s.pid}\t${s.gen}\t${s.kb}\t${s.n}`).join("\n"));
writeFileSync(path.join(outDir, `rwd10-${tier}-events.ndjson`), rawEvents);
writeFileSync(path.join(outDir, `rwd10-${tier}.log`), log.join("\n") + "\n");
console.log(JSON.stringify({ ...summary, controlPlaneEvents: summary.controlPlaneEvents.length }, null, 2));
