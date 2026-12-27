// Keep the broad main-thread flag in windows.mjs. Attribute each observed write separately.
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
const read=n=>JSON.parse(readFileSync(new URL(n+".json",import.meta.url)));
const label="holdbp00-hold";
const events=read(label+"-commands"), sys=read(label+"-syscalls");
const gate=read("rebuild").summary;
assert(gate.verdict==="PASS" && gate.continuityVerified && gate.metrics.maxObservedEventLoopMs<=1000);
function audit(statements,writes,arm) {
 assert(statements.length===2 && writes.length===6);
 for(const [i,e] of statements.entries()){
  assert(e.source==="admin_sessions" && e.where[0].startsWith("store.ts:492:") && e.thread===0 && e.file==="security");
  const rows=writes.slice(3*i,3*i+3);
  assert.deepEqual(rows.map(r=>r[3]),["pwrite64","pwrite64","fsync"]);
  assert(rows.every(r=>r[4]==="security.sqlite-wal" && r[0]===e.tid && r[2]>=e.at && r[2]+r[5]/1000-e.at<10 && r[2]>arm.finished));
  assert(!statements[i+1] || rows.at(-1)[2]+rows.at(-1)[5]/1000<statements[i+1].at);
 }
}
for(const a of read(label+"02").arms){
 const inWindow=t=>t>=a.probe_start.startedAtMs && t<=a.probe_end.endedAtMs;
 const statements=events.filter(e=>e.op==="mainStatement" && inWindow(e.at));
 const writes=sys.filter(r=>r[1]==="main" && r[3]!=="fcntl" && inWindow(r[2]));
 audit(statements,writes,a);
 assert.throws(()=>audit([{...statements[0],source:"security_events"},statements[1]],writes,a));
 assert.throws(()=>audit(statements,[...writes,writes[0]],a));
 console.log(a.file,statements.length,writes.length,Math.max(...writes.map(r=>r[5])));
}
const meta=read("rebuild"),run=read(label+"02");
assert.equal(meta.commit,read("../2026-12-27-codex-ap00/manifest").commit);
assert.equal(run.stack.image,meta.image);
assert.notEqual(meta.previous,meta.image);
assert(meta.continuity.pass && meta.cleanup[1].issued===0 && meta.cleanup[0].issued>0);
assert.deepEqual(run.arms.map(a=>a.file),["idle","security","audit"]);
for(const a of run.arms){
 assert(a.probe_end.endedAtMs-a.probe_start.startedAtMs>=60000 && !a.probe_end.pending && !a.samplerCode);
 assert.equal(a.before.processRunId,meta.continuity.detail.processRunIdBefore);
 assert.equal(a.before.processRunId,a.after.processRunId);
 const success=r=>r.status===200&&r.ok&&!r.isError&&r.rowCount===1;
 assert(a.recovery.length===3&&a.recovery.every(success));
 assert(a.replies.length===6&&a.replies.every(r=>a.file==="idle"?success(r):(!r.ok&&r.status===503)));
 if(a.file!=="idle")assert(a.finished-a.started>=8400);
 assert.equal(a.loadStart.overBudget||a.loadEnd.overBudget,a.file!=="audit");
 assert.equal(Object.keys(a.probes).length,5);
 for(const [k,rows] of Object.entries(a.probes)){
  assert(rows.length && rows.every(r=>r[1]===200&&r[3]&&Number.isFinite(r[2])&&r[2]>=0));
  const ms=rows.map(r=>r[2]).sort((x,y)=>x-y);
  assert.deepEqual(a.stats[k],[ms.length,0,ms[Math.ceil(ms.length*.99)-1],ms.at(-1)]);
 }
}
console.log("Long locks reproduced. Host load over limit. Diagnostic only.");
