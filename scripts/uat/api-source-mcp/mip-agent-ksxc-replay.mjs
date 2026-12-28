// Offline only. Input contains private KSXC transcripts and server receipts.
// Export fixed codes, counts and digests. Never run the host or execute its SQL.
import {readFileSync,readdirSync} from "node:fs";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual as same} from "node:util";
import {loadQuestionBank,loadScenarioContract,selectScenarios} from "../../e2e/run-mcp-inquiry-performance.mjs";
import {aggregatePerformance,classifyProviderErrors,judgeD21Dimensions,summarizeD21Dimensions} from "../../e2e/lib/mcp-inquiry-performance.mjs";
import {digest,independentTruth} from "./mip-agent-oracle.mjs";
import {schemaFixtureFingerprint} from "./mip-schema-fixture.mjs";
import {createJourneyOracle,hostTurn} from "./mip-agent-journey.mjs";
import {auditJourney} from "./mip-agent-audit.mjs";

class BindingError extends Error {}
function check(condition,code){if(!condition)throw new BindingError(code);}
const read=file=>readFileSync(file,"utf8");
const lines=raw=>raw.trim().split("\n").map(line=>JSON.parse(line));
const hash=x=>digest(JSON.stringify(x));
const count=values=>Object.fromEntries(Object.entries(Object.groupBy(values,x=>x)).map(([k,v])=>[k,v.length]));
const msg=p=>p.content.map(c=>c.text??"").join("\n").trim();
const unsupported="unsupported call: mcp__lucydata_query_run";

export function bindTranscript(events,a,tc,model,stats,queryOrder){
  check(events[0].type==="session_meta"&&events[0].payload.id===a.sessionId,"session_identity");
  const result=[],seen=new Set();
  let turn,hasInstructions=false;
  for(const {type,payload:p,timestamp} of events){
    if(p.type==="task_started"){
      const i=result.length,record=a.turns[i];
      check(!turn&&record?.ok&&record.exitCode===0&&record.turnIndex===i,"turn_start");
      const start=Date.parse(record.startedAtUtc),end=start+record.endedAt-record.startedAt;
      turn={start,end,events:[],pending:new Map(),i,local:false,models:0};
    }else if(type==="turn_context"){
      check(turn&&p.model===model,"model");
      turn.models++;
      stats.modelCount++;
    }else if(p.type==="message"&&p.role==="user"){
      const text=msg(p);
      if(!result.length&&!turn?.text&&!hasInstructions&&text.startsWith("# AGENTS.md instructions\n")){
        hasInstructions=true;
        continue;
      }
      check(turn&&!turn.text&&text===tc.turns[turn.i]?.text,"question");
      turn.text=text;
    }else if(p.type==="function_call"){
      check(turn&&p.call_id&&!seen.has(p.call_id)&&turn.text,"duplicate_call");
      seen.add(p.call_id);
      const call={type:"tool",name:p.name,rpcRequestId:p.call_id};
      turn.pending.set(p.call_id,call);
      if(p.name.startsWith("data_"))turn.events.push(call);
      else stats.hostTools++;
    }else if(p.type==="function_call_output"){
      const call=turn?.pending.get(p.call_id);
      check(call,"unbound_result");
      turn.pending.delete(p.call_id);
      stats.toolResponses++;
      if(!call.name.startsWith("data_"))continue;
      if(p.output===unsupported){
        check(call.name==="data_query_run","unsupported_call");
        turn.events=turn.events.filter(e=>e!==call);
        turn.local=true;
        stats.unsupported++;
        continue;
      }
      const output=typeof p.output==="string"?p.output.replace(/^[^\n]*\nOutput:\n/,""):p.output;
      turn.events.push({type:"tool_result",rpcRequestId:p.call_id,result:output});
    }else if(p.type==="task_complete"){
      check(turn?.text&&turn.models&&turn.pending.size===0&&p.last_agent_message&&
        Date.parse(timestamp)>=turn.start&&Date.parse(timestamp)<=turn.end,"completion");
      const verified=hostTurn({...turn,queryOrder,answer:p.last_agent_message});
      check(verified.complete&&same(verified.calls,a.toolCalls.filter(c=>c.turnIndex===turn.i).map(c=>c.name)),"tool_binding");
      result.push({...verified,complete:!turn.local,start:turn.start,end:turn.end,sessionId:a.sessionId});
      turn=null;
    }else if(type==="event_msg"&&["turn_aborted","error"].includes(p.type))check(false,"host_error");
  }
  check(!turn&&result.length===tc.turns.length&&result.length===a.turns.length&&
    result.flatMap(t=>t.calls).length===a.calls,"incomplete_session");
  return result;
}

export function bindCandidate(head,proof,raw){
  check(proof.commit===head.commit&&proof.binding.agentDigest===digest(raw)&&
    proof.host===head.client&&same(proof.models,[head.model.slice(6)])&&
    proof.fixture===head.fixtureDigest&&proof.fixture===schemaFixtureFingerprint,"candidate");
}

