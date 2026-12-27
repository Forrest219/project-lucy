// Offline review of a frozen prototype comparison. This does not grant a UAT verdict.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = f => JSON.parse(readFileSync(new URL(f+'.json',import.meta.url)));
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
const full=read('storage');
for (const [name,rows] of Object.entries(full)){
  assert(rows.some(r=>r.full && r.remaining===0));
  const failed=rows.filter(r=>r.phase==='full');
  assert.equal(failed.length,12);
  assert.equal(rows.filter(r=>r.phase==='recovery'&&r.security==='written'&&r.audit==='written').length,3);
  if(name==='empty') assert(failed.every(r=>r.security==='writer_start_failed'));
  else assert(failed.every(r=>r.security==='SECURITY_STORE_UNAVAILABLE'));
  if(name==='newdb'||name==='warm'){
    const probes=rows.slice(rows.findIndex(r=>r.full)+1);
    const n=probes.filter(r=>r.probe==='open_failed').length;
    const m=probes.filter(r=>r.probe==='uncertain').length;
    assert.deepEqual([n,m],name==='warm'?[0,12]:[12,0]);
    assert(failed.every(r=>name==='warm'?r.path==='rejected'&&r.uncertain===true:r.path==='resolved'&&r.uncertain===undefined));
  }
}

for(const name of ['reopen','recovernew','warm','marked']) {
  const rows=full[name], cold=['reopen','recovernew'].includes(name);
  const window=rows.slice(rows.findIndex(r=>r.full)+1).filter(r=>r.phase==='full'||r.probe && !r.ok);
  const failures=window.filter(r=>r.phase==='full');
  assert.equal(window.filter(r=>r.probe==='open_failed').length,cold?12:0);
  assert.equal(window.filter(r=>r.probe==='uncertain' && r.kind==='commit').length,cold?0:12);
  assert.equal(window.filter(r=>r.probe==='append_returned' && r.reason==='io_error').length,cold?0:12);
  assert(failures.every(r=>cold?r.path==='resolved' && r.innerReason==='io_error' && !('uncertain' in r):r.uncertain===true));
  if(name==='reopen') assert(failures.every(r=>r.audit==='SQLITE_IOERR_SHMSIZE'));
  assert(rows.some(r=>r.kind==='security' && r.count===4 && r.integrity==='ok'));
  assert(rows.some(r=>r.kind==='audit' && r.integrity==='ok'));
  assert(rows.some(r=>r.initial===59 && r.after===60 && r.admitKeys===1 && r.actions.toSorted().join()==='allow,stop'));
}
assert.equal(full.recovernew.filter(r=>r.phase==='newRecovery' && r.security==='written' && r.audit==='written').length,3);
assert(full.recovernew.some(r=>r.newCount===3 && r.integrityNew==='ok'));
assert(full.original.filter(r=>r.phase==='full').every(r=>!('uncertain' in r)));
const tx=read('transactions');
for(const key of ['base','trial']){
  const [quota,w]=tx[key], trial=key==='trial';
  assert.equal(quota.priorityReads,12);
  assert(quota.ordinaryAfter>=0 && quota.ordinaryAfter<=8);
  assert.equal(quota.large.reduce((a,b)=>a+b.size,0),4);
  for(const b of [...quota.large,...w.first,...w.other]) {
    assert(b.size===b.unique && b.size<=16 && b.bytes<=1048576);
  }
  assert.equal(w.first.length,trial?2:17);
  if(trial)assert(w.first[0].size===16 && w.first[0].msLeft<=1000 && w.first[1].size===1);
  assert(w.matched===16 && w.isolated===1 && w.singletons===5 && w.recovery && w.frozen===0);
  assert.deepEqual(w.same,['fulfilled','rejected','fulfilled']);
  assert.equal(w.stored,trial?0:2);
  assert.deepEqual(w.rb,trial?Array(3).fill('rejected'):w.same);
}
assert(tx.lost[0].rejected.every(([s])=>s==='fulfilled')); // Invalid injection, no evidence of the target commit.
for(const key of ['exact','mismatch']){
  const [t]=tx[key], left=Number(key==='mismatch');
  assert(t.hit && t.recovery && t.initial===3 && t.final===left && t.warnings===left);
  assert.deepEqual(t.rejected,Array(3).fill(['rejected','audit_commit_uncertain',true]));
  assert.deepEqual(t.rows,{n:3,distinctN:3});
  assert.deepEqual(t.counts,{'audit.log':1,'audit.confirmLog':3});
  if(left) assert.equal(t.block,'writer_unconfirmed');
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
  if(['cap11raw2','cap11proto','cap11b1','cap11b2'].includes(name)){
    assert(x.loadOk);
    complete(x);
  }
  if(x.mode==='trial' && x.loadOk)complete(x);
}
assert(runs.cap11a1.pool.denied.length>0 && runs.cap11lag.pool.denied.length>0);
const stop=read('interrupted');
assert.equal(stop.client,'INTERRUPTED');
assert(stop.snapshot===snapshot && stop.sha===hashes.slowtrial && stop.revoked && stop.down);
assert(Math.min(...stop.load)>10);
for(const s of stop.beforeStop) {
  assert(s.untilMs>100000 && s.heads.length===400);
  assert.equal(s.heads.filter(([,method,,status])=>method==='GET' && status===200).length,200);
  assert.equal(s.heads.filter(([,method])=>method==='DELETE').length,0);
  assert.equal(s.outstanding.length,118);
  for(const [pool,b] of [['audit.ordinary',262144],['security.ordinary',65536]]){
    const ns=s.outstanding.filter(([,,p,amount])=>pool===p && b===amount).map(([,n])=>n);
    assert.deepEqual(ns,Array.from({length:59},(_,i)=>301+i));
  }
  assert.deepEqual(s.timeouts.map(([k])=>k),['audit.rebuild','projection.slice']);
}
assert.deepEqual(stop.beforeStop[0].outstanding,stop.beforeStop[1].outstanding);
assert.deepEqual(stop.afterStop.rows,{n:200,failed:200,matched:200,closed:200});
assert(stop.afterStop.total===400 && stop.afterStop.duplicate===0 && stop.afterStop.quickCheck==='ok');
assert(stop.loopback.length===5 && stop.loopback.every(x=>x.done && x.closed===200 && x.live===0));
console.log('Evidence checked. Historical failures retained. No suite verdict.');
