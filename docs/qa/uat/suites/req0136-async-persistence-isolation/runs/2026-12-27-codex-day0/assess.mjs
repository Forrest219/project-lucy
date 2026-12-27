// Strict check of the three short lock windows. Never issues an entire AP verdict.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=k=>JSON.parse(readFileSync(new URL(k+".json",import.meta.url)));
const data=read("candidate05b-clean02");
const truth=r=>r.ok && r.status===200 && !r.isError && r.rowCount===1;
function check(d) {
  assert.equal(d.stack.image,read("manifest").image);
  assert.equal(d.r0,"PASS");
  assert(!d.load.overBudget);
  assert.equal(d.arms.length,3);
  for(const [i,r] of d.arms.entries()){
    assert.equal(r.file,["idle","security","audit"][i]);
    assert(!r.loadStart.overBudget && !r.loadEnd.overBudget);
    assert(r.finished-r.started>=1548);
    assert.equal(r.samplerCode,0);
    assert.equal(r.probe_end.pending,0);
    assert(r.probe_end.endedAtMs-r.probe_start.startedAtMs>=60000);
    assert(r.before.processRunId && r.before.processRunId===d.arms[0].before.processRunId);
    assert.equal(r.after.processRunId,r.before.processRunId);
    assert(r.replies.length===6 && r.replies.every(truth));
    assert(r.recovery.length===3 && r.recovery.every(truth));
    for(const endpoint of ["host/api/livez","host/api/readyz","host/api/version","loopback/livez","loopback/liveness-progress"]){
      const rows=r.probes[endpoint];
      assert(rows && rows.length);
      if(endpoint.startsWith("loopback/"))assert.equal(rows.length,r.probe_end.ticks);
      const ms=rows.map(([,status,time,ok])=>{
        assert(status===200 && ok && Number.isFinite(time) && time>=0);
        return time;
      }).sort((a,b)=>a-b);
      assert(ms[Math.ceil(ms.length*.99)-1]<150);
    }
  }
}
check(data);
for(const change of [
 x=>x.stack.image="wrong",x=>x.arms[0].probes["loopback/livez"].pop(),
 x=>x.arms[2].probes["host/api/readyz"][2][1]=503,
 x=>x.arms[1].after.processRunId="unexpected",
 x=>x.arms[2].recovery[0].rowCount=0,x=>x.arms.pop()]){
  const copy=structuredClone(data);
  change(copy);
  assert.throws(()=>check(copy),assert.AssertionError);
}
const sentinel=read("gate-b").summary;
assert.equal(sentinel.verdict,"PASS");
assert(sentinel.continuityVerified && sentinel.metrics.maxObservedEventLoopMs<=1000);
const continuity=read("continuity");
assert.equal(continuity.before.processRunId,data.arms[0].before.processRunId);
assert.equal(continuity.after.processRunId,continuity.before.processRunId);
assert.equal(continuity.result.violations.length,0);
console.log("Three short windows and six negative controls checked. Partial evidence only.");
