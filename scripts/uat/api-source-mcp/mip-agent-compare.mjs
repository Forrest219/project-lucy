// A/B diagnostics only. Wall clocks from ALL attempts do not measure
// finalCorrectAnswerMs. A three-sample PR run is not an accepted baseline.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { summarizeLatencies, TURN_WALL_CLOCK_HARD_LIMIT_MS } from "../../e2e/lib/mcp-inquiry-performance.mjs";
import { digest } from "./mip-agent-oracle.mjs";

const scenarios=["SIMPLE_WARM","FOLLOW_WARM","FOLLOW_REGION_WARM","FOLLOW_JOIN_WARM","JOIN_WARM"];
const requireEvidence=(test,reason)=>{if(!test)throw Error(reason);};

function summarize(batch,scenarioId){
  const rows=batch.attempts.filter(a=>a.scenarioId===scenarioId);
  requireEvidence(rows.length===3&&[1,2,3].every(i=>rows.some(a=>a.sample===i)),"sample_mismatch");
  const count=kind=>rows.filter(a=>a.outcome===kind).length;
  const matched=count("matched"), failed=count("FAIL"), blocked=count("BLOCKED");
  requireEvidence(matched+failed+blocked===3,"unknown_outcome");
  const measured=rows.filter(a=>a.outcome!=="BLOCKED");
  const measuredTurns=measured.flatMap(a=>a.turnCounts);
  requireEvidence(rows.every(a=>[a.maxTurnMs,a.journeyWallClockMs].every(v=>Number.isFinite(v)&&v>0)
    &&a.maxTurnMs<=a.journeyWallClockMs),"missing_timing");
  return {
    matched,failed,blocked,verifiedTurns:measuredTurns.length,
    mcpCalls:rows.reduce((n,a)=>n+a.calls,0),verifiedToolErrors:measured.reduce((n,a)=>n+a.toolErrors,0),
    verifiedQueryCalls:measuredTurns.reduce((n,t)=>n+t[0],0),verifiedQueryErrors:measuredTurns.reduce((n,t)=>n+t[1],0),
    maxTurnMs:Math.max(...rows.map(a=>a.maxTurnMs)),
    overHardLimit:rows.filter(a=>a.maxTurnMs>TURN_WALL_CLOCK_HARD_LIMIT_MS).length,
    allAttemptJourney:summarizeLatencies(rows.map(a=>a.journeyWallClockMs))
  };
}
export function compare(main,candidate) {
  const checks=["client","model","questionBankSha256","scenarioSha256","seedSha256","queriesSha256"];
  if(main.fixtureDigest||candidate.fixtureDigest)checks.push("fixtureDigest");
  requireEvidence(checks.every(k=>main[k]&&main[k]===candidate[k]),"fingerprint_mismatch");
  requireEvidence(main.runId!==candidate.runId&&main.candidate!==candidate.candidate,"same_run_or_revision");
  const seen=new Set();
  for(const batch of [main,candidate]){
    requireEvidence(batch.attempts?.length===15,"missing_sample");
    for(const a of batch.attempts){
      if(a.outcome==="BLOCKED")continue;
      requireEvidence(/^[a-f0-9]{64}$/.test(a.sourceSha256)&&!seen.has(a.sourceSha256),"session_reused_or_missing");
      seen.add(a.sourceSha256);
    }
  }
  const pairs=scenarios.map(scenarioId=>{
    const a=summarize(main,scenarioId),b=summarize(candidate,scenarioId);
    return {scenarioId,main:a,candidate:b,matchedDelta:b.matched-a.matched,
      allAttemptJourneyMedianDeltaMs:b.allAttemptJourney.medianMs-a.allAttemptJourney.medianMs};
  });
  return {scope:"PR_diagnostics_only",relativeGate:"BLOCKED",
    reasons:["no_accepted_baseline","unverified_full_environment_fingerprint","missing_finalCorrectAnswerMs"],
    mainCommit:main.candidate,candidateCommit:candidate.candidate,pairs};
}

if(process.argv[1]===fileURLToPath(import.meta.url))try{
  const read=path=>readFileSync(path,"utf8");
  const main=read(process.argv[2]), candidate=read(process.argv[3]);
  const report=compare(JSON.parse(main),JSON.parse(candidate));
  console.log(JSON.stringify({...report,mainSha256:digest(main),candidateSha256:digest(candidate)},null,2));
}catch(e){
  console.error(JSON.stringify({status:"BLOCKED",reason:/^[a-z_]+$/.test(e.message)?e.message:"input_unavailable"}));
  process.exitCode=2;
}
