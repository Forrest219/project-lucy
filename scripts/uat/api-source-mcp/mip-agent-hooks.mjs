import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {deploymentOptions} from "./mip-schema-fixture.mjs";
import {createJourneyOracle,hostTurn} from "./mip-agent-journey.mjs";
import {digest} from "./mip-agent-oracle.mjs";
import {auditJourney} from "./mip-agent-audit.mjs";

function readLedger(env,start,end){
  const output=execFileSync("docker",[...deploymentOptions(env),"exec","-T","lucy","node","-",start,end],{
    input:readFileSync(new URL("./mip-agent-ledger.cjs",import.meta.url)),encoding:"utf8",
    env,timeout:15000,stdio:["pipe","pipe","pipe"]});
  return JSON.parse(output);
}

// The authorized demo runner dispatches one attempt at a time. Evidence is
// scoped to its invocation, not an unkeyed cache shared across concurrent runs.
export function demoHooks(env,lookup=readLedger){
  const verify=createJourneyOracle(),pending=new Map(),seen=new Set();
  return {
    journeyOracle({testCase,turns,records,attemptId}){
      const evidence=turns.map(hostTurn);
      pending.set(attemptId,evidence.map(({calls,complete},i)=>{
        const r=records[i],start=Date.parse(r.questionStartedAtUtc);
        const hostDigest=digest(JSON.stringify({case:testCase.id,turn:i,model:r.model,evidence:evidence[i]}));
        return {calls,complete,hostDigest,sessionId:r.sessionId,start,end:start+r.turnWallClockMs};
      }));
      return verify({testCase,turns:evidence});
    },
    async auditLookup({runId,attemptId}){
      const turns=pending.get(attemptId);
      pending.delete(attemptId);
      if(!turns?.length)throw Error("missing_host_evidence");
      const rows=await lookup(env,new Date(turns[0].start).toISOString(),new Date().toISOString());
      const check=auditJourney({runId,attemptId,turns,rows});
      if(rows.some(row=>seen.has(row.operation))){
        check.reconciled=false;
        check.missing.push("operation_reused");
        for(const scope of Object.values(check.scopes))scope.missing.push("operation_reused");
      }
      rows.forEach(row=>seen.add(row.operation));
      return check;
    }
  };
}
