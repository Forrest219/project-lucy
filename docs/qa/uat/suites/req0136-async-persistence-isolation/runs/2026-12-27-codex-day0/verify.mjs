// Restricted to the collected diagnostics. Cannot issue AP or MIP verdicts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = name => JSON.parse(readFileSync(new URL("./" + name + ".json", import.meta.url)));
const image = "sha256:ebff47c134755b5822dc65a6731abe3e5d6f8e3d98ae53a7ccf12fa9354e2fbb";
const truth = r => r.ok && r.status === 200 && r.rowCount === 1 && !r.isError;
function recovered(row) {
  assert.equal(row.recovery.length, 3);
  assert(row.recovery.every(truth));
}
function verify(data) {
  assert.equal(data.stack.image, image);
  assert.equal(data.arms.length, 5);
  assert.equal(data.r0, "PASS");
  assert(!data.load.overBudget);
  const start = read("candidate05-fingerprint");
  assert.equal(start.revision, "e78e497ca2313f09b82e2e1dc55c94639343b372");
  const run = data.arms[0].before.processRunId;
  assert(run);
  for (const [i, row] of data.arms.entries()) {
    assert.equal(row.before.processRunId, run);
    assert.equal(row.after.processRunId, run);
    assert.equal(row.file, ["idle", "security", "audit", "security", "audit"][i]);
    assert.equal(row.hold, i < 3 ? 1550 : 8400);
    assert(row.finished - row.started >= row.hold - 2);
    assert.equal(row.samplerCode, 0);
    assert.equal(row.probe_end.pending, 0);
    assert(row.probe_end.endedAtMs - row.probe_start.startedAtMs >= 60000);
    assert.equal(row.replies.length, 6);
    assert(row.replies.every(r => i < 3 ? truth(r) : !r.ok && r.status === 503 && !r.rowCount));
    recovered(row);
    assert.equal(Object.keys(row.probes).length, 5);
    for (const key of ["host/api/livez", "host/api/readyz", "host/api/version", "loopback/livez", "loopback/liveness-progress"]) {
      const samples = row.probes[key];
      assert(samples.length > 0);
      if (key.startsWith("loopback")) assert.equal(samples.length, row.probe_end.ticks);
      const ms = samples.map(([,status,time,valid]) => {
        assert(status === 200 && valid && Number.isFinite(time) && time >= 0);
        return time;
      }).sort((a,b) => a-b);
      const p99 = ms[Math.ceil(ms.length * .99)-1];
      assert(p99 < 150);
      assert.deepEqual(row.stats[key], [ms.length,0,p99,ms.at(-1)]);
    }
  }
}
const windows = read("candidate05-window01");
// The original five-window arm is expected to fail. The checks below
// validate the failure record and the independent functional observations.
assert(windows.load.overBudget);
assert.throws(() => verify(windows), assert.AssertionError);
const gate = read("gate").summary;
assert.equal(gate.verdict,"FAIL");
assert(gate.metrics.maxObservedEventLoopMs > 1000);
assert.equal(windows.stack.image,image);
assert.equal(windows.arms.length,5);
for (const [i, arm] of windows.arms.entries()) {
  assert.equal(arm.replies.length,6);
  assert(arm.replies.every(r => i < 3 ? truth(r) : !r.ok && r.status === 503 && !r.rowCount));
  recovered(arm);
}
const times = windows.arms[2].probes["host/api/livez"].map(r => r[2]).sort((a,b)=>a-b);
assert(times[Math.ceil(times.length*.99)-1] >= 150);
console.log("Preserved first-arm sentinel and latency FAIL. Day-0 BLOCKED.");
const rev = read("fault04-faults01");
assert.equal(rev.stack.image, image);
assert(rev.hit && rev.released === 1 && rev.held.status === 403 && rev.held.rowCount === 0);
for (const row of [rev, read("candidate05-role01")]) {
  assert.equal(row.stack.image, image);
  assert.equal(row.invalid.status, 401);
  assert(truth(row.post));
  for (const denial of [row.pre, row.revoked, row.final]) {
    assert(denial.errorCode === "tool_forbidden" && denial.rowCount === 0);
  }
  assert(row.calls.every(r => r.status === 200));
  recovered(row);
}
const expiry = rev.expiry;
assert(expiry.begin < expiry.hitAt && expiry.hitAt < expiry.deadline && expiry.deadline < expiry.releaseAt);
assert(truth(expiry.valid) && expiry.released === 1);
assert(expiry.held.status === 403 && expiry.held.rowCount === 0 && expiry.held.errorCode === -32003);
assert(expiry.fresh.status === 401 && expiry.fresh.rowCount === 0);
recovered(expiry);
assert.deepEqual(rev.faults.map(r => r.reply.status), [503,503,200]);
assert.deepEqual(rev.faults.map(r => r.events), [["ledger_admit_failure_post"],["response_prepare_failure"],["audit_tx_abort_failure"]]);
for (const fault of rev.faults) recovered(fault);
const [seed, ...boots] = read("fault04-boot");
assert.equal(seed.operations, 1503);
assert.equal(boots.length, 2);
assert.notEqual(boots[0].run, boots[1].run);
for (const boot of boots) {
  assert.deepEqual(boot.rows.map(r => r.verdict), ["received_only", "before_prepare", "prepared_unconfirmed"]);
  assert(boot.rows.every(r => r.keys === 501 && r.n === 501));
}
const posts = read("candidate05-pressure01");
assert.equal(posts.stack.image, image);
assert.equal(posts.early, 0);
assert.equal(posts.hold.events.received - posts.initial.events.received, 100);
assert.equal(posts.hold.events.request_admitted, posts.initial.events.request_admitted);
assert.equal(posts.replies.length, 100);
assert(posts.replies.every(r => r.valid && r.status === 200 && r.operation));
assert.equal(new Set(posts.replies.map(r => r.operation)).size, 100);
recovered(posts);
const streams = read("candidate05-streams01");
assert.equal(streams.stack.image, image);
assert.equal(streams.stats.waves.length, 2);
for (const wave of streams.stats.waves) {
  assert(wave.open === 100 && wave.premature === 0 && wave.serverClosed === 100 && wave.statuses[200] === 100);
}
recovered(streams);
console.log("Checked role reversal, recovery and capacity evidence.");
const browser = read("candidate05-browser01");
assert.equal(browser.stack.image, image);
assert.equal(browser.delete, 200);
assert.deepEqual(browser.users.map(u => u.role), ["owner","operator"]);
assert(browser.users.every(u => u.foreground && u.detailVisible && u.visibleCalls > 0 &&
  u.errors === 0 && u.apis.length >= 2 && u.apis.every(a => !a.failed) && u.faultRoute.status === 404));
