import {strict as assert} from "node:assert";
import {readFileSync} from "node:fs";
const get=k=>JSON.parse(readFileSync(new URL(k+".json",import.meta.url)));
const day=JSON.parse(readFileSync(new URL("../2026-12-27-codex-ap00/manifest.json",import.meta.url)));
const b=get('bench');
assert.equal(b.candidate.sha,day.commit);
assert(!b.candidate.dirty && b.baseline.sha==='8ae7f19d3650bf0f3fb8a3012b7dbb3727f304f6');
assert.equal(b.cells.length,4);
for(const c of b.cells){
 for(const q of ['p95','p99'])assert(Math.abs(c.candidate[q+'Ms']-c.baseline[q+'Ms']-c.extraMs[q])<=0.002);
 assert(!c.pass && c.extraMs.p99>50);
}
assert(b.soak.seconds===300 && b.soak.status503===4 && b.soak.auditWriteFailures===605);
const errs=get('bench-errors').records.filter(a=>a[1]==='writer_timeout');
assert.equal(errs.length,1242);
assert.equal(errs.filter(x=>x[2]==='true').length,38);
assert.equal(errs.filter(x=>x[3][1]?.[1]==="397").length,1086);
const p=get('policy501');
assert(p.batch.rolesAdded===501 && p.compile.put.policyRuntimeAck && p.compile.put.policyVersion!==p.previous);
assert(p.cleanup.commitAttempts.at(-1).policyVersion===p.previous && p.cleanup.restoreShaMatchesBackup && !p.cleanup.residualRoles && !p.cleanup.residualUsers.length);
assert(p.load.requests.length===48 && p.load.requests.every(x=>x.ok && x.status===200 && x.rowCount===1));
assert.deepEqual(new Set(p.load.requests.map(x=>x.worker*8+x.round)),new Set(Array.from({length:48},(_,i)=>i)));
assert.equal(p.verdict,'FAIL');
assert(!p.compileDiagnostic.complete && p.compileDiagnostic.entries===0);
const r=get('redo');
for(const n of ['R0','05','06','07']){
 const c=r.cases['UAT-0316-'+n];
 assert(c.continuity && c.verdict==='PASS');
}
for(const wave of r.cases['UAT-0316-05'].streams.waves){
 assert(wave.open===100 && wave.aborted===100 && wave.serverClosed===100 && !wave.premature);
}
assert(r.cases['UAT-0316-07'].cleanup.ok);
const w=get('warnlarge');
assert(w.count===2 && w.observations.length===2);
const [main,worker]=w.observations;
assert(main.pid===worker.pid && !main.threadId && worker.threadId && worker.now-main.now<86400000);
const c=get('circuit');
assert(c.image===day.image && c.exit===78 && c.checks.circuitOpenLogged && !c.checks.cleanupDownV);
assert(c.timing.firstFailureToExitMs<60000 && !c.cleanup.residualContainers && c.cleanup.residualVolumes===1);
assert.deepEqual(['linked-tests','span-await','span-code'].map(n=>get(n).fail),[5,1,0]);
console.log('First failures, scoped checks and limitations verified');
