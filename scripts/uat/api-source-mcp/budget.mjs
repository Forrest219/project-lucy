// Use the budget Compose override on an isolated instance, with no concurrent
// business callers. Exercise both query tools on the same real 60-call window.
import {setTimeout as wait} from "node:timers/promises";
import {sessionFor,call,qa,rpc} from "./client.mjs";
const alias="apieast";
const session=await sessionFor(alias);
const tools=(await rpc(alias,"tools/list",{},session)).result.tools.map(t=>t.name);
const source={connection_id:"sales_live",source:"daily_net"};
const start="2026-12-01",end="2026-12-03",field="daily_net.day";
const a={...source,fields:["day","net_amount"],parameters:{from_date:start,to_date:end}};
const b={...source,dimensions:[{field}],measures:["daily_net.net_amount"],filters:[
  {field,op:">=",value:start},{field,op:"<=",value:end}
]};
const issue=i=>i%2?call(alias,"data_api_run",a,session):call(alias,"data_query_run",b,session);
const ok=r=>!r?.isError && r?.structuredContent?.rows?.map(row=>row.net_amount).join(",")==="100.10,0.00";
const info=r=>{try{return JSON.parse(r.content[0].text)}catch{return r.data??{}}};
const startMs=performance.now();
const report={id:"11-budget",started:new Date().toISOString(),listed:tools.includes("data_session_continue"),allowed:0};
const check=(value,name)=>{if(!value)throw Error(name)};
try {
  check(report.listed,"continuation_hidden");
  const before=await qa();
  for(let i=1;i<=60;i++){
    await wait(210);
    const r=await issue(i);
    check(ok(r),"query_"+i);
    report.allowed++;
  }
  const count=(await qa()).business;
  report.upstream=count-before.business;
  check(report.upstream===60,"business_count");
  await wait(210);
  const stop=await issue(61);
  const data=info(stop);
  // REQ-0259 preserves a non-error, partial budget-stop envelope.
  report.stopped=!stop.structuredContent?.rows && data.partial===true && data.reason==="question_budget_exhausted";
  report.continuable=data.continuable===true;
  check(report.stopped&&report.continuable&&typeof data.continueToken==="string","stop");
  const continued=await call(alias,"data_session_continue",{token:data.continueToken},session);
  report.continued=!continued.isError && info(continued).ok===true;
  report.blockedOrControlSends=(await qa()).business-count;
  check(report.continued && report.blockedOrControlSends===0,"continue");
  report.recovered=ok(await issue(61)) && (await qa()).business===count+1;
  check(report.recovered,"recovery");
  report.ok=true;
} catch(err) {
  report.ok=false;
  report.failure=/^[a-z0-9_]+$/.test(err.message)?err.message:"request_error";
  process.exitCode=1;
}
console.log(JSON.stringify({...report,elapsed:Math.ceil(performance.now()-startMs)}));
