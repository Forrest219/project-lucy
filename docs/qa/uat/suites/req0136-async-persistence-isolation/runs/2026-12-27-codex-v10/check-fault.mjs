import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
const read=n=>JSON.parse(readFileSync(new URL(n+".json",import.meta.url)));
const truth=x=>x.ok && x.status===200 && !x.isError && x.rowCount===1;
function three(rows) {assert(rows.length===3 && rows.every(truth));}
const m=read("manifest");
for(const arm of ["fault010","fault010c","fault010d"]) {
const base=arm==="fault010"?"":arm+"-";
const x=read(arm+"-faults02-role"),j=read(base+"fault-join");
const roles=read(arm+"-matrix02-role");
assert.equal(x.stack.image,m.image);
assert(roles.ok && roles.mcp.length===43 && roles.mcp.every(r=>r.pass) && roles.cleanup.every(r=>r.ok));
assert(x.ok && x.expiry.ok && x.faults.length===3 && x.before.processRunId===x.after.processRunId);
assert.equal(j.orphan,0);
const phases=k=>j.events.filter(z=>z.id===k).map(z=>z.phase);
const count=k=>j.logs.find(z=>z.id===k)?.n??0;
for (const [i,z] of x.faults.entries()) {
  assert.deepEqual(z.events,[["ledger_admit_failure_post","response_prepare_failure","audit_tx_abort_failure"][i]]);
  assert(z.reply.op);
  assert.equal(z.reply.status,i===2?200:503);
  if(i===2) assert(truth(z.reply)); else assert(!z.reply.ok && !z.reply.rowCount);
  assert.deepEqual(phases(z.reply.op),[
   ["received"],["received","request_admitted","response_failed"],
   ["received","request_admitted","response_prepared","response_delivered"]
  ][i]);
  assert.equal(count(z.reply.op),i===2?0:1);
  three(z.recovery);
  for(const r of z.recovery) {
    assert.equal(count(r.op),1);
    assert.equal(phases(r.op).at(-1),"response_delivered");
  }
}
const boot=read(base+"boot").filter(x=>x.run);
assert.equal(new Set(boot.map(x=>x.run)).size,2);
for(const r of boot) {
 assert.equal(r.rows.length,3);
 for(const [i,t] of r.rows.entries()) assert(t.n===501 && t.keys===501 && t.verdict===["received_only","before_prepare","prepared_unconfirmed"][i]);
}
for(const n of ["control","restart1","restart2"]) three(read(arm+"-"+n+"-streams").recovery);
const b=read(arm+"-gap01-browser");
assert(b.delete===200 && b.revoked.length===3 && b.revoked.every(r=>r.status===401 && !r.dataPresent));
assert(b.users.length>=2 && b.users.every(x=>x.foreground && x.detailVisible && x.visibleCalls && x.usageApi.status===200));
if(arm==="fault010d"){
 const w=b.windows;
 const key=x.faults[2].reply.op;
 assert(w.every(v=>v.target===key && v.status===200 && v.overridden));
 const settled=w.filter(v=>v.state==="settled");
 assert.equal(settled.length,2);
 assert.deepEqual(settled.map(v=>[v.matched,v.missing,v.metadata,v.duplicate,v.noTerminal]),[[1,1,0,0,0],[0,0,1,0,0]]);
 assert.deepEqual(b.backfill.inserted,[true]);
 assert.deepEqual(b.users.map(v=>v.role),["owner","operator","owner-restored","operator-restored"]);
 for(const [i,u] of b.users.entries()) {
  assert(u.health && !u.pending && u.errors===0);
  assert.deepEqual(u.counts.map(s=>Number(s.split(" ").at(-1))),i<2?[1,0,0,0]:[0,0,0,1]);
 }
 const after=read(base+"after-gap");
 assert.equal(after.orphan,0);
 assert.equal(after.logs.find(v=>v.id===key).n,1);
 assert(m.clones[arm].load.every(l=>l[0]<=10));
}
console.log(arm,"verified. Gap and restoration asserted only for fault010d");
}
