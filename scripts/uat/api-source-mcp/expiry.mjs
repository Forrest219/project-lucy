// Pure public MCP, 5-minute wall-time check. Scope handles are never persisted.
import {join,resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {setTimeout as sleep} from "node:timers/promises";
const base=fileURLToPath(new URL("../../../",import.meta.url));
const root=resolve(process.env.LUCY_0207_UAT_ROOT || base);
const {sessionFor,qa,call}=await import(pathToFileURL(join(root,"scripts/uat/api-source-mcp/client.mjs")));
const path=join(base,"inbox/uat-api-source-mcp");
mkdirSync(path,{recursive:true,mode:0o700});
const t=()=>Math.round(performance.now());
const filename=join(path,"expiry-"+Date.now()+".json");
const report={candidate:process.env.LUCY_0207_CANDIDATE,alias:"apidual",caseId:"UAT-API-05",at:new Date().toISOString(),
  digest:createHash("sha256").update(readFileSync(fileURLToPath(import.meta.url))).digest("hex"),cases:[]};
const save=()=>writeFileSync(filename,JSON.stringify(report,null,2)+"\n",{mode:0o600});
const check=(b,k)=>{if(!b)throw Error("probe."+k)};
const A="data_api_run",B="data_query_run",definition="data_schema_get";
const target={connection_id:"sales_live",source:"daily_net"};
const one="2026-12-01",two="2026-12-02",day="daily_net.day";
const args=mode=>mode==="A"?{...target,fields:["day","net_amount"],parameters:{from_date:one,to_date:two}}:
  {...target,dimensions:[{field:day}],measures:["daily_net.net_amount"],filters:[{field:day,op:">=",value:one},{field:day,op:"<=",value:two}]};
async function options(session){
  const r=await call("apidual",definition,target,session);
  const choices=r.structuredContent?.sources?.[0]?.scope_options;
  check(choices?.length===4,"options");
  return choices;
}
async function operation(name,session,fn,expected){
  const item={name,session:session?"initialized":"none",time:new Date().toISOString()};
  report.cases.push(item);
  const start=t(),before=await qa();
  try {
    await fn(item);
    item.status="PASS";
  } catch(e) {
    item.failure=/^(probe\.[a-z_]+|tools\/call (http|rpc) -?\d+)$/.test(e.message)?e.message:"transport";
    item.status="FAIL";
    process.exitCode=1;
  }
  const after=await qa().catch(()=>null);
  if(after) {
    item.requests=after.requests-before.requests;
    item.business=after.business-before.business;
    item.writes=after.writes-before.writes;
  }
  if(!after || item.requests!==expected || item.business!==expected || item.writes!==0){
    item.accounting=after?"mismatch":"unavailable";
    item.status="FAIL";
    process.exitCode=1;
  }
  item.ms=t()-start;
  save();
  console.log(item.status,name,item.session,item.failure||"");
}
const slots=[];
async function execute(mode,scope,session,id,item,expired=false){
  await sleep(230);
  const r=await call("apidual",mode==="A"?A:B,{...args(mode),scope_id:id},session);
  item.trace=r?._meta?.lucy?.traceId??r?.data?.trace_id;
  if (!/^trace_[a-f0-9-]{36}$/.test(item.trace))delete item.trace;
  if (expired){
    item.reason=r?.data?.reason==="scope_expired"?"scope_expired":"other";
    check(r?.isError===true&&item.reason==="scope_expired"&&!r.structuredContent&&!r?._meta?.lucy?.answer_verifiability &&
      !/"rows"|net_amount|scope_id[.]/.test(r.content?.[0]?.text),"replay");
    return;
  }
  const v=r.structuredContent;
  check(!r.isError&&v?.answer_verifiability?.caliber?.scope===scope&&v.answer_verifiability.schema_version==="api-1"&&
    v.rows?.map(x=>x.net_amount).join("/")===(scope==="华东"?"100.10/0.00":"900.90/1.10"),"truth");
}
try{
  for (const session of [undefined,await sessionFor("apidual")]){
    await operation("issue",session,async item=>{
      const choices=await options(session);
      const issued=t();
      item.choices=choices.length;
      for(const {mode,scope,scope_id} of choices){
        check(["A","B"].includes(mode)&&["华东","华西"].includes(scope)&&typeof scope_id==="string","shape");
        slots.push({session,mode,scope,id:scope_id,issued});
      }
    },0);
  }
  check(slots.length===8,"issuance");
  for (const s of slots)await operation("positive_"+s.mode+"_"+s.scope,s.session,
    item=>execute(s.mode,s.scope,s.session,s.id,item),1);
  const stop=Math.max(...slots.map(s=>s.issued))+300800;
  report.resumes=new Date(Date.now()+stop-t()).toISOString();
  save();
  console.log("Scope handles held in memory; next request after",report.resumes);
  await sleep(Math.max(0,stop-t()));
  for (const s of slots){
    await operation("expired_"+s.mode+"_"+s.scope,s.session,async item=>{
      item.ageMs=t()-s.issued;
      check(item.ageMs>300000,"clock");
      await execute(s.mode,s.scope,s.session,s.id,item,true);
    },0);
    await operation("recover_"+s.mode+"_"+s.scope,s.session,async item=>{
      const fresh=(await options(s.session)).find(o=>o.mode===s.mode&&o.scope===s.scope);
      check(fresh?.scope_id&&fresh.scope_id!==s.id,"refresh");
      await execute(s.mode,s.scope,s.session,fresh.scope_id,item);
    },1);
  }
}catch(e){
  report.blocked=true;
  report.blocker=/^(initialize|notifications\/initialized) (http|rpc) -?\d+$/.test(e.message)?e.message:
    e.message==="no initialized session"?"no_session":e.message.startsWith("No fixture token")?"fixture_alias_missing":"unavailable";
  console.log(report.blocker);
  process.exitCode=1;
}
report.end=new Date().toISOString();
save();
console.log(filename);