for (const group of [browser.active, browser.remaining]) {
  assert.equal(group.length, 3);
  assert(group.every(r => r.status === 200 && r.asOf && r.ok));
}
assert.equal(browser.revoked.length, 3);
assert(browser.revoked.every(r => r.status === 401 && !r.dataPresent && !r.ok));
const final = read("candidate05-after-browser");
assert(!final.testing && !final.security.duplicateTerminals && !final.audit.orphans && !final.audit.unknown);
assert.equal(final.security.high, final.audit.cursor[0].last_seq);
const storage = read("storage");
assert(storage.some(r => r.full && r.remaining === 0));
for (const phase of ["readonly", "full"]) {
  const row = storage.find(r => r.phase === phase);
  assert.equal(row.security, "SECURITY_STORE_UNAVAILABLE");
  assert.equal(row.audit, phase === "readonly" ? "SQLITE_READONLY" : "SQLITE_IOERR_SHMSIZE");
}
assert.equal(storage.filter(r => r.phase === "recovery" && r.audit === "written" && r.security === "written").length,3);
const pair = storage.find(r => r.initial === 59);
assert.deepEqual(pair.actions.slice().sort(), ["allow","stop"]);
assert(pair.after === 60 && pair.admitKeys === 1);
console.log("Browser observations, session removal, counters and isolated storage controls verified.");
const initialLoss = read("budget-first");
assert.equal(initialLoss.length, 2);
assert(initialLoss.every(r => r.lateIgnored === 0));
const replays = read("budget-replay");
assert.deepEqual(replays.map(r=>r.method), ["lucy_query", "lucy_read_source"]);
for(const r of replays) {
  assert(r.ackOk && r.beforeExit.admissions === 2 && !r.beforeExit.refunds);
  assert(r.oldExited && r.newThread !== r.threadBefore && r.generation === 2);
  assert(r.receivers === 1 && r.remainingReceivers === 0 && r.lateIgnored === 1);
  assert(r.a === "allow" && r.b === "stop" && r.c === "allow" && r.d === "reject");
  assert(r.active === 1 && r.afterReload.refunds === 1 && r.afterReload.paired);
  assert.deepEqual(r.afterReload, r.afterLate);
  assert.equal(r.atLimit.active, 2);
  assert.equal(r.final.active, 0);
}
const stream = read("stream");
for(const size of [65535,65536]){
  const r=stream.find(r=>r.key === String(size));
  assert(r.valid && r.bytes === size && !r.aborted);
}
for(const key of ["65537","expired","revoked","partial"]){
  const r=stream.find(r=>r.key === key);
  assert(r.aborted && r.bytes === 0);
  if(key === "partial")assert(r.elapsedMs >= 30000);
  const prefix=key==="partial"?"final-":key+"-recover-";
  assert.equal(stream.filter(x=>x.key?.startsWith(prefix) && x.valid && !x.aborted).length,3);
}
for(const wave of [1,2]){
  const group=stream.find(r=>r.wave===wave);
  assert(group.open===100 && group.success===100 && group.replies.length===100);
  assert(group.replies.every(r=>r.valid && !r.aborted && !r.error));
}
const proof=stream.find(r=>r.proof);
assert.deepEqual(proof.proof,["revoked-after-prepare","expired-after-prepare"]);
assert(!proof.auditSlots && !proof.securitySlots);
const facts=stream.find(r=>r.rows).rows;
assert.equal(new Set(facts.map(r=>r.op)).size,436);
assert.equal(facts.length,436);
for (const {op,phases} of facts) {
  const failed = ["65537","partial","revoked","expired"].includes(op.split(".")[0]);
  assert.equal(phases,"request_admitted,response_prepared,"+(failed?"response_failed":"response_delivered"));
}
console.log("Writer exit, stale callback, SSE boundaries and 436 terminal histories verified.");

