// PR samples only. Reuse the repository's real host, frozen questions,
// credential resolver and oracles. No runner status is promoted to release.
import {readFileSync,mkdtempSync,statSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {randomUUID} from "node:crypto";
import {buildFormalRoster,formalHost} from "../../e2e/run-mcp-inquiry-performance-formal.mjs";
import {loadQuestionBank,loadScenarioContract,selectScenarios} from "../../e2e/run-mcp-inquiry-performance.mjs";
import {runAgentPerformanceJourneys} from "../../e2e/lib/mcp-inquiry-performance-agent.mjs";
import {resolveTokenRef} from "../../e2e/lib/mcp-compatibility-client.mjs";
import {checkTurnOracle} from "../../e2e/lib/mcp-inquiry-performance-chain-executor.mjs";

const env=process.env;
const url="http://127.0.0.1:55217/api/health";
const h=(await(await fetch(url,{redirect:"error",signal:AbortSignal.timeout(5000)})).json()).data;
if(!h?.ktxRuntime?.ready || !h.gitSha || h.gitSha!==env.UAT_EXPECTED_CANDIDATE) throw Error("candidate mismatch");
function read(file){
  if(statSync(file).mode&0o077) throw Error("private fixture required");
  return JSON.parse(readFileSync(file,"utf8"));
}
const compatData=read(env.UAT_COMPAT_TOKEN_FILE);
const compat=compatData.tokens??compatData;
const roster=buildFormalRoster(read(env.UAT_MCP_PERF_TOKEN_FILE),compat);
const host=formalHost(env);
const contract=loadScenarioContract(),questionBank=loadQuestionBank();
const selection=selectScenarios({contract,trigger:"pr"});
const scenarios=selection.scenarios.filter(s=>s.lane==="agent+mcp"||s.lane==="agent");
if(scenarios.length!==5 || scenarios.some(s=>s.sampleFloors?.pr?.agent!==3)) throw Error("unexpected PR sample plan");
const runId="api-0207-pr-"+randomUUID();
const workDir=mkdtempSync(join(tmpdir(),"api-0207-pr-"));
console.log(JSON.stringify({runId,commit:h.gitSha,client:host.clientFingerprint,model:host.modelFingerprint}));
const results=await runAgentPerformanceJourneys({
  contract:{...contract,scenarios},questionBank,runId,workDir,tier:"pr",samplesPerScenario:3,
  mcpUrl:"http://127.0.0.1:57217/mcp",selectedClientId:"claude-code",env,identities:roster.identities,
  environment:"lucy0207-mip",digests:{candidateFingerprint:"git:"+h.gitSha},
  tokenForCase:({identities})=>resolveTokenRef(identities?.find(i=>i.expect?.outcome==="allow")?.tokenRef,compat).token,
  tokenForIdentity:id=>roster.tokens[id],
  deps:{detection:host.detection,oracleChecker:({testCase,turnIndex,finalAnswer,toolResults})=>
    turnIndex===0&&!toolResults.length?{verdict:"unknown",reason:"missing real MCP tool result"}:
    checkTurnOracle(testCase.oracle,finalAnswer)}
});
const lines=results.attempts.map(({scenarioId,attemptId,correctness,outcome,errorClass,journeyMs,turnWallClockMs,firstCorrectResultMs})=>
  ({scenarioId,attemptId,correctness,outcome,errorClass,journeyMs,turnWallClockMs,firstCorrectResultMs}));
console.log(JSON.stringify({status:results.status,attempts:lines}));
if(results.status!=="PASS")process.exitCode=1;
