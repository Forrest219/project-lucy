// Offline companion to mip-control. Input may contain tool payloads. Output is
// restricted to run fingerprints, scenario names, counts and timings.
import {strict as assert} from "node:assert";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";

const targets=["JOIN_WARM","DENIAL_OPS_SUPERSTORE_WARM__legal_control__QB-BIZ-01"];
const fields=new Map([
  ["initialize","initRttMs"],["notifications/initialized","notifyElapsedMs"],
  ["tools/list","listRttMs"],["lucy_catalog","catalogRttMs"],
  ["lucy_begin_question","beginRttMs"],["lucy_query","queryRttMs"]
]);
// The span tree may contain nested and parallel stages. Never sum across stages.
const stages=new Set(("admission ledger_received role_resolve envelope session_guard arg_validate acl "+
  "caliber source_gate budget catalog_resolve skills_load instructions_build upstream_handshake "+
  "upstream_call session_recover local_handler response_serialize").split(" "));
const sha=x=>createHash("sha256").update(x).digest("hex");
const round=x=>Number.isFinite(x)?Math.round(x*1000)/1000:null;
const rank=(sorted,q)=>sorted[Math.ceil(sorted.length*q)-1];
const stats=xs=>{
  if(!xs.length||!xs.every(Number.isFinite))return null;
  const s=xs.toSorted((a,b)=>a-b);
  return {p50:round(rank(s,.5)),p95:round(rank(s,.95)),max:round(s.at(-1))};
};
const nonnegative=x=>Number.isFinite(x)&&x>=0;

// The compatibility client constructs a new UUID *after* each response. The
// transmitted JSON-RPC counter begins at 1 for every attempt and notifications
// do not consume an id. Reconstruct only its hash. Do not join by UUID.
export function queries(rows){
  const result=[];
  for(const r of rows){
    let seq=0;
    for(const c of r.mcpCalls){
      if(!c.notification)seq++;
      if(c.tool==="lucy_query")result.push({call:c,key:sha(String(seq))});
    }
  }
  return result.sort((a,b)=>a.call.endedAtMs-b.call.endedAtMs);
}

export function matchAudit(rows,audit,{partial=false}={}){
  const client=queries(rows);
  const all=audit.filter(a=>a.tool==="lucy_query");
  // The runner materializes a row after its journey (after both journeys for a
  // denial/control pair). Estimate the epoch from successful allow rows only.
  const origins=rows.filter(r=>r.expectedOutcome==="allow")
    .map(r=>Date.parse(r.startedAtUtc)-r.questionStartedAt-r.mcpJourneyMs).sort((a,b)=>a-b);
  const origin=rank(origins,.5);
  assert(Number.isFinite(origin)&&client.length);
  const first=origin+Math.min(...rows.map(r=>r.questionStartedAt));
  const prefix=all.length-client.length;
  const bound=100;
  assert(prefix===0||prefix===2);
  const keys=new Set(client.map(c=>c.key));
  for(const [i,a] of all.entries()){
    assert(Number.isSafeInteger(a.ts)&&Number.isSafeInteger(a.ms)&&a.ms>=0);
    assert(i===0||a.ts>all[i-1].ts);
    if(i<prefix)assert(a.ts<first-bound&&/^[0-9a-f]{64}$/.test(a.key)&&!keys.has(a.key));
  }
  const server=all.slice(prefix);
  const matched=new Map(),endSkew=[],signedGap=[],unlinked=[];
  const distance=(c,a)=>Math.abs(c.endedAtMs+origin-a.ts);
  for(const [i,{call:c,key}] of client.entries()){
    const a=server[i];
    assert(a.key===key&&a.diagMs===a.ms&&a.attempts===1);
    assert(Array.isArray(a.spans)&&a.spans.every(s=>stages.has(s.stage)&&nonnegative(s.ms)));
    const roots=a.spans.filter(s=>s.stage==="admission");
    assert(roots.length===1&&roots[0].ms===a.ms&&roots[0].offsetMs===0);
    const d=distance(c,a);
    // Independently verify both directions. Never exchange two records to make
    // an apparently cleaner fit. Repeated IDs are expected across sessions.
    assert(server.every((b,j)=>i===j||d<distance(c,b)));
    assert(client.every(({call:b},j)=>i===j||d<distance(b,a)));
    if(d>bound||a.ts-a.ms<origin+c.startedAtMs-bound){
      assert(partial);
      const row=rows.find(r=>r.mcpCalls.includes(c));
      unlinked.push({queryEndOrder:i+1,scenarioId:row.scenarioId,
        sample:rows.filter(r=>r.scenarioId===row.scenarioId).indexOf(row)+1,
        forwarded:a.upstreamMs!=null,endSkewMs:round(d)});
      continue;
    }
    endSkew.push(d);
    signedGap.push(c.mcpClientRttMs-a.ms);
    matched.set(c,a);
  }
  assert(matched.size);
  return {matched,server,coverage:{queries:client.length,skippedPreRun:prefix,linked:matched.size,unlinked,
    singleAttemptWithTrace:server.length,clockBoundMs:bound,
    maxEndSkewMs:round(Math.max(...endSkew)),negativeGapCount:signedGap.filter(v=>v<0).length,
    minimumSignedGapMs:round(Math.min(...signedGap)),method:"wire counter + end order + unique mutual nearest end"}};
}

