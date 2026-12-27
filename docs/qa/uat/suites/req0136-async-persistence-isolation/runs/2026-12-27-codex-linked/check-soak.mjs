// Recompute the failed window. Successful execution means evidence reconciles.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
const read=n=>JSON.parse(readFileSync(new URL(n+".json",import.meta.url)));
const s=read("soak"), start=s.anchorAtMs,end=s.deadlineAtMs;
const digest=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const tables=["sqlite-demo.main.orders.orders","sqlite-demo.main.people.people"];
const query=digest([6]);
const wiki=digest([["global/ap00-demo.md","wiki/global/ap00-demo.md","GLOBAL","demo orders validation AP136Anchor"]]);
const catalog=[null,digest(tables.slice(0,1)),digest(tables)];
const cols=s.columns.split(" ");
const records=s.calls.map(r=>Object.fromEntries(cols.map((k,i)=>[k,r[i]])));
assert.equal(s.image,read("rebuild").image);
assert.equal(s.clone,read("../2026-12-27-codex-ap00/manifest").clones.liveap00.sha256);
assert.equal(end-start,900000);
assert.equal(s.verdict,"FAIL");
assert.equal(s.batch.rolesAdded,500);
assert.equal(s.workerIntervalMs,4000);
assert.equal(s.workerStaggerMs,80);
assert.equal(s.initialCompile.status,200);
assert(s.initialCompile.responseReceivedAt<=start);
const methods=["lucy_query","lucy_catalog","wiki_search"];
const good=[0,0,0],sent=[0,0,0],httpEmpty=[0,0,0],statuses={},errors=[],mismatch=[],unclear=[];
const times=[],late=[],unique=new Set();
let outside=0;
for(const r of records){
 const k=r.worker<5?0:r.worker<20?1:2;
 assert.equal(r.kind,methods[k]);
 assert(r.worker>=0&&r.worker<50&&r.round>=0&&r.round<225);
 assert.equal(r.plannedAt,start+r.worker*80+r.round*4000);
 assert(!unique.has(r.plannedAt));
 unique.add(r.plannedAt);
 if(r.missed){assert.equal(r.actualAt,null);continue}
 sent[k]++;
 assert.equal(r.actualAt-r.plannedAt,r.lateMs);
 assert(r.responseReceivedAt>=r.actualAt && r.finishedAt>=r.responseReceivedAt);
 late.push(r.lateMs);times.push(r.actualAt);
 statuses[r.status]=(statuses[r.status]||0)+1;
 if(r.responseReceivedAt>=end)outside++;
 const overlap=s.compiles.filter(c=>r.actualAt<c.responseReceivedAt&&r.responseReceivedAt>=c.startedAt);
 if(!r.ok||r.status!==200){
  errors.push([r.round,r.worker,r.status,r.errorCode,r.actualAt-start,overlap.length]);
  continue;
 }
 if(!r.truth){httpEmpty[k]++;continue}
 let expect=k===0?query:wiki;
 if(k===1){
  const prior=s.compiles.filter(c=>c.responseReceivedAt<=r.actualAt).at(-1);
  const count=prior?.tables.length??2;
  expect=catalog[count];
  if(overlap.length){
   unclear.push(r.round);
   assert([count,overlap[0].tables.length].includes(r.count));
   expect=catalog[r.count];
  }
 }
 if(s.digests[r.digestIndex]!==expect)mismatch.push([r.round,r.worker]);
 else if(r.responseReceivedAt<end)good[k]++;
}
assert.equal(unique.size,11250);
assert(errors.some(([,,status,,ms])=>status===503&&start+ms<s.compiles[0].startedAt));
const gaps=t=>{const x=[start,...t.filter(v=>v>=start&&v<=end).sort((a,b)=>a-b),end];return Math.max(...x.slice(1).map((v,i)=>v-x[i]))};
const p99=x=>x.sort((a,b)=>a-b)[Math.ceil(.99*x.length)-1];
const probe=(rows,t,v,d)=>({n:rows.length,invalid:rows.filter(r=>r[v]!==200).length,p99:p99(rows.map(r=>r[d])),gap:gaps(rows.map(r=>r[t]))});
const overlap=(t,u)=>records.filter(r=>!r.missed&&r.actualAt<u&&r.responseReceivedAt>=t).length;
for(const [i,a] of s.seeds.entries())assert.equal(a.plannedAt,start+30000*i);
for(const [i,c] of s.compiles.entries()){
 assert.equal(c.plannedAt,start+90000*(i+1));
 assert.deepEqual(c.tables,i%2===0?["orders"]:["orders","people"]);
}
for(const rows of [s.initialControls,s.finalControls]){
 assert.deepEqual(rows.map(a=>a.name),methods);
 assert(rows.every(a=>a.status===401&&a.hidden));
}
assert.equal(s.revoke[1].issued,0);
const snapshots=s.snapshots.filter(r=>r.audit);
console.log({sent,good,httpEmpty,statuses,missed:11250-times.length,late:late.filter(x=>x>0).length,maxLate:Math.max(...late),outside,gap:gaps(times),mismatch:mismatch.length,overlapCatalog:unclear.length,errorsDuringCompile:errors.filter(x=>x[5]).length,first:errors[0]});
console.log({seeds:s.seeds.filter(r=>r.ok&&r.inserted===3000&&r.finishedAt<=end).length,seedOverlap:s.seeds.filter(r=>overlap(r.seededAt,r.finishedAt)).length,compiles:s.compiles.filter(r=>r.ok&&r.hasEvidence&&r.responseReceivedAt<=end).length,compileOverlap:s.compiles.map(c=>overlap(c.startedAt,c.responseReceivedAt)),progress:probe(s.progress,0,1,2),health:probe(s.health,0,2,3),maxLoop:Math.max(...s.health.map(r=>r[4])),snapshots:snapshots.length,writerTimeouts:snapshots.map(r=>r.audit.timeouts),budget:s.db.audit.calls});
const phases=read('soak-phase'),joined=read('soak-join');
assert.equal(Date.parse(phases.start),start);
assert.equal(Date.parse(joined.end),end);
assert.equal(s.db.security.maxSeq,s.db.audit.cursor[0].last_seq);
assert.equal(s.db.security.duplicateTerminals,0);
assert.equal(s.db.audit.orphans,0);
const missing=phases.exceptions.filter(x=>x.missing);
assert.equal(missing.length,4);
assert(missing.every(x=>x.status===200&&x.state==="delivered"&&x.events.at(-1)[0]==="response_delivered"));
const blocked=phases.exceptions.filter(x=>x.state==="failed");
assert.equal(blocked.length,statuses[403]);
assert(blocked.every(r=>r.status===200&&r.detail==="authorization_revoked_after_prepare"&&r.events.at(-1)[0]==="response_failed"));
const sum=(xs,k)=>xs.reduce((n,r)=>n+r[k],0);
assert.equal(sum(phases.groups,"n"),11250);
const ingress=joined.join.filter(r=>methods.includes(r.endpoint));
assert.equal(sum(ingress,"n"),11250);
assert.equal(sum(ingress,"unavailable"),statuses[503]);
assert.equal(sum(ingress,"missing"),missing.length);
assert.equal(sum(ingress,"same"),11250-missing.length);
assert.equal(sum(ingress,"budget"),sum(s.db.audit.calls,"budget"));
assert.equal(sum(ingress,"budget"),httpEmpty.reduce((a,b)=>a+b)+blocked.filter(x=>x.reason==="question_budget_exhausted").length);
for(const k of methods){
 for(const [status,state,prepared] of [[403,"failed",200],[503,"delivered",503],[200,"delivered",200]]){
  assert.equal(records.filter(x=>x.kind===k&&x.status===status).length,
    sum(phases.groups.filter(r=>r.tool===k&&r.state===state&&r.status===prepared),"n"));
 }
}
assert.equal(s.cleanup.shaMatchesBackup,true);
assert.equal(s.cleanup.policyVersionRestored,false);
assert(s.compiles.every((c,i)=>!i||c.healthBeforePolicyVersion===s.compiles[i-1].policyVersion));
console.log("Reconciled client totals and terminal states. Four delivered operations lack access logs.");
