// Isolated demo PR contract. Only consume actual query results. Never execute
// model-generated SQL or copy answers/rows into a derived verdict.
import {grade,independentTruth} from "./mip-agent-oracle.mjs";
import {owner,activeQuery,signedMoM} from "./mip-agent-active-segment.mjs";
import {roundedChange,monthRow,directMargin,returnGroups} from "./mip-agent-supplement.mjs";
import {calendarChange} from "./mip-agent-calendar-change.mjs";
import {returnProjection} from "./mip-agent-return-proof.mjs";
import {conditionalReturns} from "./mip-agent-conditional-returns.mjs";
import {managerTable,monthPair} from "./mip-agent-equivalence.mjs";

const plans = new Map([
  ["QB-BIZ-01",["total"]], ["QB-FOLLOW-01",["november","december","mom"]],
  ["QB-FOLLOW-02",["november","region","margin"]],
  ["QB-FOLLOW-03",["sales","returns","return_manager"]], ["QB-JOIN-01",["manager"]]
]);

export function queryPayload(result) {
  if(result?.isError||result?.error)return null;
  let data=result?.structuredContent ?? result?.content ?? result;
  if(Array.isArray(data)){
    const parts=data.filter(v=>v?.type==="text");
    if(parts.length!==1)return null;
    data=parts[0].text;
  }
  if(typeof data==="string"){
    try{data=JSON.parse(data);}catch{return null;}
  }
  return data?.connectionId==="demo-mysql" && typeof data.sql==="string" &&
    Array.isArray(data.headers)&&data.headers.length>0&&new Set(data.headers).size===data.headers.length&&
    Array.isArray(data.rows)&&data.rows.length>0&&data.rows.every(r=>Array.isArray(r)&&r.length===data.headers.length)&&
    (data.totalRows===undefined||data.totalRows===data.rows.length) ? data : null;
}

export function createJourneyOracle() {
  const {data,seedSha256}=owner();
  const source=independentTruth("examples/docker-demo/mysql/01-init.sql");
  if(source.seedSha256!==seedSha256)throw Error("fixture_mismatch");
  const truth=source.data;
  function equivalent(key,p,turns){
    if(activeQuery(p,key,data))return true;
    switch(key){
      case "november":return monthRow(p,"2025-11",truth.nov[0].sales);
      case "december":return monthRow(p,"2025-12",truth.dec[0].sales)||monthPair(p,data,truth);
      case "margin":return directMargin(p,truth);
      case "returns":return returnGroups(p,truth,false)||returnProjection(p,data,truth)||
        conditionalReturns(p,data.conditionalReturns,truth,false);
      case "return_manager":return returnGroups(p,truth,true)||conditionalReturns(p,data.conditionalReturns,truth,true);
      default:return false;
    }
  }
  return function verify({testCase,turns}){
    const keys=plans.get(testCase.id);
    if(!keys||keys.length!==turns.length||!turns.every((t,i)=>testCase.turns[i]?.text===t.text))
      throw Error("journey_scope_mismatch");
    const base=grade(testCase.id,turns,truth);
    return keys.map((key,i)=>{
      const {answer,payloads}=turns[i];
      const reasons=[];
      if(!answer?.trim())return {verdict:"wrong",reason:"missing_answer"};
      if(base.failures.includes(key+"_query")&&!payloads.some(p=>equivalent(key,p,turns)))
        reasons.push(key+"_query");
      if(base.failures.includes(key+"_answer")){
        const nov=truth.nov[0].sales,dec=truth.dec[0].sales;
        const accepted=key==="mom"&&(roundedChange(answer,nov,dec)||signedMoM(answer,nov,dec)||
          calendarChange(turns,data,truth))||key==="return_manager"&&managerTable(turns,data,truth);
        if(!accepted)reasons.push(key+"_answer");
      }
      return {verdict:reasons.length?"unknown":"correct",reason:reasons.join(",")||"independent_sql"};
    });
  };
}

export const canonical=name=>String(name??"").replace(/^mcp__lucy__/,"");
export function hostTurn({text,answer,events}){
  const requests=new Map(), payloads=[], calls=[];
  let complete=true;
  for(const e of events){
    const id=e.rpcRequestId;
    if(e.type==="tool"){
      const name=canonical(e.name);
      if(!id||requests.has(id)){complete=false;continue;}
      requests.set(id,{name,done:false});
      calls.push(name);
    }else if(e.type==="tool_result"){
      const request=requests.get(id);
      if(!request||request.done){complete=false;continue;}
      request.done=true;
      if(["data_query_run","lucy_query"].includes(request.name)&&!e.isError){
        const payload=queryPayload(e.result??e.payload??e.data);
        if(payload)payloads.push(payload);
      }
    }
  }
  return {text,answer,payloads,calls,complete:complete&&[...requests.values()].every(v=>v.done)};
}
