// Keep the broad main-thread flag in windows.mjs. Attribute each observed write separately.
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
const read=n=>JSON.parse(readFileSync(new URL(n+".json",import.meta.url)));
const label="live010b-short";
const events=read(label+"-commands"), sys=read(label+"-syscalls");
const gate=read("gate-b").summary;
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
