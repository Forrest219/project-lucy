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

/**
 * Merge server-side cleanup receipts (`row.serverCleanup`) with independently
 * observed host-side cancellation proofs, strictly matched by operation hash
 * (or clientTrace hash when a disconnect preceded response headers).
 * Missing either side leaves those fields undefined so `auditJourney` stays
 * fail-closed (`BLOCKED`), while server-side leaks/failures still surface as `FAIL`.
 */
export function attachCleanupProofs(rows,hostProofs=[]){
  const byOp=new Map(),byTrace=new Map();
  for(const proof of hostProofs){
    if(proof?.operation&&!byOp.has(proof.operation))byOp.set(proof.operation,proof);
    else if(!proof?.operation&&proof?.clientTrace&&!byTrace.has(proof.clientTrace))byTrace.set(proof.clientTrace,proof);
  }
  return rows.map(row=>{
    if(!["GET","DELETE"].includes(row.tool)||row.cleanup)return row;
    const host=(row.operation&&byOp.get(row.operation))||(row.clientTrace&&byTrace.get(row.clientTrace))||null;
    const server=row.serverCleanup??null;
    if(!host&&!server)return row;
    return {
      ...row,
      cleanup:{
        operation:row.operation??null,
        cancelRequested:host?.cancelRequested,
        taskComplete:host?.taskComplete,
        inflight:server?.inflight,
        released:server?.released,
        leaked:server?.leaked,
        releaseFailed:server?.releaseFailed
      }
    };
  });
}

// The authorized demo runner dispatches one attempt at a time. Evidence is
// scoped to its invocation, not an unkeyed cache shared across concurrent runs.
export function demoHooks(env,lookup=readLedger,observer=null){
  const verify=createJourneyOracle(),pending=new Map(),seen=new Set();
  return {
    journeyOracle({testCase,turns,records,attemptId}){
      const evidence=turns.map(hostTurn);
      pending.set(attemptId,evidence.map(({calls,complete},i)=>{
        const r=records[i],start=Date.parse(r.questionStartedAtUtc);
        const hostDigest=digest(JSON.stringify({case:testCase.id,turn:i,model:r.model,evidence:evidence[i]}));
        return {calls,complete,hostDigest,sessionId:r.sessionId,start,end:start+r.turnWallClockMs,
          exitCode:r.exitCode,signal:r.signal,timedOut:r.timedOut};
      }));
      return verify({testCase,turns:evidence});
    },
    async auditLookup({runId,attemptId}){
      const rawTurns=pending.get(attemptId);
      pending.delete(attemptId);
      if(!rawTurns?.length)throw Error("missing_host_evidence");
      let turns=rawTurns,hostProofs=[];
      if(observer){
        await observer.drain?.(500);
        const observed=observer.collectForTurns(rawTurns);
        turns=observed.turns;
        hostProofs=observed.proofs;
      }
      const rawRows=await lookup(env,new Date(turns[0].start).toISOString(),new Date().toISOString());
      const rows=attachCleanupProofs(rawRows,hostProofs);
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
