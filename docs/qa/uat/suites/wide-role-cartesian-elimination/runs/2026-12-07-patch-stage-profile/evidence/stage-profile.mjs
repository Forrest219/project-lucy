// REQ-0172 单次 PATCH 分段剖析（临时取证脚本，非正式代码）。
// 需栈运行 project-lucy:v3p-profile 且设置 LUCY_STAGE_PROBE_FILE；埋点与采样同用容器时钟。
// 用法：node inbox/req0172-t5/stage-profile.mjs <outDir>
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const OUT = process.argv[2] ?? "inbox/req0172-t5/stage-profile";
const CONTAINER = process.env.UAT_LUCY_CONTAINER ?? "lucy-v3-wrc-lucy-1";
const WEB = `http://127.0.0.1:${process.env.LUCY_DEMO_WEBUI_HOST_PORT ?? 55179}`;
const AGENT = process.env.WRC_AGENT ?? "uat_agent_001";
const GAP = Number(process.env.WRC_GAP_MS ?? 15000);
const PROBE = "/data/lucy/.ktx-ui/stage-probe.ndjson";
const WIDE = "uat_role_wide_3k";
const SMALL = "uat_role_small";
const LOGIN = JSON.parse(readFileSync("/private/tmp/lucy-v3-wrc-private/login.json", "utf8"));
mkdirSync(OUT, { recursive: true });

const dockerSh = (script) => execFileSync("docker", ["exec", CONTAINER, "sh", "-c", script]).toString();
const probeLineCount = () => Number(dockerSh(`touch ${PROBE}; wc -l < ${PROBE}`).trim());
const probeSince = (line) =>
  dockerSh(`tail -n +${line + 1} ${PROBE}`).split("\n").filter(Boolean).map((l) => JSON.parse(l));
const eventsLineCount = () => Number(dockerSh("wc -l < /data/lucy/.ktx-ui/supervisor/events.ndjson").trim());
const eventsSince = (line) =>
  dockerSh(`tail -n +${line + 1} /data/lucy/.ktx-ui/supervisor/events.ndjson`)
    .split("\n").filter(Boolean).map((l) => JSON.parse(l));

const SAMPLER = `: WRC_SAMPLER
while :; do
  cp=""; for p in /proc/[0-9]*; do
    c=$(tr "\\0" " " < $p/cmdline 2>/dev/null)
    case "$c" in node*start-split-test-plane.ts*lucy-control-plane*) cp=$(basename $p);; esac
  done
  tot=0
  if [ -n "$cp" ]; then
    tree=" $cp "
    for round in 1 2 3; do
      for p in /proc/[0-9]*; do
        pid=$(basename $p); pp=$(awk "/^PPid/{print \\$2}" $p/status 2>/dev/null)
        case "$tree" in *" $pp "*) case "$tree" in *" $pid "*) ;; *) tree="$tree$pid ";; esac;; esac
      done
    done
    for pid in $tree; do r=$(awk "/^VmRSS/{print \\$2}" /proc/$pid/status 2>/dev/null); tot=$((tot + \${r:-0})); done
  fi
  echo "$(date +%s%3N) $cp $tot"
  sleep 0.1
done`;

function startSampler() {
  const child = spawn("docker", ["exec", CONTAINER, "sh", "-c", SAMPLER], { stdio: ["ignore", "pipe", "ignore"] });
  const rows = [];
  let buf = "";
  child.stdout.on("data", (d) => {
    buf += d.toString();
    const lines = buf.split("\n");
    buf = lines.pop();
    for (const l of lines) {
      const [ts, pid, kb] = l.trim().split(" ");
      if (ts) rows.push({ ts: Number(ts), pid, rssMiB: Math.round(Number(kb) / 1024) });
    }
  });
  return { rows, stop: () => { child.kill("SIGTERM"); dockerSh("for p in /proc/[0-9]*; do grep -q WRC_SAMPLE[R] $p/cmdline 2>/dev/null && kill ${p#/proc/} 2>/dev/null; done; true"); } };
}

