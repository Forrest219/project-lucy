// PR samples only. Reuse the repository's real host, frozen questions,
// credential resolver and oracles. No runner status is promoted to release.
import {readFileSync,mkdtempSync,statSync} from "node:fs";
import {basename,join} from "node:path";
import {tmpdir} from "node:os";
import {randomUUID} from "node:crypto";
import {buildFormalRoster,formalHost} from "../../e2e/run-mcp-inquiry-performance-formal.mjs";
import {loadQuestionBank,loadScenarioContract,selectScenarios} from "../../e2e/run-mcp-inquiry-performance.mjs";
import {runAgentPerformanceJourneys} from "../../e2e/lib/mcp-inquiry-performance-agent.mjs";
import {resolveTokenRef} from "../../e2e/lib/mcp-compatibility-client.mjs";
import {checkTurnOracle} from "../../e2e/lib/mcp-inquiry-performance-chain-executor.mjs";
import {demoHooks} from "./mip-agent-hooks.mjs";
import {startMcpObserver} from "./mip-agent-observer.mjs";
import {summarizeD21Dimensions} from "../../e2e/lib/mcp-inquiry-performance.mjs";

const env=process.env;
// Match formal preflight before reading fixture credentials or calling a host.
// An implicit "default" fingerprint invalidates all real answers under D9.
const model=env.LUCY_E2E_CLAUDE_MODEL?.trim();
if(!model || model!==env.LUCY_E2E_CLAUDE_MODEL || model.toLowerCase()==="default"){
  throw Error("set LUCY_E2E_CLAUDE_MODEL to the fixed model reported by the host");
}
const url="http://127.0.0.1:55217/api/health";
const h=(await(await fetch(url,{redirect:"error",signal:AbortSignal.timeout(5000)})).json()).data;
if(!h?.ktxRuntime?.ready || !h.gitSha || h.gitSha!==env.UAT_EXPECTED_CANDIDATE) throw Error("candidate mismatch");
function read(file){
  if(statSync(file).mode&0o077) throw Error("private fixture required");
  return JSON.parse(readFileSync(file,"utf8"));
}
const compatData=read(env.UAT_COMPAT_TOKEN_FILE);
const compat=compatData.tokens??compatData;
// The revision is restricted to the five PR positive scenarios. The
// original readonly fixtures and their rejection controls are untouched.
let fixtureDigest;
if(env.LUCY_0207_SCHEMA_FIXTURE==="1"){
  const {schemaFixtureFingerprint}=await import("./mip-schema-fixture.mjs");
  const receipt=read(env.LUCY_0207_FIXTURE_RECEIPT);
  const boundary=read(env.LUCY_0207_BOUNDARY_RECEIPT);
  if(!/^sha256:[0-9a-f]{64}$/.test(schemaFixtureFingerprint)||
     receipt.project!=="lucy0207-mip"||receipt.candidate!==h.gitSha||!receipt.verified||
     receipt.fixtureDigest!==schemaFixtureFingerprint||boundary.candidate!==h.gitSha||
     receipt.detailIndex?.ready!==true||boundary.positive?.detailAndAggregate!==true||
     boundary.status!=="PASS"||!compat.COMPAT_TOKEN_SCHEMA_MYSQL||
     compat.COMPAT_TOKEN_SCHEMA_MYSQL===compat.COMPAT_TOKEN_READONLY)
    throw Error("unverified test identity");
  fixtureDigest=schemaFixtureFingerprint;
}
const roster=buildFormalRoster(read(env.UAT_MCP_PERF_TOKEN_FILE),compat);
const host=formalHost(env);
if(host.modelFingerprint!=="model:"+model) throw Error("host preflight model mismatch");
const contract=loadScenarioContract(),questionBank=loadQuestionBank();
const selection=selectScenarios({contract,trigger:"pr"});
const scenarios=selection.scenarios.filter(s=>s.lane==="agent+mcp"||s.lane==="agent");
if(scenarios.length!==5 || scenarios.some(s=>s.sampleFloors?.pr?.agent!==3)) throw Error("unexpected PR sample plan");
if(fixtureDigest&&scenarios.some(s=>{
  const item=questionBank.cases.find(c=>c.id===s.questionRef);
  return !item||item.identities?.length!==1||item.identities[0].expect?.outcome!=="allow"||
    item.identities[0].tokenRef!=="env:COMPAT_TOKEN_READONLY"||
    item.connectionIds?.length!==1||item.connectionIds[0]!=="demo-mysql"||
    !item.sources?.length||!item.sources.every(source=>
      ["superstore_orders","superstore_returns","superstore_people"].includes(source));
}))throw Error("unexpected schema fixture scope");
// Limit this authorization to one attempt per planned sample, including on
// provider errors. Multi-turn follow-ups share their attempt directory.
const adapter=host.detection.ready[0].adapter.mod;
const invoke=adapter.buildInvocation;
const started=new Set();
adapter.buildInvocation=args=>{
  if(!args.workDir.endsWith("/attempt-1")) throw Error("additional sample not authorized");
  if(!started.has(args.workDir)){
    if(started.size>=15) throw Error("sample limit");
    started.add(args.workDir);
    console.error("sample",started.size,new Date().toISOString());
  }
  return invoke(args);
};
const runId="api-0207-pr-"+randomUUID();
const workDir=mkdtempSync(join(tmpdir(),"api-0207-pr-"));
console.log(JSON.stringify({runId,fixtureDigest,workDir:basename(workDir),started:new Date().toISOString(),commit:h.gitSha,client:host.clientFingerprint,model:host.modelFingerprint}));
const targetMcpUrl="http://127.0.0.1:57217/mcp";
const observer=fixtureDigest?await startMcpObserver(targetMcpUrl):null;
let results;
try{
  results=await runAgentPerformanceJourneys({
    contract:{...contract,scenarios},questionBank,runId,workDir,tier:"pr",samplesPerScenario:3,
    mcpUrl:observer?observer.mcpUrl:targetMcpUrl,selectedClientId:"claude-code",env,identities:roster.identities,
    environment:"lucy0207-mip",digests:{fixtureDigest,candidateFingerprint:"git:"+h.gitSha},
    tokenForCase:({identities})=>fixtureDigest?compat.COMPAT_TOKEN_SCHEMA_MYSQL:resolveTokenRef(identities?.find(i=>i.expect?.outcome==="allow")?.tokenRef,compat).token,
    tokenForIdentity:id=>roster.tokens[id],
    deps:{detection:host.detection,...(fixtureDigest?demoHooks(env,undefined,observer):{}),oracleChecker:({testCase,turnIndex,finalAnswer,toolResults})=>
      turnIndex===0&&!toolResults.length?{verdict:"unknown",reason:"missing real MCP tool result"}:
      checkTurnOracle(testCase.oracle,finalAnswer)}
  });
}finally{
  await observer?.close();
}
const lines=results.attempts.map(({scenarioId,attemptId,correctness,outcome,errorClass,journeyWallClockMs,turnWallClockMs,firstCorrectResultMs,finalCorrectAnswerMs,mcpCalls,turns,audit,dimensions})=>
  ({scenarioId,attemptId,correctness,outcome,errorClass,journeyWallClockMs,turnWallClockMs,firstCorrectResultMs,
    finalCorrectAnswerMs,milestones:turns?.map(({firstObservableMs,firstTokenMs,finalAnswerMs})=>({firstObservableMs,firstTokenMs,finalAnswerMs})),
    ...(fixtureDigest?{audit,dimensions,initialTurnOracles:turns?.map(t=>t.initialOracleVerdict),
      decisionReasons:turns?.map(t=>t.oracleReason)}:{}),
    calls:mcpCalls?.filter(event=>event.kind==="tool").length,
    turnTimes:turns?.map(t=>t.turnWallClockMs),turnOracles:turns?.map(turn=>turn.oracleVerdict),modelMatches:turns?.map(turn=>turn.model===model)}));
const summary=fixtureDigest&&lines.length&&lines.every(a=>a.dimensions)?summarizeD21Dimensions(lines):null;
console.log(JSON.stringify({status:results.status,ended:new Date().toISOString(),attempts:lines,
  ...(fixtureDigest?{dimensions:summary}:{})}));
if(results.status!=="PASS")process.exitCode=1;