function bindLedger(rows,turn,ref,used){
  const inWindow=r=>r.received>=turn.start&&r.received<=turn.end;
  const sessions=rows.filter(r=>r.tool==="notifications/initialized"&&inWindow(r));
  const sid=sessions[0]?.sid;
  check(sid&&sessions.length===1,"ledger_session");
  const batch=rows.filter(r=>r.sid===sid||r.tool==="initialize"&&inWindow(r));
  for(const r of batch){
    check(Number.isInteger(r.firstSeq)&&!used.has(r.firstSeq),"receipt_reuse");
    used.add(r.firstSeq);
  }
  const stream=batch.find(r=>r.tool==="GET"),del=batch.find(r=>r.tool==="DELETE");
  const tools=batch.filter(r=>r.tool.startsWith("lucy_"));
  check(stream?.terminal===ref.delivery&&stream.reason===ref.reason&&del?.terminal===ref.deleteTerminal&&
    stream.category===ref.category&&(del.preparedStatus??null)===ref.deletePreparedStatus&&
    (stream.frames.find(f=>f.phase==="response_delivered")?.n??0)===ref.frames&&
    del.outcome===ref.deleteOutcome&&(del.reason??null)===ref.deleteReason&&tools.length===ref.tools&&
    tools.filter(r=>r.outcome!=="ok").length===ref.toolFailures.length,"receipt_mismatch");
  return batch;
}

function aggregate(arr){
  const groups=Object.entries(Object.groupBy(arr,x=>x.scenarioId)).map(([scenarioId,attempts])=>({
    scenarioId,lane:"agent",budgetClass:attempts[0].budgetClass,ownerBudgetClass:attempts[0].ownerBudgetClass,
    cacheState:"warm",attempts,plannedCount:3,baseline:null}));
  return aggregatePerformance({tier:"pr",groups}).status;
}