// The upstream_call span ends at response headers. Body read is outside it.
// A second, independent timer runs until readUpstreamBody has returned.
export function serverParts(record){
  const {ms,spans,ingressMs,upstreamMs,firstByteMs}=record;
  const pick=name=>spans.filter(s=>s.stage===name);
  if(!pick("upstream_call").length)return null;
  assert(pick("upstream_call").length===1&&pick("response_serialize").length===1);
  const [up]=pick("upstream_call"),[out]=pick("response_serialize");
  assert(spans.every(s=>nonnegative(s.offsetMs)&&s.offsetMs+s.ms<=ms));
  const afterHeadersMs=out.offsetMs-up.offsetMs-up.ms;
  assert(afterHeadersMs>=0);
  const parts={beforeUpstreamMs:up.offsetMs,toHeadersMs:up.ms,afterHeadersMs,
    serializeToFinishMs:ms-out.offsetMs,ingressMs:null,firstByteMs:null,upstreamMs:null,dispatchRemainderMs:null};
  if(ingressMs!=null||upstreamMs!=null||firstByteMs!=null){
    assert(nonnegative(ingressMs)&&nonnegative(upstreamMs));
    assert(firstByteMs==null||nonnegative(firstByteMs)&&firstByteMs<=upstreamMs);
    // ingressMonoMs predates the root trace. Only use the span's own
    // offset to anchor dispatch. Remaining time includes dispatch setup.
    const dispatchRemainderMs=out.offsetMs-up.offsetMs-upstreamMs;
    assert(dispatchRemainderMs>=-2); // independently rounded monotonic durations
    Object.assign(parts,{ingressMs,firstByteMs:firstByteMs??null,upstreamMs,dispatchRemainderMs});
  }
  return parts;
}

// KTX tool.end is a wall-clock event from the same container. Require its
// actual completion to be inside the dispatch-to-serialization window. No
// search for the "closest duration" when the evidence is ambiguous.
export function matchKtx(records,events){
  assert(events.every(e=>Number.isSafeInteger(e.time)&&nonnegative(e.durationMs)));
  const windows=records.flatMap(r=>{
    const parts=serverParts(r);
    if(!parts||parts.upstreamMs===null)return [];
    const root=r.ts-r.ms;
    return [{record:r,from:root+parts.beforeUpstreamMs,to:r.ts-parts.serializeToFinishMs}];
  });
  const within=(e,w)=>e.time>=w.from&&e.time<=w.to;
  const matched=new Map();
  let ambiguous=0,missing=0,inconsistent=0;
  for(const w of windows){
    const hits=events.filter(e=>within(e,w));
    if(!hits.length){missing++;continue;}
    const e=hits[0];
    if(hits.length!==1||windows.filter(t=>within(e,t)).length!==1){ambiguous++;continue;}
    // Start is derived from integer wall milliseconds minus a fractional
    // monotonic duration. Allow two rounding units only for this derived start.
    if(e.time-e.durationMs<w.from-2||e.durationMs>w.record.upstreamMs+1){inconsistent++;continue;}
    matched.set(w.record,e);
  }
  return {matched,coverage:{eligible:windows.length,matched:matched.size,ambiguous,missing,inconsistent,
    handlerMs:stats([...matched.values()].map(e=>e.durationMs)),
    upstreamMinusHandlerMs:stats([...matched].map(([r,e])=>r.upstreamMs-e.durationMs))}};
}

