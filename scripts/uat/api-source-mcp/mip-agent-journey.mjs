// Isolated demo PR contract. Only consume actual query results. Never execute
// model-generated SQL or copy answers/rows into a derived verdict.
import {stepProof} from "./mip-agent-step-proof.mjs";
import {grade,independentTruth} from "./mip-agent-oracle.mjs";
import {owner,activeQuery,activeMarginOnly,signedMoM} from "./mip-agent-active-segment.mjs";
import {roundedChange,monthRow,directMargin,returnGroups} from "./mip-agent-supplement.mjs";
import {calendarChange,dualRateVerdict} from "./mip-agent-calendar-change.mjs";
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
  function equivalent(key,p){
    if(activeQuery(p,key,data))return true;
    switch(key){
      case "november":return monthRow(p,"2025-11",truth.nov[0].sales);
      case "december":return monthRow(p,"2025-12",truth.dec[0].sales)||monthPair(p,data,truth);
      case "margin":return activeMarginOnly(p,data)||directMargin(p,truth);
      case "returns":return returnGroups(p,truth,false)||returnProjection(p,data,truth)||
        conditionalReturns(p,data.conditionalReturns,truth,false);
      case "return_manager":return returnGroups(p,truth,true)||conditionalReturns(p,data.conditionalReturns,truth,true);
      default:return false;
    }
  }
  return function verify({testCase,turns}){
    const keys=plans.get(testCase.id);
    if(!keys||keys.length!==testCase.turns.length||keys.length!==turns.length||!turns.every((t,i)=>testCase.turns[i]?.text===t.text))
      throw Error("journey_scope_mismatch");
    turns=turns.map(t=>({...t,payloads:t.payloads.filter(p=>queryPayload(p)===p)}));
    const base=grade(testCase.id,turns,truth);
    return keys.map((key,i)=>{
      const {answer,payloads}=turns[i];
      const nov=truth.nov[0].sales,dec=truth.dec[0].sales;
      const dual=key==="mom"?dualRateVerdict(answer??"",nov,dec):null;
      const reasons=[];
      let evidence="independent_sql";
      if(!answer?.trim())return {verdict:"wrong",reason:"missing_answer"};
      if(dual==="wrong")return {verdict:"wrong",reason:"dual_rate_mismatch"};
      if(dual==="unknown")return {verdict:"unknown",reason:"dual_rate_unverified"};
      if(key==="returns"||key==="return_manager"){
        const manager=key==="return_manager";
        const candidates=payloads.filter(p=>/superstore_returns\b/i.test(p.sql)&&
          /superstore_orders\.sales\b/i.test(p.sql)&&(!manager||p.headers.includes("regional_manager")));
        const checked=candidates.map(p=>{
          if(conditionalReturns(p,data.conditionalReturns,truth,manager)||
            !manager&&returnProjection(p,data,truth))return {matched:true,issues:[]};
          const one=turns.with(i,{...turns[i],payloads:[p]});
          const matched=equivalent(key,p)||!grade(testCase.id,one,truth).failures.includes(key+"_query");
          return {matched,issues:returnSemantics(p,manager)};
        });
        const direct=checked.some(c=>c.matched&&!c.issues.length);
        if(!direct&&candidates.some(p=>stepProof(turns,i,p,data,seedSha256))){
          evidence="independent_sql_steps";
        }else if(!direct){
          const relevant=checked.some(c=>c.matched)?checked.filter(c=>c.matched):checked;
          if(relevant.length&&relevant.every(c=>c.issues.length)){
            const issues=[...new Set(relevant.flatMap(c=>c.issues))];
            if(base.failures.includes(key+"_answer")&&!(manager&&managerTable(turns,data,truth)))
              issues.push(key+"_answer");
            return {verdict:"wrong",reason:issues.join(","),issues};
          }
          reasons.push(key+"_query");
        }
      }else if(base.failures.includes(key+"_query")&&!payloads.some(p=>equivalent(key,p)))
        reasons.push(key+"_query");
      if(base.failures.includes(key+"_answer")){
        const accepted=key==="mom"&&(dual==="correct"||roundedChange(answer,nov,dec)||signedMoM(answer,nov,dec)||
          calendarChange(turns,data,truth))||key==="return_manager"&&managerTable(turns,data,truth);
        if(!accepted)reasons.push(key+"_answer");
      }
      return {verdict:reasons.length?"unknown":"correct",reason:reasons.join(",")||evidence};
    });
  };
}

export const canonical=name=>String(name??"").replace(/^mcp__lucy__/,"");
export function hostTurn({text,answer,events,queryOrder}){
  const requests=new Map(), payloads=[], calls=[];
  let complete=true;
  for(const [seq,e] of events.entries()){
    const id=e.rpcRequestId??e.hostToolId;
    if(e.type==="tool"){
      const name=canonical(e.name);
      if(!name||!id||requests.has(id)){complete=false;continue;}
      requests.set(id,{name,done:false,sent:seq});
      calls.push(name);
    }else if(e.type==="tool_result"){
      const request=requests.get(id);
      if(!request||request.done){complete=false;continue;}
      request.done=true;
      if(e.isError||e.result?.isError||e.result?.error)complete=false;
      if(["data_query_run","lucy_query"].includes(request.name)&&!e.isError){
        const payload=queryPayload(e.result??e.payload??e.data);
        if(payload){
          queryOrder?.set(payload,{sent:request.sent,received:seq});
          payloads.push(payload);
        }
      }
    }
  }
  return {text,answer,payloads,calls,complete:complete&&[...requests.values()].every(v=>v.done)};
}

// Direct proof requires status and grouping on one projection. The separate
// stepProof path verifies the actual preceding probes and the entire aggregate.
// The demo's all-yes returns and unique manager names hide both mistakes.
export function returnSemantics(p,manager){
  const sql=p.sql.toLowerCase().replace(/[\x60\s]/g,"");
  const group=sql.split("groupby")[1]?.split(/orderby|limit|having/)[0]?.split(",")??[];
  const where=sql.split("where")[1]?.split(/groupby|orderby|limit|having/)[0]??"";
  const status=p.headers.indexOf("returned");
  const selected=group.includes("superstore_returns.returned")&&status>=0&&
    sql.includes("superstore_returns.returnedasreturned")&&p.rows.some(row=>row[status]==="是");
  const filtered=where.split("and").every(c=>
    /^superstore_(orders|people|returns)\.is_deleted=0$/.test(c)||/^superstore_returns\.returned(?:='是'|in\('是'\))$/.test(c))&&
    where.split("and").some(c=>/^superstore_returns\.returned(?:='是'|in\('是'\))$/.test(c));
  const issues=[];
  if(!selected&&!filtered)issues.push("return_status");
  if(manager&&(!p.headers.includes("region")||!p.headers.includes("regional_manager")||
    !group.includes("superstore_people.regional_manager")||
    !group.some(c=>/^superstore_(orders|people)\.region$/.test(c))))issues.push("return_group");
  return issues;
}