export function replay([root,history,...dirs]){
  check(root&&history&&dirs.length===4,"inputs");
  const archive=JSON.parse(read("docs/qa/uat/suites/api-source-mcp/runs/2026-12-28-ksxc-p11.json"));
  const priorRaw=read("docs/qa/uat/suites/api-source-mcp/runs/2026-12-28-d21-replay.json");
  const prior=JSON.parse(priorRaw);
  const {seedSha256,queriesSha256}=independentTruth("examples/docker-demo/mysql/01-init.sql");
  check(prior.seedSha256===seedSha256&&prior.queriesSha256===queriesSha256,"reference_changed");
  const files=readdirSync(root,{recursive:true}).filter(f=>f.endsWith(".jsonl"));
  const bank=loadQuestionBank(),contract=loadScenarioContract();
  const scenarios=selectScenarios({contract,trigger:"pr"}).scenarios;
  const verify=createJourneyOracle(),seen=new Set(),runs={};
  for(const [i,dir] of dirs.entries()){
    const label="P"+(8+i),proof=archive[label],raw=read(join(dir,"agent.jsonl"));
    const [head,source]=lines(raw);
    bindCandidate(head,proof,raw);
    const original=i?read(join(dir,"attempts.ndjson")):null;
    const records=original?lines(original):null;
    const rows=i?JSON.parse(read(join(dir,"current.json"))).test:JSON.parse(read(history)).p8;
    check(source.attempts.length===15&&(!records||records.length===15)&&
      (!proof.attemptDigest||digest(original)===proof.attemptDigest),"attempt_digest");
    const stats={modelCount:0,hostTools:0,unsupported:0,toolResponses:0};
    const inputs=[],used=new Set(),derived=[],samples=[],ids=new Set();
    let offset=0;
    for(const [j,a] of source.attempts.entries()){
      const previous=proof.sessions[j],record=records?.[j],sample=j+1;
      check(a.scenarioId===previous.scenario&&previous.sampleNumber===sample&&a.modelMatches.every(Boolean)&&
        a.attemptId&&!ids.has(a.attemptId)&&a.sessionId&&!seen.has(a.sessionId),"sample_identity");
      seen.add(a.sessionId);
      ids.add(a.attemptId);
      const tc=bank.cases.find(c=>c.id===scenarios.find(s=>s.scenarioId===a.scenarioId)?.questionRef);
      inputs.push({scenario:a.scenarioId,case:tc.id,turns:tc.turns,oracle:tc.oracle});
      const matches=files.filter(f=>f.includes(a.sessionId));
      check(matches.length===1,"session_file");
      const transcript=read(join(root,matches[0]));
      const queryOrder=new WeakMap();
      const turns=bindTranscript(lines(transcript),a,tc,proof.models[0],stats,queryOrder);
      if(record)check(record.attemptId===a.attemptId&&record.runId===head.runId&&record.caseId===tc.id&&
        record.scenarioId===a.scenarioId&&record.hostSessionId===a.sessionId&&record.outcome===a.outcome&&
        record.modelFingerprint===head.model&&record.fixtureDigest===head.fixtureDigest&&
        record.candidateFingerprint==="git:"+head.commit&&record.turns.length===turns.length&&
        record.turns.every((r,k)=>r.text===turns[k].text&&r.finalAnswer.trim()===turns[k].answer.trim()&&
          r.sessionId===a.sessionId&&r.oracleVerdict===a.turnOracles[k]),"attempt_binding");
      const evidence=turns.flatMap((turn,k)=>{
        const ref=proof.turns[offset++];
        check(ref.sampleNumber===sample&&ref.turnInSession===k+1,"receipt_index");
        return bindLedger(rows,turn,ref,used);
      });
      const {scopes,...audit}=auditJourney({runId:head.runId,attemptId:a.attemptId,turns,rows:evidence,legacy:true});
      // Only the archived isolated demo replay is bound to this reference seed.
      // Never infer the historical production snapshot from a matching amount.
      const baseline=prior.runs[label],saved=baseline.samples[j];
      check(baseline.agentDigest===proof.binding.agentDigest&&baseline.fixture===proof.fixture&&
        saved.transcriptDigest===digest(transcript)&&saved.audit.evidenceDigest===audit.evidenceDigest,
        "prior_binding");
      const bound=turns.map(t=>({...t,seedSha256,queryOrder}));
      const decisions=verify({testCase:tc,turns:bound}).map((v,k)=>a.turnOracles[k]==="wrong"?
        {verdict:"wrong",reason:"initial_failure"}:v);
      const outcome=decisions.some(d=>d.verdict==="wrong")?"wrong_answer":
        decisions.some(d=>d.verdict==="unknown")?"missing_evidence":"correct";
      const dimensions=judgeD21Dimensions(turns.map((turn,k)=>({
        oracleVerdict:decisions[k].verdict,finalAnswer:turn.answer,turnWallClockMs:turn.end-turn.start,
        ok:a.turns[k].ok,exitCode:a.turns[k].exitCode,timedOut:a.turns[k].timedOut
      })),audit,scopes);
      const attempt={...(record??a),outcome,audit,dimensions,
        correctness:outcome==="correct"?"correct":outcome==="wrong_answer"?"incorrect":"unknown",
        finalCorrectAnswerMs:outcome==="correct"?record?.finalAnswerMs??a.finalCorrectAnswerMs:"not_available"};
      derived.push(attempt);
      const classification=classifyProviderErrors([attempt]).scenarios[a.scenarioId].verdict;
      check(classification!=="OK","legacy_cannot_pass");
      samples.push({sample,case:tc.id,attemptDigest:hash([head.runId,a.attemptId]),transcriptDigest:digest(transcript),
        initial:a.turnOracles,priorVerified:previous.verified,decisions:decisions.map(d=>d.reason),
        outcome,classification,audit,dimensions});
    }
    check(used.size===rows.length&&offset===33&&hash(inputs)===proof.binding.inputDigest&&
      Object.entries(stats).every(([key,value])=>proof.binding[key]===value),"run_coverage");
    const old=records?aggregate(records):null;
    check(!records||old===source.status,"original_aggregate");
    const verdicts=count(samples.map(s=>s.classification));
    const diagnostic=verdicts.FAIL?"FAIL":"BLOCKED";
    if(records)check(aggregate(derived)===diagnostic,"derived_aggregate");
    runs[label]={candidate:head.commit,fixture:proof.fixture,model:proof.models[0],host:proof.host,
      runDigest:digest(head.runId),inputDigest:hash(inputs),agentDigest:digest(raw),ledgerDigest:hash(rows),
      attemptsDigest:original?digest(original):null,operations:rows.length,turns:offset,...stats,
      originalStatus:source.status,recomputedOriginal:old,original:count(source.attempts.map(a=>a.outcome)),
      toolCalls:rows.filter(r=>r.tool.startsWith("lucy_")).length,
      deliveredFrames:rows.filter(r=>r.tool==="GET").reduce((n,r)=>n+(r.frames.find(f=>f.phase==="response_delivered")?.n??0),0),
      deleteDelivered:rows.filter(r=>r.tool==="DELETE"&&r.terminal==="response_delivered").length,
      priorVerified:samples.filter(s=>s.priorVerified).length,derived:count(derived.map(a=>a.outcome)),
      turnDecisions:count(samples.flatMap(s=>s.decisions)),verdicts,diagnostic,dimensions:summarizeD21Dimensions(samples),
      failures:count(samples.flatMap(s=>s.audit.failed).map(s=>s.split(":").at(-1))),
      gaps:count(samples.flatMap(s=>s.audit.missing).map(s=>s.split(":").at(-1))),samples};
  }
  return {rule:"REQ-0207/D21/2026-12-28.3",priorDigest:digest(priorRaw),seedSha256,queriesSha256,diagnosticOnly:true,baselineEligible:false,runs};
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  try{console.log(JSON.stringify(replay(process.argv.slice(2)),null,2));}
  catch(e){
    console.error(JSON.stringify({status:"BLOCKED",reason:e instanceof BindingError?e.message:"input_unavailable"}));
    process.exitCode=2;
  }
}