export function decompose(row,matched=null,ktx=null){
  const {mcpJourneyMs,questionStartedAt,mcpCalls:calls}=row;
  assert(nonnegative(mcpJourneyMs)&&nonnegative(questionStartedAt));
  let end=questionStartedAt;
  const times=Object.fromEntries([...fields.values()].map(f=>[f,0]));
  let server=0;
  const parts=[];
  let complete=true;
  const spanMs={};
  for(const c of calls){
    assert(c.startedAtMs>=end&&c.endedAtMs>=c.startedAtMs);
    end=c.endedAtMs;
    const k=c.method==="tools/call"?c.tool:c.method;
    const dt=end-c.startedAtMs;
    const notify=k==="notifications/initialized";
    assert(fields.has(k)&&c.notification===notify&&c.rttMeasured===!notify);
    assert(c.httpStatus===(notify?202:200));
    assert(c.mcpClientRttMs===(notify?null:dt));
    times[fields.get(k)]+=dt;
    if(k==="lucy_query"&&matched){
      const a=matched.get(c);
      if(!a){complete=false;continue;}
      server+=a.ms;
      const part=serverParts(a);
      if(part&&ktx){
        const event=ktx.get(a);
        part.handlerMs=event?.durationMs??null;
        part.upstreamMinusHandlerMs=event?a.upstreamMs-event.durationMs:null;
      }
      parts.push(part);
      for(const s of a.spans)spanMs[s.stage]=(spanMs[s.stage]??0)+s.ms;
    }
  }
  assert(end-questionStartedAt<=mcpJourneyMs+0.001);
  if(targets.includes(row.scenarioId)){
    assert.deepEqual(calls.map(c=>c.tool??c.method),[...fields.keys()]);
  }
  const gapMs=mcpJourneyMs-Object.values(times).reduce((n,t)=>n+t,0);
  const measured=complete&&matched&&calls.some(c=>c.tool==="lucy_query");
  const timing={mcpJourneyMs,...times,clientGapMs:gapMs,nonQueryMs:mcpJourneyMs-times.queryRttMs,
    queryServerMs:measured?server:null,querySignedGapMs:measured?times.queryRttMs-server:null};
  if(complete&&parts.length&&parts.every(Boolean)){
    for(const k of Object.keys(parts[0])){
      timing[k]=parts.every(p=>Number.isFinite(p[k]))?parts.reduce((sum,p)=>sum+p[k],0):null;
    }
  }
  return {timing,spanMs:complete&&Object.keys(spanMs).length?spanMs:null};
}

