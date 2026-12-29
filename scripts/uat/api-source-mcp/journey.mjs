// Deterministic public MCP checks. Never print upstream results or selectors.
import {isDeepStrictEqual as same} from "node:util";
import {setTimeout as wait} from "node:timers/promises";
import {login,admin,assign,assets,call,rpc,sessionFor,qa} from "./client.mjs";
const daily={connection_id:"sales_live",source:"daily_net"};
const start="2026-12-01", second="2026-12-02", third="2026-12-03";
const day="daily_net.day";
const A="data_api_run",B="data_query_run",C="data_catalog_list",S="data_schema_get";
const direct={...daily,parameters:{from_date:start,to_date:third},fields:["day","net_amount","estimated"]};
const query={...daily,dimensions:[{field:day}],measures:["daily_net.net_amount"],
  filters:[{field:day,op:">=",value:start},{field:day,op:"<=",value:third}]};
const check=(ok,name)=>{if(!ok) throw Error(name)};
let calls=0;
const request=async(...args)=>{calls++;return call(...args)};
const reject=(r,why)=>{check(r?.isError===true && !r.structuredContent?.rows &&
  (!why || r.data?.reason===why),"denial "+(r?.data?.reason??"unexpected"))};
const payload=r=>{check(!r?.isError && r?.structuredContent,"response "+(r?.data?.reason??"unexpected"));return r.structuredContent};
async function noSend(f){
  const before=(await qa()).requests;
  await f();
  check((await qa()).requests===before,"unexpected egress");
}
async function test(id,fn){
  if(process.argv.length>2&&!process.argv.slice(2).some(p=>id.startsWith(p)))return;
  // The five-token bucket is per connection. Isolate business correctness
  // from the separate rate-limit probes and check each attempted send.
  await wait(1050);
  const before=await qa(),t=performance.now(),prev=calls;
  let failed;
  try{await fn()}catch(error){failed=error.message;process.exitCode=1}
  const after=await qa();
  console.log(JSON.stringify({id,ok:!failed,failed,elapsed:Math.ceil(performance.now()-t),calls:calls-prev,
    outbound:after.requests-before.requests,business:after.business-before.business,writes:after.writes}));
}
function proof(r,expected,scope="华东",op="daily_net"){
  const data=payload(r), p=data.answer_verifiability;
  check(same(p,r._meta.lucy.answer_verifiability)&&same(JSON.parse(r.content[0].text),data),"carrier mismatch");
  const revision=p.sources[0].revision, fetched_at=p.upstream.fetched_at;
  check(typeof revision==="string" && revision.length>0 && Number.isFinite(Date.parse(fetched_at)) &&
    Math.abs(Date.parse(fetched_at)-Date.now())<60000,"dynamic metadata");
  const value={schema_version:"api-1",sources:[{kind:"api",connection_id:"sales_live",source:op,revision,display:"sales_live."+op}],
    caliber:{scope,binding_ref:null,...expected.caliber},cutoff:{status:"not_checked",note:"Lucy 未独立核验业务水位"},
    upstream:{fetched_at,timezone:"Asia/Shanghai",...expected.upstream}};
  check(same(p,value),"independent proof");
  return data.rows;
}

