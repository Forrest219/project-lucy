// Read two complete PR control arms locally. Never copy MCP results,
// authorization headers or raw request objects into published evidence.
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {createHash} from "node:crypto";
import {strict as assert} from "node:assert";
import {recomputeFromAttempts,validateAttempts} from "../../e2e/lib/mcp-inquiry-performance-evidence.mjs";
import {loadScenarioContract,selectScenarios} from "../../e2e/run-mcp-inquiry-performance.mjs";

const selected=selectScenarios({contract:loadScenarioContract(),trigger:"pr"}).scenarios;
const ids=selected.filter(s=>s.lane==="agent+mcp"||s.lane==="mcp").flatMap(({scenarioId,legalControlRef})=>
  legalControlRef?[scenarioId,scenarioId+"__legal_control__"+legalControlRef]:[scenarioId]);
assert.equal(ids.length,17);
const hash=b=>"sha256:"+createHash("sha256").update(b).digest("hex");
const pct=(xs,q)=>xs.toSorted((a,b)=>a-b)[Math.ceil(xs.length*q)-1];
function inspect(dir){
  const read=file=>readFileSync(join(dir,file),"utf8");
  const raw=read("attempts.ndjson");
  return verify(raw,JSON.parse(read("runner.json")),JSON.parse(read("sentinel.json")));
}
function verify(raw,header,sentinel){
  const {runId,status,attemptCount,attemptsDigest,digests,perScenario,lane,tier}=header;
  const attempts=raw.trimEnd().split("\n").map(line=>JSON.parse(line));
  assert.equal(lane,"mcp");
  assert.equal(tier,"pr");
  assert.equal(hash(raw),attemptsDigest);
  assert.equal(attemptCount,attempts.length);
  assert.equal(new Set(attempts.map(a=>a.attemptId)).size,attemptCount);
  assert.equal(attemptCount,340);
  assert(validateAttempts(attempts).ok);
  assert.deepEqual(Object.keys(perScenario).sort(),ids.toSorted());
  for(const a of attempts){
    assert.equal(a.runId,runId);
    assert(ids.includes(a.scenarioId));
    const [parent,control]=a.scenarioId.split("__legal_control__");
    const scenario=selected.find(s=>s.scenarioId===parent);
    assert.equal(a.caseId,control??scenario.questionRef);
    assert.equal(a.lane,"mcp");
    assert.equal(a.cacheState,scenario.cacheState);
    if(!control)assert.equal(a.budgetClass,scenario.budgetClass);
    if(a.correctness==="correct"&&a.expectedOutcome==="allow"){
      assert.equal(a.outcome,"correct");
      assert(a.mcpCalls.some(c=>c.method==="tools/call"&&c.outcome==="response"));
    }
    for(const c of a.mcpCalls)if(c.rttMeasured)assert.equal(c.endedAtMs-c.startedAtMs,c.mcpClientRttMs);
    for(const [k,v] of Object.entries(digests)){
      // Owner runner fingerprints the specific question fixture on each
      // attempt. The mixed-scenario header has no single fixture digest.
      if(k==="fixtureDigest"&&v===null) assert.match(a[k],/^sha256:[0-9a-f]{64}$/);
      else assert.equal(a[k],v);
    }
  }
  const legalControls=selected.filter(s=>s.legalControlRef).map(s=>({
    denialScenarioId:s.scenarioId,controlScenarioId:s.scenarioId+"__legal_control__"+s.legalControlRef
  }));
  for(const {denialScenarioId,controlScenarioId} of legalControls){
    const paired=attempts.filter(a=>a.scenarioId===denialScenarioId).map(a=>a.legalControlAttemptId);
    const actual=attempts.filter(a=>a.scenarioId===controlScenarioId).map(a=>a.attemptId);
    assert.deepEqual(paired.sort(),actual.sort());
  }
  const replay=recomputeFromAttempts(attempts,{tier,legalControls});
  assert.equal(replay.problems.length,0);
  assert.equal(replay.aggregate.status,status);
  const rows=Object.values(replay.scenarios);
  assert.equal(rows.length,ids.length);
  const groups={};
  for(const row of rows){
    const {key,scenarioId:id,attemptCount:n,correctCount:correct,failedCount:failed,timeoutCount:timeouts,
      missingEvidenceCount:missing,absoluteVerdict:absolute,relativeVerdict:relative,medianMs,p95Ms}=row;
    assert.equal(n,20);
    assert.equal(perScenario[id].verdict,replay.aggregate.perScenario[id].verdict);
    assert.equal(perScenario[id].absolute.verdict,absolute);
    assert.equal(perScenario[id].relative.verdict,relative);
    assert.equal(perScenario[id].counts.correct,correct);
    assert(!groups[id]);
    const observed=attempts.filter(a=>a.scenarioId===id);
    const calls=observed.flatMap(a=>a.mcpCalls);
    const init=observed.map(a=>a.initializeRttMs).filter(Number.isFinite);
    const stages={};
    for(const c of calls){
      const k=c.method==="tools/call"?"call":c.method==="initialize"?"initialize":c.method==="tools/list"?"list":"other";
      if(Number.isFinite(c.mcpClientRttMs))(stages[k]??=[]).push(c.mcpClientRttMs);
    }
    const rtt=Object.fromEntries(Object.entries(stages).map(([k,v])=>[k,{n:v.length,p95:pct(v,.95),max:Math.max(...v)}]));
    const fixtures=new Set(observed.map(a=>a.fixtureDigest));
    assert.equal(fixtures.size,1);
    groups[id]={key,fixture:observed[0].fixtureDigest,n,correct,failed,timeouts,missing,calls:calls.length,absolute,relative,medianMs,p95Ms,
      initN:init.length,initP50:init.length===n?pct(init,.5):null,rtt,
      samples:observed.map(({attemptId,correctness,outcome,firstCorrectResultMs,mcpJourneyMs,initializeRttMs,mcpCalls})=>
        ({attemptId,correctness,outcome,firstCorrectResultMs,mcpJourneyMs,initializeRttMs,calls:mcpCalls.length}))};
  }
  const {verdict,continuityVerified,sampleCount,metrics}=sentinel;
  return {runId,status,attemptCount,attemptsDigest,digests,sentinel:{verdict,continuityVerified,sampleCount,
    peakMs:metrics.maxObservedEventLoopMs,p99Ms:metrics.maxObservedP99Ms,
    violations:sentinel.violations.map(({rule,ts})=>({rule,ts}))},groups};
}
try {
const arms=process.argv.slice(2).map(inspect);
assert(arms.length===1||arms.length===2);
const report={purpose:"PR control diagnostics only",arms};
// Mutate copies in memory, including cases where a digest is recomputed.
// These are verifier controls. They cannot authorize a baseline or a release.
if(process.env.LUCY_0207_NEGATIVE_CONTROLS==="1"){
  const dir=process.argv[2];
  const load=file=>readFileSync(join(dir,file),"utf8");
  const raw=load("attempts.ndjson");
  const tests={
    staleDigest:(_,h)=>{h.attemptsDigest="sha256:"+"0".repeat(64)},
    duplicate:a=>{a[1].attemptId=a[0].attemptId},
    omit:a=>{a.pop()},
    brokenControl:a=>{a.find(i=>i.expectedOutcome==="deny").legalControlAttemptId="unpaired"},
    initializeOnly:a=>{a[0].mcpCalls.splice(1)},
    fastError:a=>{a[0].outcome="failed";a[0].firstCorrectResultMs=1},
    uniformBudget:a=>{for(const r of a)r.budgetClass="simple"},
    corruptRtt:a=>{a[0].mcpCalls[0].mcpClientRttMs+=100},
    environmentDrift:a=>{a[0].environmentFingerprint+="1"},
    forgedPass:(_,h)=>{h.status="PASS"},
    forgedCount:(_,h)=>{h.perScenario.SIMPLE_WARM.counts.correct=19}
  };
  const controls=[];
  for (const [name,mutate] of Object.entries(tests)){
    const a=raw.trimEnd().split("\n").map(v=>JSON.parse(v));
    const h=JSON.parse(load("runner.json"));
    mutate(a,h);
    const text=a.map(r=>JSON.stringify(r)).join("\n")+"\n";
    if(name!=="staleDigest")h.attemptsDigest=hash(text);
    assert.throws(()=>verify(text,h,JSON.parse(load("sentinel.json"))),assert.AssertionError);
    controls.push(name);
  }
  report.rejected=controls;
}
if(arms.length===2){
  const [a,b]=arms;
  const delta={};
  const drift=Object.keys(a.digests).filter(k=>k!=="candidateFingerprint"&&a.digests[k]!==b.digests[k]);
  for(const id of ids){
    const x=a.groups[id],y=b.groups[id];
    if(x.fixture!==y.fixture)drift.push(id+".fixture");
    const valid=[x,y].every(g=>g.n===g.correct&&Number.isFinite(g.p95Ms)&&g.p95Ms>0);
    const ms=valid?y.p95Ms-x.p95Ms:null;
    delta[id]={sameKey:x.key===y.key,ms,pct:valid?ms*100/x.p95Ms:null,
      diagnosticD8:valid&&x.key===y.key&&!drift.length?ms>50&&ms>x.p95Ms*.2:null};
  }
  if(drift.length)for(const d of Object.values(delta))d.diagnosticD8=null;
  report.pair={drift,delta};
}
console.log(JSON.stringify(report,null,2));
} catch(error) {
  // Raw attempts include tool results. Never print parser excerpts or diffs.
  const line=error.stack?.match(/mip-control\.mjs:(\d+):\d+/)?.[1];
  console.error(JSON.stringify({status:"BLOCKED",line,reason:error instanceof SyntaxError?"invalid JSON":"invalid PR evidence"}));
  process.exitCode=2;
}
