// Measure every captured window, including invalid samples. Does not grant AP-01.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const read = name => JSON.parse(readFileSync(new URL(name+".json", import.meta.url)));
const manifest = read("manifest");
const truth = r => r.ok && r.status === 200 && !r.isError && r.rowCount === 1;
function defects(d, sys, events, image) {
  const bad = new Set();
  if (d.stack.image !== image) bad.add("image");
  if (d.load.overBudget) bad.add("load");
  if (d.r0 !== "PASS") bad.add("R0");
  if (d.arms.map(a => a.file).join() !== "idle,security,audit") bad.add("arms");
  const out = [];
  for (const a of d.arms) {
    const start = a.probe_start.startedAtMs, end = a.probe_end.endedAtMs;
    if (a.loadStart?.overBudget || a.loadEnd?.overBudget) bad.add("load");
    if (a.finished - a.started < a.hold - 2 || end-start < 60000) bad.add("duration");
    if (a.samplerCode || a.probe_end.pending) bad.add("sampler");
    if (!a.before.processRunId || a.before.processRunId !== d.arms[0].before.processRunId ||
      a.after.processRunId !== a.before.processRunId) bad.add("continuity");
    if (a.replies.length !== 6 || !a.replies.every(truth)) bad.add("request");
    if (a.recovery.length !== 3 || !a.recovery.every(truth)) bad.add("recovery");
    const stats = {};
    for (const ep of ["host/api/livez","host/api/readyz","host/api/version","loopback/livez","loopback/liveness-progress"]) {
      const samples = a.probes[ep] ?? [];
      if (!samples.length || (ep.startsWith("loopback/") && samples.length !== a.probe_end.ticks)) bad.add("missing");
      const ms = samples.filter(([,status,t,ok]) => status === 200 && ok && t>=0 && Number.isFinite(t))
        .map(r => r[2]).sort((x,y) => x-y);
      const p99 = ms[Math.ceil(ms.length*.99)-1];
      if (samples.length !== ms.length) bad.add("status");
      if (!(p99 < 150)) bad.add("p99");
      stats[ep] = [samples.length,samples.length-ms.length,p99];
    }
    const calls = sys.filter(c => c[2] >= start && c[2] <= end);
    const writes = calls.filter(c => c[3] !== "fcntl");
    const main = writes.filter(c => c[1] === "main").length;
    if (main) bad.add("main");
    const busy = calls.filter(c => c[1] === a.file && c[6] && c[2] >= a.started && c[2] <= a.finished).length;
    if (a.file !== "idle" && !busy) bad.add("lock");
    const writesByDb = {};
    for (const db of ["security", "audit"]) {
      const cfg = events.filter(e => e.op === "config" && e.domain === db && e.file === db && e.full === 2 && e.wal === "wal");
      writesByDb[db] = writes.filter(c => c[1] === db && c[4].startsWith(db + ".sqlite") && cfg.some(e => e.tid === c[0])).length;
      if (!writesByDb[db]) bad.add("thread");
    }
    const commands = events.filter(e => e.op === "send" && e.at >= start && e.at <= end);
    const matched = commands.filter(e => ["receive","reply","ack"].every(op =>
      events.some(r => r.op === op && r.pid === e.pid && r.id === e.id && r.g === e.g &&
        (op === "ack" ? r.child : r.thread) === e.child && r.at >= e.at - 1)));
    if (!commands.length || commands.length !== matched.length) bad.add("command");
    out.push({file:a.file,main,writesByDb,busy,commands:commands.length,matched:matched.length,stats});
  }
  return {bad, out};
}
function check(label, prefix) {
  const d = read(label), sys = read(prefix+"-syscalls"), events = read(prefix+"-commands");
  const assess = x => defects(x, sys, events, manifest.image);
  const {bad, out} = assess(d);
  assert.deepEqual([...bad], ["main"]); // See check-main.mjs for the separate per-write attribution.
  console.log(label, [...bad], JSON.stringify(out));
  for (const [reason, change] of [
    ["image", x => x.stack.image = "wrong"],
    ["missing", x => x.arms[0].probes["loopback/livez"].pop()],
    ["status", x => x.arms[0].probes["host/api/readyz"][2][1] = 503],
    ["continuity", x => x.arms[1].after.processRunId = "unexpected"],
    ["recovery", x => x.arms[0].recovery[0].rowCount = 0],
    ["arms", x => x.arms.pop()],
  ]) {
    const copy = structuredClone(d);
    // Isolate each negative control from the failures already present in other arms.
    if (reason === "continuity") for (const a of copy.arms) a.before.processRunId = a.after.processRunId = copy.arms[0].before.processRunId;
    if (reason === "recovery") for (const a of copy.arms) a.recovery = structuredClone(copy.arms[0].recovery);
    if (reason === "status") for (const a of copy.arms) for (const rows of Object.values(a.probes)) for (const r of rows) {
      r[1] = 200;
      r[3] = true;
    }
    assert(!assess(copy).bad.has(reason), reason);
    change(copy);
    assert(assess(copy).bad.has(reason), reason);
  }
}
check("live010b-short02","live010b-short");