await login();
const listing=async(alias,session)=>(await rpc(alias,"tools/list",{},session)).result.tools.map(t=>t.name);
const getRole=async alias=>(await admin("/api/admin/roles/"+alias)).role.allow.api_sources;
await qa({reset:true});
try{
  await test("04-visibility",async()=>noSend(async()=>{
    for(const [name,a,b] of [["apieast",true,true],["apisemantic",false,true],["apiwest",true,false],
        ["apiold",false,true],["apinone",false,false]]){
      const session=await sessionFor(name);
      const list=await listing(name,session);
      check(list.includes(A)===a && list.includes(B)===b,"tools "+name);
      if(a||name==="apisemantic"){
        const definition=payload(await request(name,S,daily,session)).sources[0];
        check(same(definition.modes.sort(),[...(a?["A"]:[]),...(b?["B"]:[])]),"modes "+name);
        check(!definition.fields.some(f=>f.name==="region"),"internal column");
        reject(await request(name,S,{connection_id:daily.connection_id,sources:[daily.source,"not_granted"]},session));
      }else{
        for(const arg of [direct,{...direct,source:"nonexistent"},{parameters:0}]){
          reject(await request(name,A,arg,session));
        }
      }
    }
  }));
  await test("04-catalog",async()=>noSend(async()=>{
    const alias="apicatalog", session=await sessionFor(alias);
    const visible=[];
    let cursor;
    for(let n=0;n<6;n++){
      const page=payload(await request(alias,C,{limit:2,cursor},session));
      check(page.sources.length<=2,"page bound");
      visible.push(...page.sources.map(s=>s.connection_id+"."+s.source));
      if(!page.has_more)break;
      cursor=page.next_cursor;
    }
    check(same(visible.sort(),["api_db.orders","api_db.people","sales_live.daily_net","sales_live.order_state","sales_live.paged_net"]),"grant union");
    const gs=await getRole(alias);
    try{
      await assign(alias,gs.slice(0,2));
      reject(await request(alias,C,{limit:2,cursor},session),"cursor_expired");
    }finally{await assign(alias,gs)}
  }));
  await test("05-negative",async()=>noSend(async()=>{
    for(const [alias,tool,args] of [
      ["apieast",A,{...direct,parameters:{...direct.parameters,region:"华西"}}],
      ["apieast",A,{...direct,fields:["region"]}],
      ["apieast",B,{...query,filters:[...query.filters,{field:"daily_net.region",op:"=",value:"华西"}]}],
      ["apiwest",B,query],["apisemantic",A,direct]
    ])reject(await request(alias,tool,args));
    const opts=payload(await request("apisplit",S,daily)).sources[0].scope_options;
    for(const option of opts){
      reject(await request("apisplit",A,{...direct,fields:["day",option.scope==="华东"?"orders":"net_amount"],scope_id:option.scope_id}));
    }
    check(opts.length===2,"split branches");
  }));
  await test("05-dual",async()=>{
    for(const s of [undefined,await sessionFor("apidual")]){
      for(const [tool,args] of [[A,{...direct,parameters:{from_date:start,to_date:second}}],[B,{...query,
          filters:[query.filters[0],{...query.filters[1],value:second}]}]]){
        const r=await request("apidual",tool,args,s);reject(r,"scope_required");
        const opts=r.data.scope_options;
        check(opts.length===2,"selection");
        for(const o of opts){
          await wait(210);
          await noSend(async()=>{
            reject(await request("apieast",tool,{...args,scope_id:o.scope_id}));
            reject(await request("apidual",tool===A?B:A,{...(tool===A?query:direct),scope_id:o.scope_id},s));
          });
          const d=payload(await request("apidual",tool,{...args,scope_id:o.scope_id},s));
          check(d.answer_verifiability.caliber.scope===o.scope &&
            same(d.rows.map(x=>x.net_amount),o.scope==="华东"?["100.10","0.00"]:["900.90","1.10"]),"scope truth");
        }
      }
    }
  });
  await test("06-07-fresh",async()=>{
    const s=await sessionFor("apieast");
    let revision;
    for(const version of ["V1","V2"]){
      await qa({version});
      const v1=version==="V1";
      const truth=v1?["100.10","0.00"]:["100.10","2.05","3.00"];
      const upstream={data_as_of:v1?second:third,estimated:true,estimated_dates:[v1?second:third],
        complete:!v1,missing_dates:v1?[third]:[]};
      for (const [tool,args] of [[A,direct],[B,query]]){
        const r=await request("apieast",tool,args,s);
        const fields=tool===A?direct.fields:["day","net_amount"];
        const rows=proof(r,{upstream,caliber:{fields,grain:"day",units:{net_amount:"元"},
          filters:[{field:"day",op:">="},{field:"day",op:"<="}]}});
        check(same(rows,truth.map((net_amount,i)=>({day:[start,second,third][i],net_amount,
          ...(tool===A?{estimated:i===truth.length-1}:{})}))),"decimal/grain");
        const p=r.structuredContent.answer_verifiability;
        revision??=p.sources[0].revision;
        check(revision===p.sources[0].revision,"stable revision");
        const bad=structuredClone(r);
        for(const copy of [bad._meta.lucy,bad.structuredContent]) copy.answer_verifiability.upstream.estimated="true";
        bad.content[0].text=JSON.stringify(bad.structuredContent);
        let detected=false;
        try{proof(bad,{upstream,caliber:p.caliber})}catch(e){detected=e.message==="independent proof"}
        check(detected,"wrong in all carriers");
      }
    }
  });
  await qa({version:"V1"});
  await test("07-no-loss",async()=>noSend(async()=>{
    for(const extra of [{dimensions:[{field:day,granularity:"month"}]},{joins:["people"]},
      {measures:["sum(daily_net.net_amount)"]},{order_by:[{field:day,direction:"desc"}]},{filters:query.filters.slice(1)},
      {filters:[query.filters[0],{...query.filters[1],value:"2027-01-01"}]}]){
      reject(await request("apisemantic",B,{...query,...extra}),"unsupported_query_shape");
    }
  }));
  await test("08-orders",async()=>{
    const target={...daily,source:"order_state"};

    for(const id of ["E01","W01","ABSENT"]){
      const r=await request("apieast",A,{...target,parameters:{order_id:id}});
      const rows=proof(r,{caliber:{fields:["order_id","status"],grain:"order",units:{},filters:[]},
        upstream:{data_as_of:null,estimated:null,estimated_dates:[],complete:true,missing_dates:[]}},"华东",target.source);
      check(same(rows,id==="E01"?[{order_id:id,status:"已发货"}]:[]),"order scope");
    }
  });
  await test("08-contract",async()=>{
    for(const fault of ["business","wrong_type","missing_field","scope","foreign","duplicate","date_outside",
        "missing_gap","bad_json","unknown_cutoff","null","extra","empty","none"]){
      await qa({fault});
      const r=await request("apieast",A,direct);
      if(["extra","empty","none"].includes(fault)){
        check(!JSON.stringify(r).includes("UPSTREAM_ONLY_MARKER"),"projection");
        check(payload(r).rows.length===(fault==="empty"?0:2),"empty vs zero");
      }else {reject(r);check(r.data?.reason!=="source_busy","rate-limited contract test");}
      await wait(210);
    }
  });
  await qa({fault:"none"});
  await test("14-compat",async()=>{
    for(const profile of [undefined,"legacy"]){
      const session=await sessionFor("apiold",profile);
      check(!(await listing("apiold",session)).includes(A),"old widened");
      const r=await request("apiold","lucy_query",{connectionId:"api_db",measures:["orders.row_count"]},session);
      check(!r.isError && Object.values(r.structuredContent.rows[0]).some(n=>Number(n)===6),"SQLite");
      check(r.structuredContent.answer_verifiability?.schema_version==="1","v1");
    }
    const legacy=await sessionFor("apieast","legacy");
    await noSend(async()=>{
      check(!(await listing("apieast",legacy)).includes(A),"legacy widened");
      for(const [name,args] of [[A,direct],["lucy_query",{connectionId:daily.connection_id,measures:query.measures}],
        ["lucy_read_source",{connectionId:daily.connection_id,sourceName:daily.source}]]){
        reject(await request("apieast",name,args,legacy));
      }
    });
  });
}finally{await qa({fault:"none",version:"V1",delay_ms:0})}
