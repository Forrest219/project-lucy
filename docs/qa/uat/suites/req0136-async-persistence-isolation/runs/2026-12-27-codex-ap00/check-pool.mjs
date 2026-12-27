import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
const read=n=>JSON.parse(readFileSync(new URL(n+".json",import.meta.url)));
const x=read("pool"),m=read("manifest");
assert(x.down && x.continuous && x.image===m.image && x.snapshot===m.clones.liveap00.sha256);
assert(x.observed===x.observer && x.revoked===1 && x.load.length===2 && Math.max(...x.load)<=10);
assert(x.denied.length===0 && Object.keys(x.timeouts).length===0 && x.recovery.length===3 && x.recovery.every(Boolean));
assert(x.stats.initialized===100 && x.stats.deleted===100 && x.stats.waves.length===2 && x.stats.waves.every(w=>w.serverClosed===100 && w.aborted===100));
assert.equal(x.holds.length,503);
for(const [i,h] of x.holds.entries()){
 const [id,method,start,reserve,ok,release,audit,security,bytes]=h;
 assert(id===i+1 && start<=reserve && reserve<=ok && ok<=release && release<=audit && release<=security && bytes>0);
}
function check(events){
 const active=new Map(),bytes=[0,0,0,0],items=[0,0,0,0],peak=[0,0,0,0];
 for(const [seq,p,b,left,count] of events){
   if(b>0){assert(!active.has(seq)); active.set(seq,[p,b]);items[p]++;}
   else {assert.deepEqual(active.get(seq),[p,-b]);active.delete(seq);items[p]--;}
   bytes[p]+=b;
   assert.equal(bytes[p],left);assert.equal(items[p],count);
   assert(left>=0 && left<=[896,32,8,4][p]*1048576 && count>=0 && count<=(p<2?512:64));
   peak[p]=Math.max(peak[p],left);
 }
 assert.equal(active.size,0);
 assert.deepEqual(bytes,[0,0,0,0]);assert.deepEqual(items,[0,0,0,0]);
 assert.deepEqual(peak,["audit.ordinary","security.ordinary","audit.rescue","security.rescue"].map(k=>x.peak[k]));
}
check(x.events);
const bad=structuredClone(x.events);
bad.find(r=>r[2]<0)[2]--;
assert.throws(()=>check(bad));
assert.throws(()=>check(x.events.slice(1)));
console.log("Balanced",x.events.length/2,"allocations across",x.holds.length,"requests");