const manifest = read("manifest");
assert.equal(manifest.commit,read("candidate05-fingerprint").revision);
assert.equal(manifest.image,image);
const clones = Object.values(manifest.clones);
assert(clones.length>=2 && clones.every(c=>c.down && c.sha256===clones[0].sha256));
const fail = read("fault04-initial"), base = read("candidate05-initial");
assert(fail.testing && !base.testing);
for(const db of ["audit","security"]) {
  assert.deepEqual(fail[db],base[db]);
  assert.equal(base[db].journal,"wal");
}
const cold=read("cold");
assert.equal(cold["diag5-2"][0].image,image);
assert(cold["diag5-2"].slice(1).every(r=>r.result==="empty"));
for(const k of ["diag0-0.25","diag5-0.25"]) {
  const r=cold[k][1];
  assert(r.result==="writer_timeout" && r.timing.loaded>2000 && !r.timing.started && !r.timing.executed);
}
assert.equal(cold["diag5-0.25"][1].sample.phase,"before_execute");
for(const [name,n] of [["safety",41],["ro2",9]]) {
  const data=read(name), rows=data.filter(x=>x.request).map(x=>x.request);
  assert.equal(rows.length,n);
  assert(rows.every(r=>r.failures.length===0));
  assert.equal(data.at(-1).summary.verified,n);
  assert.deepEqual(data.at(-1).summary.problems,[]);
  if(name==="safety") {
    assert.deepEqual(data.filter(x=>x.boot).map(x=>x.boot.exit),[73,74,0,0]);
    const final=data.filter(x=>x.boot).at(-1).boot;
    assert(!final.unfinished && !final.duplicate);
  } else {
    for(const i of [1,5]) {
      const r=rows[i];
      assert(r.http===503 && !r.calls && !r.canary);
      assert(i===1 ? r.auditError && !r.bodyReads && !r.headerCount : r.budgetError);
      assert(rows.slice(i+1,i+4).every(x=>x.http===200 && x.calls===1 && x.canary));
    }
  }
}
assert.equal(read("readonly").at(-1).summary.verified,7);
assert.equal(read("storage-initial").find(r=>r.phase==="full").security,"writer_command_failed");
assert.equal(read("storage-repeat").find(r=>r.phase==="full").security,"SECURITY_STORE_UNAVAILABLE");
const projection=read("projection").find(r=>r.stage==="per-entry");
assert(projection.checked===21 && !projection.orphanSources && projection.latest===projection.target && projection.target===projection.mirror);
assert.deepEqual(projection.rows,[21,63]);
assert.equal(read("capacity").at(-1).result,"component-pass");
console.log("Verified mechanism observations only. No AP, MIP or S5 sign-off.");