async function login() {
  const r = await fetch(`${WEB}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(LOGIN)
  });
  if (r.status !== 200) throw new Error(`login ${r.status}`);
  return r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

async function patch(cookie, roles, dryRun) {
  const t0 = Date.now();
  let status = 0;
  let body = "";
  try {
    const r = await fetch(`${WEB}/api/admin/agents/${AGENT}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie, origin: WEB },
      body: JSON.stringify({ dryRun, patch: { roles } }),
      signal: AbortSignal.timeout(180_000)
    });
    status = r.status;
    body = await r.text();
  } catch (error) {
    body = String(error);
  }
  return { t0, t1: Date.now(), status, body };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const peakIn = (rows, from, to) => {
  const w = rows.filter((r) => r.ts >= from && r.ts <= to).map((r) => r.rssMiB);
  return w.length ? Math.max(...w) : null;
};

const plan = [
  { label: "noop small→small #1", roles: [SMALL], dryRun: false },
  { label: "noop small→small #2", roles: [SMALL], dryRun: false },
  { label: "dryRun small→wide", roles: [WIDE], dryRun: true },
  { label: "bind small→wide #1", roles: [WIDE], dryRun: false },
  { label: "noop wide→wide", roles: [WIDE], dryRun: false },
  { label: "narrow wide→small #1", roles: [SMALL], dryRun: false },
  { label: "bind small→wide #2", roles: [WIDE], dryRun: false },
  { label: "narrow wide→small #2", roles: [SMALL], dryRun: false },
  { label: "noop small→small #3", roles: [SMALL], dryRun: false }
];

const cookie = await login();
const sampler = startSampler();
await sleep(5000);
const results = [];
for (const [index, step] of plan.entries()) {
  const probeLine = probeLineCount();
  const eventLine = eventsLineCount();
  const res = await patch(cookie, step.roles, step.dryRun);
  await sleep(GAP);
  const stages = probeSince(probeLine).map((s) => ({
    ...s, treePeakMiB: peakIn(sampler.rows, s.t0, s.t0 + Math.max(s.ms, 1) + 100)
  }));
  const events = eventsSince(eventLine).filter((e) => /budget_|child_exit|child_spawn|rss/.test(e.type));
  const before = sampler.rows.filter((r) => r.ts < res.t0).slice(-1)[0];
  let parsed = null;
  try { parsed = JSON.parse(res.body); } catch { /* keep raw */ }
  const row = {
    index, label: step.label, status: res.status, ok: parsed?.ok ?? false, errorCode: parsed?.error?.code,
    wallMs: res.t1 - res.t0, bodyKiB: Math.round(res.body.length / 1024),
    treeBeforeMiB: before?.rssMiB, treePeakMiB: peakIn(sampler.rows, res.t0 - 200, res.t1 + 1000),
    treeAfterGapMiB: sampler.rows.slice(-1)[0]?.rssMiB,
    supervisorEvents: events.map((e) => `${e.type} ${e.child ?? ""} ${JSON.stringify(e.detail ?? {})}`),
    stages
  };
  results.push(row);
  console.log(`#${index} ${step.label} status=${row.status} wall=${row.wallMs}ms tree ${row.treeBeforeMiB}→peak ${row.treePeakMiB}→${row.treeAfterGapMiB} MiB events=${events.length}`);
  for (const s of stages) {
    console.log(`   ${s.name.padEnd(30)} ${String(s.ms).padStart(8)}ms rss ${s.rss0 ?? "-"}→${s.rss1} heap ${s.heap0 ?? "-"}→${s.heap1} maxRss ${s.maxRss0 ?? "-"}→${s.maxRss1 ?? "-"} tree≤${s.treePeakMiB ?? "-"}${s.bytes ? ` bytes=${s.bytes}` : ""}`);
  }
}
sampler.stop();
writeFileSync(path.join(OUT, "summary.json"), JSON.stringify(results, null, 2));
writeFileSync(path.join(OUT, "rss-samples.tsv"), sampler.rows.map((r) => `${r.ts}\t${r.pid}\t${r.rssMiB}`).join("\n"));
process.exit(0);
