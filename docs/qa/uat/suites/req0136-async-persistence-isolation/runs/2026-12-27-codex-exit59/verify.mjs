// Run with Node 22+ from the evidence directory. No network or database access.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = name => JSON.parse(readFileSync(new URL(name+'.json', import.meta.url)));
const {events, trials, agent, early}=read('cancel');
assert.equal(events.length,400);
assert.deepEqual(events.filter(e=>e[3]===null).map(e=>e[0]),Array.from({length:59},(_,i)=>301+i));
assert(early.length===5 && early.every(x=>x.serverClosedAfterAbort && x.readError==='AbortError'));
for(const [mode,expected] of [['raw-gc',59],['split37',37],['retained-pin',59],['retained-strong',0],['raw-plain',0],['direct-gc',0],['v24',0]]) {
  const x=trials[mode].at(-1);
  assert.equal(x.node,mode==='v24'?'v24.14.1':'v22.20.0');
  assert.equal(x.count,200);
  assert.equal(x.live,expected);
  assert.equal(x.closed,200-expected);
  assert.equal(x.done,expected===0);
  assert.deepEqual(x.remaining,Array.from({length:expected},(_,i)=>101+i));
  if(!expected)assert.deepEqual(x.waves,[100,mode==='direct-gc'?41:100]);
}
for(const [probe,out] of [trials.timing,agent]){
  assert(probe.pending===41 && out.closed===141 && out.live===59 && !out.done);
}
assert.equal(trials['retained-pin'][0].listener,'0'.repeat(59)+'1'.repeat(41));
assert.equal(trials['retained-strong'][0].listener,'1'.repeat(100));
console.log('Cancellation counterexamples and controls verified.');
const {runs, hashes, snapshot} = read('matrix');
function replay(events) {
  const live = new Map(), count=[0,0,0,0], bytes=[0,0,0,0], peak=[0,0,0,0];
  for (const [seq,p,amount,b,c] of events) {
    if (amount > 0) {
      assert(!live.has(seq));
      live.set(seq,[p,amount]); count[p]++;
    } else {
      assert.deepEqual(live.get(seq),[p,-amount]);
      live.delete(seq); count[p]--;
    }
    bytes[p] += amount;
    assert.equal(bytes[p],b); assert.equal(count[p],c);
    assert(c>=0 && c<=[512,512,64,64][p]);
    assert(b>=0 && b<=[896,32,8,4][p]*1048576);
    peak[p]=Math.max(peak[p],b);
  }
  assert.equal(live.size,0);return peak;
}
for (const [name,x] of Object.entries(runs)) {
  assert.equal(x.snapshot,snapshot);
  assert.equal(x.sha,hashes[x.mode]);
  assert(x.down && x.revoked);
  assert.equal(x.loadOk,Math.max(...x.load)<=10);
  if(x.pool){
    const events=read(name);
    const peak=replay(events);
    assert.equal(peak[0],x.pool.peak['audit.ordinary']);
    const corrupt=structuredClone(events);
    corrupt.find(z=>z[2]<0)[2]--;
    assert.throws(()=>replay(corrupt),assert.AssertionError);
    assert.throws(()=>replay(events.slice(1)),assert.AssertionError);
    assert(x.maxBatch<=16 && x.maxBatchBytes<=1048576);
  }
  console.log(name,x.loadOk?'within load':'diagnostic',x.stats.initialized,x.stats.deleted,x.sseVerified,x.queueP99);
}
function complete(x){
  const s=x.stats;
  assert(x.continuous && s.initialized===100 && s.deleted===100 && s.sessions===100);
  assert.deepEqual(s.initStatuses,{200:100});
  assert.deepEqual(s.notifyStatuses,{202:100});
  assert.equal(s.waves.length,2);
  for(const w of s.waves){
    for(const k of ['attempted','arrived','open','aborted','serverClosed'])assert.equal(w[k],100);
    assert.equal(w.premature,0);
    assert.deepEqual(w.statuses,{200:100});
  }
  assert.deepEqual(x.recovery,[true,true,true]);
  assert(x.total===503 && x.duplicate===0 && !x.why);
  assert.deepEqual(x.rows,{n:200,failed:200,matched:200,closed:200});
  assert.deepEqual(x.coverage.map(z=>[z.tool,z.n,z.uniq]).sort(),[
    ['initialize',100,100],['DELETE',100,100],['GET',200,200],['notifications/initialized',100,100]].sort());
  if(!x.pool)return;
  assert(x.joined.length===200 && x.sseVerified===200 && x.holds.length===503);
  for(const row of x.joined)assert.deepEqual(row,[1,1,2,3,4,5]);
  assert(x.logs===503 && !x.late && !x.pool.denied.length);
  assert.deepEqual(x.errors,{});
  assert.deepEqual(x.pool.timeouts,{});
}
for(const [name,x] of Object.entries(runs)){
  if(x.pool){
    assert.equal(x.logBatches.length,x.dispatches);
    assert.equal(x.logBatches.reduce((s,[n])=>s+n,0),x.logs);
    const q=x.queuesUs.toSorted((a,b)=>a-b);
    assert.equal(q[Math.ceil(q.length*.99)-1]/1000,x.queueP99);
    assert.equal(x.holds.filter(r=>r[4]<0).length,x.pool.denied.length);
    for(const [,method,request,start,end,intent,audit,security,bytes] of x.holds){
      assert(request<=start && start<=Math.abs(end));
      if(end>0) {
        assert(end<=intent && intent<=audit && intent<=security);
        assert.equal(bytes,method==='GET'?262144:8388608);
      }else assert(bytes===0 && !audit && !intent);
    }
    if(x.stats.initialized===100){
      const carry=Array.from({length:10},(_,i)=>x.holds.slice(0,20*i).filter(r=>r[6]>x.holds[20*i][2]).length);
      console.log(name,'setup carry',carry.join(','));
    }
  }
  if(x.pool && x.loadOk && x.stats.initialized===100){
    complete(x);
    assert.equal(x.pending,0);
    assert.equal(x.join.length,200);
    assert.equal(new Set(x.join.map(row=>row[2])).size,200);
    for(const [wave,slot,n,header,abort,signal,end,error,fired,listeners,close,sec,audit,matched] of x.join){
      assert(wave===1||wave===2);
      assert(slot>=0 && slot<100 && n>100*wave+100 && n<=100*wave+200);
      assert(header>0 && header<=abort && abort<=signal && signal<=end);
      assert(error==='AbortError' && fired && listeners>=2);
      assert(close>0 && sec>0 && audit>0 && matched===1);
    }
  }
}
for(const name of ['cap11x1','cap11y1','cap11lagx1','cap11lagy1']){
  const x=runs[name];
  assert(x.loadOk && x.runtime==='v24.14.1 7.24.4' && x.continuous);
  if(x.mode==='slow') {
    const f=x.first;
    assert.equal(f.n,143);
    assert.equal(f.status,503);
    assert.equal(f.domain,'audit');
    assert.equal(f.before.audit.count,112);
    assert.equal(f.before.audit.bytes + f.need.audit - f.before.audit.maxBytes,4357);
    const seq=f.rollback[0][1];
    assert.deepEqual(f.rollback,[['pool_take',seq,'security.ordinary',262144],
                                 ['pool_release',seq,'security.ordinary',262144]]);
    assert.equal(x.pool.denied.length,78);
    assert.equal(x.stats.waves.length,0);
    assert.deepEqual(x.recovery,[false,false,false]);
  }else complete(x);
}
for(const [k,x] of Object.entries(runs)){
  assert.equal(x.runtime,'v24.14.1 7.24.4');
  if(k.includes('lag'))assert(x.logBatches.every(b=>b[1]>=16));
}
assert(runs.cap11y1.queueP99<runs.cap11x1.queueP99);
assert(runs.cap11y1.pool.peak['audit.ordinary']<runs.cap11x1.pool.peak['audit.ordinary']);
for(const suffix of ['1','3']){
  const x=runs['cap11x'+suffix],y=runs['cap11y'+suffix];
  const fault=runs['cap11lagx'+suffix],trial=runs['cap11lagy'+suffix];
  assert([x,y,trial,fault].every(t=>t.loadOk && t.continuous));
  assert.equal(fault.stats.waves.length,0);
  assert(fault.pool.denied.length>0 && fault.first.status===503);
  assert(y.queueP99<x.queueP99 && y.dispatches<x.dispatches);
  assert(y.pool.peak['audit.ordinary']<x.pool.peak['audit.ordinary']);
  for (const a of [x,y,trial])complete(a);
}
for(const k of ['cap11lagx1','cap11lagx2','cap11lagx3']){
  const {first:f}=runs[k];
  assert.equal(f.before.audit.bytes+f.need.audit-f.before.audit.maxBytes,4357);
  assert(f.domain==='audit' && f.status===503 && f.rollback.length===2);
  const [taken,returned]=f.rollback;
  assert(taken[0]==='pool_take' && taken[2]==='security.ordinary');
  assert.deepEqual(returned,['pool_release',...taken.slice(1)]);
}
assert(!runs.cap11y2.loadOk && !runs.cap11lagy2.loadOk);
for(const k of ['cap11barex','cap11barey']){
  assert(runs[k].loadOk && runs[k].pending===0 && !runs[k].pool);
  complete(runs[k]);
}
assert.equal(Object.keys(runs).length,14);
console.log('Paired evidence checked. No release or suite verdict.');