const rounded=obj=>Object.fromEntries(Object.entries(obj).map(([k,v])=>[k,round(v)]));
function analyze(dir,arm,auditPath,ktxPath,partial){
  const raw=readFileSync(join(dir,"attempts.ndjson"),"utf8");
  assert("sha256:"+sha(raw)===arm.attemptsDigest&&/^mip-[a-z0-9]+-[a-z0-9]+$/.test(arm.runId));
  const rows=raw.trimEnd().split("\n").map(l=>JSON.parse(l)).sort((a,b)=>a.questionStartedAt-b.questionStartedAt);
  const audit=auditPath?readFileSync(auditPath,"utf8"):null;
  const match=audit!==null?matchAudit(rows,JSON.parse(audit),{partial}):null;
  const events=ktxPath?readFileSync(ktxPath,"utf8"):null;
  const ktx=events===null?null:matchKtx(match.server,events.trimEnd().split("\n").filter(Boolean).map(l=>JSON.parse(l)));
  const groups=new Map();
  for(const [i,r] of rows.entries()){
    const id=r.scenarioId;
    if(!groups.has(id))groups.set(id,[]);
    const group=groups.get(id);
    assert(nonnegative(r.journeyMs)&&r.latencyMetric===(r.expectedOutcome==="deny"?"denial_response":"mcp_journey"));
    group.push({startOrder:i+1,sample:group.length+1,ownerMetric:r.latencyMetric,ownerMs:r.journeyMs,
      sinceRunStartMs:round(r.questionStartedAt-rows[0].questionStartedAt),...decompose(r,match?.matched,ktx?.matched)});
  }
  const sequence=[],detail={};
  for(const [id,group] of groups){
    const {n,correct,p95Ms}=arm.groups[id];
    assert(group.length===20&&n===correct&&correct===group.length);
    const sorted=group.toSorted((a,b)=>a.ownerMs-b.ownerMs);
    const owner=rank(sorted,.95);
    assert(Math.abs(owner.ownerMs-p95Ms)<.001);
    const metric=k=>stats(group.map(r=>r.timing[k]));
    const spans=Array.from(new Set(group.flatMap(r=>Object.keys(r.spanMs??{})))).sort();
    const spanStats=Object.fromEntries(spans.map(k=>{
      const ms=group.map(r=>r.spanMs?.[k]).filter(Number.isFinite);
      return [k,{n:ms.length,...stats(ms)}];
    }));
    sequence.push({id,first:group[0].startOrder,last:group.at(-1).startOrder,
      ownerMetric:owner.ownerMetric,ownerP95Ms:round(owner.ownerMs),rank19Sample:owner.sample,
      rank19Timing:rounded(owner.timing),
      journeyMs:metric("mcpJourneyMs"),nonQueryMs:metric("nonQueryMs"),queryRttMs:metric("queryRttMs"),
      queryServerMs:metric("queryServerMs"),querySignedGapMs:metric("querySignedGapMs"),
      upstreamMs:metric("upstreamMs"),dispatchRemainderMs:metric("dispatchRemainderMs"),
      handlerMs:metric("handlerMs"),upstreamMinusHandlerMs:metric("upstreamMinusHandlerMs")});
    if(!targets.includes(id))continue;
    assert(Math.abs(rank(sorted,.95).timing.mcpJourneyMs-p95Ms)<.001);
    const tail=sorted.slice(-3).map((r,i)=>({...r,ownerMs:round(r.ownerMs),rank:i+18,timing:rounded(r.timing)}));
    detail[id]={byStage:Object.fromEntries(Object.keys(group[0].timing).map(k=>[k,metric(k)])),
      querySpans:spans.length?spanStats:null,tail};
  }
  assert(targets.every(id=>detail[id]));
  // The server-to-KTX match is independent of client linkage. Never remove a
  // competing window on the basis of failed client timing.
  const timed=match?match.server.map(serverParts).filter(Boolean):[];
  if(match)assert(match.server.length===460&&timed.length===360);
  const linked=ktx?[...match.matched.values()].filter(r=>ktx.matched.has(r)):[];
  const perForwardedQuery=timed.length?{n:timed.length,...Object.fromEntries(
    Object.keys(timed[0]).map(k=>[k,stats(timed.map(t=>t[k]))]))}:null;
  const {verdict,continuityVerified,peakMs}=arm.sentinel;
  assert(["PASS","FAIL","BLOCKED"].includes(verdict)&&typeof continuityVerified==="boolean");
  return {runId:arm.runId,attemptsDigest:arm.attemptsDigest,
    sentinel:{verdict,continuityVerified,peakMs:round(peakMs)},perForwardedQuery,
    ktx:ktx?{digest:"sha256:"+sha(events),...ktx.coverage,
      linkedToClient:linked.length,linkedHandlerMs:stats(linked.map(r=>ktx.matched.get(r).durationMs))}:null,
    audit:match?{digest:"sha256:"+sha(audit),...match.coverage}:null,sequence,detail};
}

function main(args){
  const partial=args[0]==="--partial";
  if(partial)args.shift();
  assert((partial?[4,6]:[2,4,6]).includes(args.length));
  const dirs=args.slice(0,2);
  const cli=fileURLToPath(new URL("./mip-control.mjs",import.meta.url));
  const control=JSON.parse(execFileSync(process.execPath,[cli,...dirs],{encoding:"utf8",
    maxBuffer:16*1024*1024,stdio:["ignore","pipe","pipe"]}));
  assert(!control.pair.drift.length&&Object.values(control.pair.delta).every(d=>d.sameKey));
  assert(control.arms[0].runId!==control.arms[1].runId);
  const arms=control.arms.map((a,i)=>analyze(dirs[i],a,args[i+2],args[i+4],partial));
  const delta={};
  for(const id of targets){
    const [x,y]=arms.map(a=>a.detail[id].tail[1]);
    const diff=(a,b)=>Object.fromEntries(Object.keys(a).map(k=>[k,
      Number.isFinite(a[k])&&Number.isFinite(b[k])?round(b[k]-a[k]):null]));
    delta[id]={diagnosticD8:control.pair.delta[id].diagnosticD8,rank19:diff(x.timing,y.timing),
      commonQuerySpans:x.spanMs&&y.spanMs?diff(x.spanMs,y.spanMs):null};
  }
  return {purpose:"Offline PR diagnostics only. Stage percentiles are not additive.",partial,delta,arms};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  try{console.log(JSON.stringify(main(process.argv.slice(2)),null,2));}
  catch(error){
    const line=error.stack?.match(/mip-stage-tail\.mjs:(\d+):\d+/)?.[1];
    console.error(JSON.stringify({status:"BLOCKED",line,reason:"invalid, incomplete or ambiguous timing evidence"}));
    process.exitCode=2;
  }
}
