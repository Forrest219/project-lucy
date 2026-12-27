import {test} from "node:test";
import {spawnSync} from "node:child_process";
import {mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {strict as assert} from "node:assert";
import {createHash} from "node:crypto";
import {decompose,matchAudit,matchKtx,queries,serverParts} from "./mip-stage-tail.mjs";

const key=n=>createHash("sha256").update(String(n)).digest("hex");
const origin=Date.parse("2026-12-27T05:00:00Z");
function row(start=0,delay=100){
  const names=["initialize","notifications/initialized","tools/list","lucy_catalog","lucy_begin_question","lucy_query"];
  const mcpCalls=names.map((name,i)=>{
    const notification=i===1,dt=i===5?delay:10;
    return {method:i>=3?"tools/call":name,tool:i>=3?name:null,notification,rttMeasured:!notification,
      mcpClientRttMs:notification?null:dt,httpStatus:notification?202:200,
      startedAtMs:start+i*10,endedAtMs:start+i*10+dt,rpcRequestId:"local-only",result:"private"};
  });
  return {scenarioId:"JOIN_WARM",expectedOutcome:"allow",questionStartedAt:start,mcpJourneyMs:delay+55,
    startedAtUtc:new Date(origin+start+delay+55).toISOString(),mcpCalls};
}
function audit(ts=150,ms=100){
  return {ts:origin+ts,key:key(5),tool:"lucy_query",ms,diagMs:ms,attempts:1,
    ingressMs:30,upstreamMs:ms-15,firstByteMs:1,spans:[
      {stage:"admission",offsetMs:0,ms},
      {stage:"upstream_call",offsetMs:10,ms:1},
      {stage:"response_serialize",offsetMs:ms-3,ms:1}
    ]};
}

test("unmeasured notification is wall time only, missing server timing remains null",()=>{
  const r=row();
  const {timing}=decompose(r);
  assert.equal(timing.clientGapMs,5);
  assert.equal(timing.queryRttMs,100);
  assert.equal(timing.nonQueryMs,55);
  assert.equal(timing.notifyElapsedMs,10);
  assert.equal(timing.queryServerMs,null);
  assert.equal(timing.querySignedGapMs,null);
  assert.equal(queries([r])[0].key,key(5));
  assert(!JSON.stringify(decompose(r)).includes("private"));
});
test("fail closed on overlapping calls, truncated journey, stage swaps and invented RTT",()=>{
  for(const mutate of [
    r=>{r.mcpCalls[1].mcpClientRttMs=10;},r=>{r.mcpCalls[5].startedAtMs--;},
    r=>{r.mcpJourneyMs=10;},r=>{r.mcpCalls[0].httpStatus=401;},
    r=>{r.mcpCalls[3].tool="lucy_begin_question";},r=>{r.mcpCalls.pop();}
  ]){
    const r=row(); mutate(r); assert.throws(()=>decompose(r));
  }
});
test("two pre-run observations can be excluded only outside both the RPC set and time window",()=>{
  const a=[{...audit(-300),key:key(30)},{...audit(-200),key:key(31)},audit()];
  const {matched,coverage}=matchAudit([row()],a);
  assert.equal(matched.size,1);
  assert.equal(coverage.skippedPreRun,2);
  assert.throws(()=>matchAudit([row()],a.slice(1)));
  assert.throws(()=>matchAudit([row()],[a[0],{...a[1],ts:origin},a[2]]));
  assert.throws(()=>matchAudit([row()],[a[0],{...a[1],key:key(5)},a[2]]));
});
test("overlapping calls correlate by completion, not start; signed residual remains negative",()=>{
  const slow=row(0,400),fast=row(10,100);
  const a=audit(161,101),b=audit(450,400);
  const {matched,coverage}=matchAudit([slow,fast],[a,b]);
  assert.equal(coverage.negativeGapCount,1);
  assert.equal(matched.get(fast.mcpCalls.at(-1)),a);
  assert.equal(decompose(fast,matched).timing.querySignedGapMs,-1);
  assert.throws(()=>matchAudit([slow,fast],[b,a]));
});
test("reject ambiguous nearest endpoint, stale clocks, ID mismatch, missing and extra attempts",()=>{
  assert.throws(()=>matchAudit([row(),row(60)],[audit(180),audit(210)]));
  for(const a of [audit(251),{...audit(),key:key(6)},{...audit(),diagMs:0},
    {...audit(),attempts:2},{...audit(),spans:[]},{...audit(),spans:[{stage:"private",ms:100}]}]){
    assert.throws(()=>matchAudit([row()],[a]));
  }
  assert.throws(()=>matchAudit([row()],[]));
});
test("read-through-body and response headers have distinct clocks and ingress predates trace",()=>{
  const p=serverParts(audit());
  assert.equal(p.toHeadersMs,1);
  assert.equal(p.afterHeadersMs,86);
  assert.equal(p.upstreamMs,85);
  assert.equal(p.dispatchRemainderMs,2);
  assert.equal(p.beforeUpstreamMs+p.toHeadersMs+p.afterHeadersMs+p.serializeToFinishMs,100);
  assert.equal(serverParts({...audit(),spans:[]}),null);
  assert.throws(()=>serverParts({...audit(),upstreamMs:120}));
  assert.throws(()=>serverParts({...audit(),firstByteMs:90}));
  assert.throws(()=>serverParts({...audit(),spans:[...audit().spans,audit().spans[1]]}));
});

test("KTX completion must be within the actual span window with no competing event",()=>{
  const r=row(),a=audit(),event={time:origin+145,durationMs:84.5};
  const {matched}=matchAudit([r],[a]);
  const k=matchKtx([a],[{time:origin+149,durationMs:2},event]);
  assert.equal(k.coverage.matched,1);
  assert.equal(decompose(r,matched,k.matched).timing.upstreamMinusHandlerMs,.5);
  const missing=matchKtx([a],[{time:origin+148,durationMs:1}]);
  assert.equal(missing.coverage.missing,1);
  assert.equal(decompose(r,matched,missing.matched).timing.handlerMs,null);
  assert.equal(missing.coverage.handlerMs,null);
  assert.equal(matchKtx([a],[event,event]).coverage.ambiguous,1);
  assert.equal(matchKtx([a,audit(151)],[event]).coverage.ambiguous,2);
  assert.equal(matchKtx([a],[{...event,durationMs:99}]).coverage.inconsistent,1);
  assert.throws(()=>matchKtx([a],[{...event,durationMs:-1}]));
});

test("malformed source cannot leak input through child-process failures",t=>{
  const dir=mkdtempSync(join(tmpdir(),"mip-tail-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  writeFileSync(join(dir,"attempts.ndjson"),"sensitive-synthetic-input");
  for(const f of ["runner.json","sentinel.json"])writeFileSync(join(dir,f),"{}");
  const cli=fileURLToPath(new URL("./mip-stage-tail.mjs",import.meta.url));
  const run=spawnSync(process.execPath,[cli,dir,dir],{encoding:"utf8"});
  assert.equal(run.status,2);
  assert.equal(run.stdout,"");
  assert.equal(JSON.parse(run.stderr).status,"BLOCKED");
  assert(!run.stderr.includes("sensitive-synthetic-input")&&!run.stderr.includes(dir));
});

test("partial mode separates server-only evidence and never widens the clock window",()=>{
  const slow=row(),fast=row(500);
  const auditRows=[audit(251),audit(650)];
  assert.throws(()=>matchAudit([slow,fast],auditRows));
  const {server,matched,coverage}=matchAudit([slow,fast],auditRows,{partial:true});
  assert.equal(server.length,2);
  assert.equal(coverage.linked,1);
  assert.equal(coverage.unlinked[0].endSkewMs,101);
  assert.equal(decompose(slow,matched).timing.queryServerMs,null);
  assert.equal(decompose(fast,matched).timing.queryServerMs,100);
  assert.throws(()=>matchAudit([slow,fast],[audit(251),{...audit(650),key:key(7)}],{partial:true}));
  assert.throws(()=>matchAudit([row(),row(60)],[audit(180),audit(210)],{partial:true}));
});
