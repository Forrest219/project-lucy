// Offline verifier for authorized, isolated Claude CLI PR samples only.
// Usage from repository root: node scripts/uat/api-source-mcp/mip-agent-replay.mjs <agent.log> <progress.log>
// For the original pre-workDir run, supply the QA workDir basename as argument 3.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { parse } from "yaml";
import { digest, independentTruth, grade } from "./mip-agent-oracle.mjs";

import { fileURLToPath } from "node:url";
const [agentFile, progressFile, oldWorkDir] = process.argv.slice(2);
const text=path=>readFileSync(path,"utf8");
const check=(condition,reason)=>{if(!condition)throw Error(reason);};
const bank=text("scripts/e2e/contracts/mcp-upgrade-journeys.yaml");
const contract=text("scripts/e2e/contracts/mcp-inquiry-performance.yaml");
const scenarios=parse(contract).scenarios;
const cases=parse(bank).cases;
const truth=independentTruth("examples/docker-demo/mysql/01-init.sql");

// Match only public template markers from webui/server/proxy/inquiry-feedback.ts.
// These describe the reply as seen by the host, not the cause or fault domain.
const markers={
  invalid_dimension_field:"dimensions 中引用了目标来源不存在的维度列",
  invalid_measure_field:"measures 中引用了目标来源未声明的指标名",
  execution_failed:"本次问询已执行，但受影响部分未返回数据结果",
  fix_input:"请按恢复建议修正本次问询的请求条件",
  governance:"本次问询涉及的口径或数据目录配置需要确认",
  input:"本次问询的请求条件不完整，或无法唯一确定目标",
  capacity:"当前并发数或系统资源已达上限",
  availability:"本次问询依赖的服务暂时不可用",
  unsupported:"本次问询请求的内容规模或形式暂不被支持",
  budget:"本次问询触发了问询预算限制",
  authorization:"当前身份不具备完成本次问询所需的访问权限",
  authentication:"身份校验未通过，本次问询未被受理",
  unconfirmed:"本次问询未能完成，失败原因尚未确认"
};
function feedbackMarker(content) {
  const body=typeof content==="string"?content:JSON.stringify(content??null);
  return Object.keys(markers).find(key=>body.includes(markers[key]))??"other";
}
function response(block) {
  try {
    const raw=typeof block.content==="string" ? block.content : block.content.find(b=>b.type==="text")?.text;
    return JSON.parse(raw);
  } catch { return null; }
}
// Classify the argument shape only. Do not retain query parameters.
export function segmentShape(input) {
  const values = input?.segments;
  if (values === undefined || (Array.isArray(values) && !values.length)) return "none";
  if (!Array.isArray(values) || values.some(v => typeof v !== "string" || !v.trim())) return "other";
  if (values.some(v => !v.includes("."))) return "bare";
  return values.every(v => v.split(".").every(part => part.trim())) ? "qualified" : "other";
}
export function unpack(source, testCase, model, start, end, calls) {
  const events=source.trim().split(/\r?\n/).map(s=>JSON.parse(s))
    .filter(e=>e.type==="user"||e.type==="assistant");
  check(events.length>0&&new Set(events.map(e=>e.sessionId)).size===1&&events[0].sessionId,"session_mismatch");
  const turns=[];
  const discovery={catalogCalls:0,schemaCalls:0,legacyOnlyCatalogHints:0,legacyOnlyQueryErrorHints:0};
  const requests=new Map(), responses=new Set();
  let t;
  for(const e of events){
    const at=Date.parse(e.timestamp);
    check(at>=start-250&&at<end,"sample_time_mismatch");
    const m=e.message;
    if(e.type==="user"&&typeof m.content==="string"){
      check(testCase.turns[turns.length]?.text===m.content,"question_mismatch");
      t={answer:"",segmentAttempts:[],payloads:[],attempted:0,errors:0,queryFeedback:{},toolErrors:0,rejectedPlaceholders:0};
      turns.push(t);
      continue;
    }
    check(t&&Array.isArray(m.content),"invalid_message");
    if(e.type==="assistant")check("model:"+m.model===model,"model_mismatch");
    for(const b of m.content){
      if(b.type==="text"&&e.type==="assistant"&&m.stop_reason==="end_turn"){
        check(!t.answer,"duplicate_answer");
        t.answer=b.text;
      }
      if(b.type==="tool_use"){
        const placeholder=b.name==="DeferredToolPlaceholder";
        check(e.type==="assistant"&&b.id&&!requests.has(b.id)&&(b.name.startsWith("mcp__lucy__")||placeholder),"tool_mismatch");
        const catalog=b.name==="mcp__lucy__data_catalog_list";
        if(catalog)discovery.catalogCalls++;
        if(b.name==="mcp__lucy__data_schema_get"||b.name==="mcp__lucy__lucy_read_source")discovery.schemaCalls++;
        requests.set(b.id,{turn:t,shape:segmentShape(b.input),placeholder,catalog,query:b.name==="mcp__lucy__data_query_run"});
      }
      if(b.type==="tool_result"){
        const req=requests.get(b.tool_use_id);
        check(e.type==="user"&&req?.turn===t&&!responses.has(b.tool_use_id),"unpaired_result");
        responses.add(b.tool_use_id);
        if(req.placeholder){
          check(b.is_error===true,"non_mcp_tool");
          t.rejectedPlaceholders++;
        }
        if(!req.placeholder&&b.is_error)t.toolErrors++;
        if(req.catalog||req.query&&b.is_error){
          const body=JSON.stringify(b.content??null);
          if(body.includes("lucy_read_source")&&!body.includes("data_schema_get")){
            if(req.catalog&&!b.is_error)discovery.legacyOnlyCatalogHints++;
            if(req.query)discovery.legacyOnlyQueryErrorHints++;
          }
        }
        if(req.query){
          t.attempted++;
          t.segmentAttempts.push({shape:req.shape,failed:!!b.is_error});
          if(b.is_error){
            t.errors++;
            const key=feedbackMarker(b.content);
            t.queryFeedback[key]=(t.queryFeedback[key]??0)+1;
          }else{
            const payload=response(b);
            check(payload&&payload.connectionId==="demo-mysql","unverifiable_result");
            t.payloads.push(payload);
          }
        }
      }
    }
  }
  check(turns.length===testCase.turns.length,"missing_turn");
  check(requests.size===responses.size&&[...requests.values()].filter(r=>!r.placeholder).length===calls,"missing_tool_evidence");
  return {turns,discovery,session:events[0].sessionId};
}

