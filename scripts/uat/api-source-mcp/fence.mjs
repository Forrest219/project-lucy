// Exercise the revocation fence via an observable first page of a real
// request. An in-flight operation never shares the same connection slot.
import {setTimeout as wait} from "node:timers/promises";
import {login,admin,assign,call,qa,sessionFor} from "./client.mjs";
import {arm,arrived,release} from "./checkpoints.mjs";
const id="apifence";
const phase=process.env.LUCY_0207_CHECKPOINT??"inflight";
const counts={inflight:1,pre:0,between:1,final:2};
if(!Object.hasOwn(counts,phase))throw Error("unknown checkpoint");
const paused=phase!=="inflight";
const from="2026-12-01",to="2026-12-02",day="paged_net.day";
const asset={connection_id:"sales_live",source:"paged_net"};
const base={...asset,dimensions:[{field:day}],measures:["paged_net.net_amount"],
  filters:[{field:day,op:">=",value:from},{field:day,op:"<=",value:to}]};
await login();
const grants=(await admin("/api/admin/roles/"+id)).role.allow.api_sources;
const both=grants.find(g=>g.mode==="B"&&g.asset_id===grants.at(-1).asset_id);
if(!both || !both.scopes.includes("华西")||!both.scopes.includes("华东")) throw Error("initial role");
const other=grants.filter(g=>g!==both);
const role=(...gs)=>[...other,...gs];
const west={...both,scopes:["华西"]};
const east={...both,scopes:["华东"]};
const arg=async(scope,session)=>{
  const schema=await call(id,"data_schema_get",asset,session);
  const option=schema.structuredContent?.sources[0].scope_options.find(o=>o.mode==="B"&&o.scope===scope);
  if(!option) throw Error("definition unavailable");
  return {...base,scope_id:option.scope_id};
};
const main=async(change,after,scope)=>{
  const session=await sessionFor(id);
  const input=await arg(scope,session);
  await qa({reset:true,delay_ms:paused?0:1650});
  if(paused)arm(phase);
  const t=performance.now();
  const work=call(id,"data_query_run",input,session).catch(e=>({error:e.message}));
  let atCommit;
  try {
    if(paused) {
      if(!await arrived())throw Error("checkpoint not reached");
    } else {
      while((await qa()).active!==1 && performance.now()-t<2100) await wait(20);
    }
    const observed=await qa();
    if (observed.active!==(paused?0:1) || observed.business!==counts[phase])throw Error("unexpected upstream count");
    await assign(id,after);
    atCommit=await qa();
  } finally {
    if(paused)release(phase);
  }
  const ms=Math.ceil(performance.now()-t);
  const result=await work;
  for(let i=0;i<100 && (await qa()).active;i++) await wait(35);
  const end=await qa();
  await qa({delay_ms:0});
  const denied=scope==="华东";
  const valid=denied ? (result.error?.endsWith("403")||result.isError===true) && !result.structuredContent?.rows :
    result.structuredContent?.rows?.length===2 && result.structuredContent?.answer_verifiability?.caliber?.scope===scope;
  const noExtra=end.business===(denied?counts[phase]:2);
  const fresh=await call(id,"data_query_run",input,session).catch(()=>({}));
  const freshValid=denied?fresh.isError===true:fresh.structuredContent?.rows?.length===2;
  const ok=!!valid && noExtra && freshValid && atCommit.business===counts[phase] && !end.active && !end.writes;
  console.log(JSON.stringify({phase,change,scope,ms,ok,atCommit:atCommit.business,outbound:end.business,
    oldResult:result.error??result.data?.reason??(result.isError?"rejected":"returned"),freshValid}));
  if(!ok) process.exitCode=1;
};
try {
  const domains={...east.parameter_domains,from_date:{max_days:1}};
  const cases=[
    ["fields",role({...east,fields:["day","orders"]},west)],
    // Only reduce an optional filter grant. Keep the mandatory date
    // dimension valid and the western branch identical across revisions.
    ["filter",role(east,west)],
    ["sort",role({...east,sort_fields:[]},west)],
    ["window",role({...east,parameter_domains:domains},west)],
    ["branch",role(west)]
  ];
  for (const [key,grantsAfter] of cases){
    if(process.argv.length>2&&!process.argv.includes(key))continue;
    for (const scope of ["华东","华西"]){
      try{
        if(key==="filter"){
          if(east.filter_fields.includes("orders")||!east.fields.includes("orders")) throw Error("filter fixture");
          await assign(id,role({...east,filter_fields:[...east.filter_fields,"orders"]},west));
        }
        await main(key,grantsAfter,scope);
      }
      finally{await assign(id,grants);await wait(1050)}
    }
  }
}finally{await qa({delay_ms:0,fault:"none",version:"V1"})}