export function evaluate(onSample, fallback=oldWorkDir){
  const agent=text(agentFile), progress=text(progressFile);
  const [header,results,...other]=agent.trim().split(/\r?\n/).map(JSON.parse);
  check(other.length===0&&/^[0-9a-f]{40}$/.test(header.commit)&&/^api-0207-pr-[0-9a-f-]{36}$/.test(header.runId),"run_unbound");
  check(/^model:[-a-zA-Z0-9_.]+$/.test(header.model)&&header.model!=="model:default","model_unbound");
  check(/^claude:[0-9.]+ \(Claude Code\)$/.test(header.client),"invalid_client");
  const base=header.workDir??fallback;
  check(/^api-0207-pr-[A-Za-z0-9]{6}$/.test(base),"invalid_workdir");
  const samples=progress.trim().split(/\r?\n/).filter(l=>l.startsWith("sample ")).map((l,i)=>{
    const [,number,time]=l.split(" ");
    check(Number(number)===i+1&&Number.isFinite(Date.parse(time)),"invalid_timing");
    return Date.parse(time);
  });
  check(samples.length===15&&results.attempts.length===15,"missing_sample");
  if(header.workDir)check(Date.parse(header.started)<=samples[0]&&Date.parse(results.ended)>=samples.at(-1),"run_time_mismatch");
  check(samples.every((v,i)=>i===0||v>samples[i-1]),"invalid_timing");
  const home=join(homedir(),".claude","projects");
  const dirs=readdirSync(home,{withFileTypes:true}).filter(d=>d.isDirectory()&&d.name.includes("-"+base+"-"));
  const sessions=new Set(),seen=new Set();
  const allowed=["SIMPLE_WARM","FOLLOW_WARM","FOLLOW_REGION_WARM","FOLLOW_JOIN_WARM","JOIN_WARM"];
  const attempts=results.attempts.map((attempt,i)=>{
    const {scenarioId,attemptId,journeyWallClockMs,calls}=attempt;
    check(allowed.includes(scenarioId),"unexpected_scenario");
    const n=String((i%3)+1).padStart(3,"0");
    check(attemptId===header.runId+"#"+scenarioId+"#plan-"+n+"#1"&&!seen.has(attemptId),"invalid_attempt");
    seen.add(attemptId);
    const scenario=scenarios.find(s=>s.scenarioId===scenarioId);
    const testCase=cases.find(c=>c.id===scenario?.questionRef);
    check(testCase&&scenario.oracleRef===testCase.oracle.ref&&scenario.sampleFloors.pr.agent===3,"contract_mismatch");
    const maxTurnMs=attempt.turnWallClockMs;
    const validMs=n=>Number.isFinite(n)&&n>0;
    check(validMs(maxTurnMs)&&validMs(journeyWallClockMs)&&maxTurnMs<=journeyWallClockMs&&
      Number.isSafeInteger(calls)&&calls>=0,"invalid_attempt_timing");
    const record={scenarioId,sample:Number(n),questionRef:testCase.id,calls,journeyWallClockMs,maxTurnMs};
    if(header.workDir){
      const ts=attempt.turnTimes;
      check(ts?.length===testCase.turns.length&&ts.every(validMs)&&Math.max(...ts)===maxTurnMs&&
        Math.abs(ts.reduce((a,b)=>a+b,0)-journeyWallClockMs)<1e-3,"turn_timing_mismatch");
      record.turnTimes=ts;
    }
    try{
      check(attempt.modelMatches?.length===testCase.turns.length&&attempt.modelMatches.every(v=>v===true),"model_mismatch");
      const label=scenarioId.replaceAll("_","-");
      const expected="-"+base+"-"+label+"-"+label+"-plan-"+n+"-attempt-1";
      const candidates=dirs.filter(d=>d.name.endsWith(expected));
      check(candidates.length===1,"ambiguous_directory");
      const dir=join(home,candidates[0].name);
      const files=readdirSync(dir,{withFileTypes:true}).filter(f=>f.isFile()&&f.name.endsWith(".jsonl"));
      check(files.length===1,"unexpected_session_files");
      const source=text(join(dir,files[0].name));
      const end=Math.min(samples[i+1]??(header.workDir?Date.parse(results.ended)+1:Infinity),samples[i]+journeyWallClockMs+2000);
      const {turns,discovery,session}=unpack(source,testCase,header.model,samples[i],end,calls);
      check(!sessions.has(session),"reused_session");
      sessions.add(session);
      const verdict=grade(testCase.id,turns,truth.data);
      onSample?.(record,turns,discovery,verdict,truth.data);
      return {...record,sourceSha256:digest(source),toolErrors:turns.reduce((n,t)=>n+t.toolErrors,0),
        queryFeedback:turns.map(t=>t.queryFeedback),
        rejectedPlaceholders:turns.reduce((n,t)=>n+t.rejectedPlaceholders,0),turnCounts:turns.map(t=>[t.attempted,t.errors,t.payloads.length]),
        ...verdict};
    }catch(e){
      return {...record,outcome:"BLOCKED",reason:/^[a-z_]+$/.test(e.message)?e.message:"invalid_evidence"};
    }
  });
  const status=attempts.some(a=>a.outcome==="FAIL")?"FAIL":attempts.every(a=>a.outcome==="matched")?"matched":"BLOCKED";
  if(header.fixtureDigest!==undefined)check(/^sha256:[a-f0-9]{64}$/.test(header.fixtureDigest),"fixture_unbound");
  return {status,...(header.fixtureDigest?{fixtureDigest:header.fixtureDigest}:{}),runId:header.runId,candidate:header.commit,client:header.client,model:header.model,
    originalStatus:["PASS","FAIL","BLOCKED"].includes(results.status)?results.status:"unknown",
    agentSha256:digest(agent),progressSha256:digest(progress),questionBankSha256:digest(bank),
    scenarioSha256:digest(contract),seedSha256:truth.seedSha256,queriesSha256:truth.queriesSha256,
    verifiedSessions:sessions.size,attempts};
}
if(process.argv[1]===fileURLToPath(import.meta.url))try{
  const report=evaluate();
  console.log(JSON.stringify(report,null,2));
  if(report.status!=="matched")process.exitCode=1;
}catch(e){
  console.error(JSON.stringify({status:"BLOCKED",reason:/^[a-z_]+$/.test(e.message)?e.message:"input_unavailable"}));
  process.exitCode=2;
}
