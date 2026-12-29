// Isolated supplemental Public MCP scenarios. Temporarily widen ONLY the UAT
// catalog role, then verify that its precise original allow set is restored.
import {isDeepStrictEqual as same} from "node:util";
import {join,resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {R1_FROZEN_V1_MANIFEST as r1} from "../../smoke/mcp-contract-profiles/manifests.mjs";

const base=fileURLToPath(new URL("../../../",import.meta.url));
const root=resolve(process.env.LUCY_0207_UAT_ROOT || base);
const {login,admin,grant,assign,sessionFor,qa,call,rpc}=await import(pathToFileURL(join(root,"scripts/uat/api-source-mcp/client.mjs")));
const path=join(base,"inbox/uat-api-source-mcp");
mkdirSync(path,{recursive:true,mode:0o700});
const t=()=>Math.round(performance.now());
const stamp=()=>new Date().toISOString();
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const filename=join(path,"compatibility-"+Date.now()+".json");
const report={candidate:process.env.LUCY_0207_CANDIDATE,at:stamp(),digest:sha(readFileSync(fileURLToPath(import.meta.url))),cases:[]};
const save=()=>writeFileSync(filename,JSON.stringify(report,null,2)+"\n",{mode:0o600});
const check=(b,k)=>{if(!b)throw Error("probe."+k)};
const A="data_api_run",B="data_query_run",S="data_schema_get",C="data_catalog_list";
const target={connection_id:"sales_live",source:"daily_net"};
const direct={...target,parameters:{from_date:"2026-12-01",to_date:"2026-12-02"},fields:["day","net_amount"]};
const query={connectionId:target.connection_id,measures:["daily_net.net_amount"]};
const oldSchema={connectionId:target.connection_id,sourceName:target.source};
let count=0;
const request=(...args)=>{count++;return call(...args)};
const payload=r=>{check(!r?.isError && r?.structuredContent,"invalid_success");return r.structuredContent;};
const resultCode=r=>{
  const code=r?.data?.reason??r?.data?.code??r?.error?.code;
  return typeof code==="string"&&/^[a-zA-Z_0-9]{1,60}$/.test(code)?code:"rejected";
};
const reject=(r,why)=>{
  check(r?.isError===true && !r.structuredContent?.rows && !r._meta?.lucy?.answer_verifiability &&
    !JSON.stringify(r).includes('"api-1"'),"unexpected_success");
  const code=resultCode(r);
  check(["source_unavailable","source_not_found","unknown_or_forbidden_connection","tool_forbidden",
    "tool_unclassified","invalid_arguments","unsupported_query_shape","scope_expired","cursor_expired"].includes(code),
  "unexpected_failure_category");
  check(!why||code===why,"rejection_code");
  return code;
};
const safe=e=>/^(probe\.[a-z_]+|tools\/call (http|rpc) -?\d+|(?:GET|PATCH) \/api\/admin\/roles\/apicatalog \d+ [a-zA-Z_0-9]+)$/.test(e.message)?e.message:"unclassified";
async function test(name,expected,fn){
  const item={name,time:stamp()},start=t(),prev=count;
  report.cases.push(item);
  const before=await qa();
  try{await fn(item);item.status=item.status||"PASS";}
  catch(e){item.failure=safe(e);item.status="FAIL";process.exitCode=1}
  const after=await qa();
  item.ms=t()-start;
  item.calls=count-prev;
  item.requests=after.requests-before.requests;
  item.business=after.business-before.business;
  item.writes=after.writes-before.writes;
  if(item.requests!==expected||item.business!==expected||item.writes!==0){
    item.status="FAIL";item.accounting="mismatch";process.exitCode=1;
  }
  console.log(item.status,item.name,item.failure||"",item.requests);
  save();
}
function truth(r,connection,scope="华东"){
  const v=payload(r),p=v.answer_verifiability;
  check(p?.schema_version==="api-1"&&p.caliber.scope===scope&&p.sources.length===1&&
    p.sources[0].connection_id===connection&&p.sources[0].source===target.source&&
    v.rows?.map(row=>row.net_amount).join("/")===(scope==="华东"?"100.10/0.00":"900.90/1.10")&&same(p,r._meta?.lucy?.answer_verifiability),"wrong_source");
}
async function catalog(){
  const alias="apicatalog";
  const role=async()=> (await admin("/api/admin/roles/"+alias)).role.allow;
  await login();
  const before=await role(),gs=before.api_sources;
  const active=(await admin("/api/admin/api-sources")).assets.find(x=>x.active?.contract?.connection_id==="load_1"&&
    x.active.contract.source===target.source)?.active;
  check(active&&gs.length===3&&!gs.some(g=>g.asset_id===active.asset_id),"fixture");
  const cross=grant(active,"A",["华西"]);
  const peer={...target,connection_id:"load_1"};
  const expected=["sales_live.daily_net","sales_live.order_state","sales_live.paged_net","api_db.orders","api_db.people"];
  const tags=page=>page.sources.map(s=>s.connection_id+"."+s.source);
  const pages=async(session,names,record)=>{
    let cursor;
    const received=[];
    record.sizes=[];
    for(let n=0;n<6;n++){
      const p=payload(await request(alias,C,{limit:2,cursor},session));
      check(p.limit===2&&p.total===names.length&&p.sources.length<=2,"page_size");
      received.push(...tags(p));
      record.sizes.push(p.sources.length);
      if(!p.has_more){check(p.next_cursor===null,"terminal");break}
      check(p.next_cursor&&p.next_cursor!==cursor,"cursor");
      cursor=p.next_cursor;
    }
    check(same(received,names),"catalog_union");
    record.unique=new Set(received).size;
    return cursor;
  };
  const session=await sessionFor(alias);
  let cursor;
  report.originalRoleDigest=sha(JSON.stringify(before));
  await test("04-original-catalog",0,async r=>{
    cursor=await pages(session,expected,r);
    // A mixed DB/API role can take the DB-only path for an unrecognized
    // connection. Compare the unknown and unauthorized outcomes on that same
    // channel. Both must reject without disclosing an API definition.
    r.sameNameDenied=reject(await request(alias,S,peer,session));
    r.unknown=reject(await request(alias,S,{...peer,connection_id:"no_such_asset"},session));
    check(r.unknown!=="rejected"&&r.unknown===r.sameNameDenied,"schema_distinction");
  });
  try{
    await assign(alias,[...gs,cross]);
    check(same((await role()).api_sources,[...gs,cross]),"widen");
    const current=await sessionFor(alias);
    let oldCursor;
    await test("04-same-name-pages",0,async r=>{
      r.stale=reject(await request(alias,C,{limit:2,cursor},session),"cursor_expired");
      oldCursor=await pages(current,["load_1.daily_net",...expected],r);
      const matching=payload(await request(alias,C,{query:target.source,limit:2},current));
      check(same(tags(matching),["load_1.daily_net","sales_live.daily_net"]),"query_filter");
      const scopes=[];
      for(const q of [peer,target]){
        const restricted=payload(await request(alias,C,{connection_id:q.connection_id,query:q.source,limit:2},current));
        check(same(tags(restricted),[q.connection_id+"."+q.source]),"connection_filter");
        const d=payload(await request(alias,S,q,current)).sources;
        check(d.length===1&&d[0].connection_id===q.connection_id&&d[0].source===q.source,"exact_schema");
        check(d[0].scope_options.length===1,"one_option");
        scopes.push(d[0].scope_options[0]);
      }
      check(scopes[0].scope==="华西"&&scopes[1].scope==="华东","separate_scopes");
      for(const [i,q] of [peer,target].entries())
        reject(await request(alias,A,{...direct,...q,scope_id:scopes[1-i].scope_id},current),"scope_expired");
      r.crossDenied=2;
      reject(await request(alias,S,{connection_id:peer.connection_id,sources:[peer.source,"order_state"]},current),"source_unavailable");
    });
    await test("04-same-name-results",2,async()=>{
      for(const q of [peer,target])truth(await request(alias,A,{...direct,...q},current),q.connection_id,q===peer?"华西":"华东");
    });
    await assign(alias,gs);
    await test("04-restore-cursor",0,async r=>{
      r.stale=reject(await request(alias,C,{limit:2,cursor:oldCursor},current),"cursor_expired");
      r.denied=reject(await request(alias,A,{...direct,...peer},current),"source_unavailable");
      r.unknown=reject(await request(alias,A,{...direct,connection_id:"not_visible"},current),"source_unavailable");
      await pages(current,expected,r);
    });
    await test("04-restored-allowed",1,async()=>truth(await request(alias,A,direct,current),target.connection_id));
  }finally{
    if(!same(await role(),before))await assign(alias,gs);
    const final=await role();
    report.restored=same(before,final);
    report.restoredRoleDigest=sha(JSON.stringify(final));
    save();
    check(report.restored,"restore");
  }
}

async function initialize(alias,profile,item){
  const hello=await rpc(alias,"initialize",{protocolVersion:"2025-03-26",capabilities:{},
    clientInfo:{name:"api-compat-uat",version:"1"}},{profile});
  check(!!hello.session,"session");
  const options={session:hello.session,profile};
  item.gateway=hello.result?.serverInfo?.name==="semantic-mcp-gateway";
  item.protocol=hello.result?.protocolVersion;
  check(item.gateway&&item.protocol==="2025-03-26","initialize");
  await rpc(alias,"notifications/initialized",{},options);
  const tools=(await rpc(alias,"tools/list",{},options)).result.tools;
  item.listed=tools.map(t=>t.name).sort();
  check(new Set(item.listed).size===item.listed.length,"duplicate_tools");
  return options;
}

async function profiles(){
  const aliases=["apiold","apieast"];
  for(const alias of aliases){
    for(const profile of [undefined,"legacy"]){
      const label=alias+"_"+(profile||"default");
      // REQ-0218 D2: on the fresh, inactive, billable session the registration
      // tool is visible even though the role has no explicit begin grant.
      const expected=profile?["lucy_catalog","lucy_read_source","lucy_query","lucy_continue_question","lucy_begin_question"]:
        [C,S,B,"data_session_continue","data_session_begin",...(alias==="apieast"?[A]:[])];
      await test("14-initialize-"+label,0,async item=>{
        const options=await initialize(alias,profile,item);
        item.missing=expected.filter(n=>!item.listed.includes(n));
        item.extra=item.listed.filter(n=>!expected.includes(n));
        const packet=await request(alias,"lucy_query",{connectionId:"api_db",measures:["orders.row_count"]},options);
        const v=payload(packet);
        item.v1=v.answer_verifiability?.schema_version==="1";
        item.dbTruth=v.rows?.length===1&&Object.values(v.rows[0]).some(n=>Number(n)===6);
        check(item.v1&&item.dbTruth,"db_control");
        if(!profile){
          const db=payload(await request(alias,B,{connection_id:"api_db",measures:["orders.row_count"]},options));
          item.canonicalDb=db.answer_verifiability?.schema_version==="1"&&db.rows?.length===1&&
            Object.values(db.rows[0]).some(n=>Number(n)===6);
          check(item.canonicalDb,"canonical_db");
        }
        check(!item.missing.length&&!item.extra.length,"tool_set");
      });
    }
  }
  await test("14-r1-prerequisites",0,async item=>{
    await initialize("apiold",r1.toolProfileHeader,item);
    item.expected=r1.expectedTools.map(t=>t.name).sort();
    item.missing=item.expected.filter(n=>!item.listed.includes(n));
    item.extra=item.listed.filter(n=>!item.expected.includes(n));
    item.status="BLOCKED";
    item.reasons=["fixture_only_grants_three_db_tools","no_active_caliber_binding_proof"];
    if(item.listed.includes("lucy_continue_question"))item.reasons.push("question_budget_enabled");
  });
}

async function bypass(){
  const alias="apieast";
  for(const profile of [undefined,"legacy"]){
    const options=await sessionFor(alias,profile);
    const label=profile||"default";
    const unsafe=[
      ["lucy_query",query],
      ["lucy_read_source",oldSchema],
      ["lucy_read_source",{connectionId:target.connection_id,sourceNames:[target.source,"order_state"]}],
      ["lucy_freshness",oldSchema],
      ["lucy_explain_query",query],
      ["data_query_explain",{...target,measures:query.measures}],
      ["data_template_run",{...target,template_id:target.source}],
      ["lucy_report_template",{...oldSchema,templateId:target.source}],
      ["data_detail_fetch",{...target,batch_id:"qa_unavailable"}],
      ["lucy_fetch_detail",{...oldSchema,batchId:"qa_unavailable"}],
      ["wiki_get",{...target,path:"sales_live/daily_net"}],
      ["data_export",{...target,fields:["day"]}],
      [S,{connection_id:target.connection_id,sources:[target.source,"not_visible"]}]
    ];
    if(profile)unsafe.push([A,direct],[S,target],[B,{...target,measures:query.measures}]);
    for(const [i,[tool,args]] of unsafe.entries()){
      await test("14-deny-"+label+"-"+i+"-"+tool,0,async item=>{
        const result=await request(alias,tool,args,options);
        item.reason=reject(result);
      });
    }
    for(const method of ["resources/list","prompts/list"]){
      await test("14-no-secondary-route-"+label+"-"+method,0,async item=>{
        const result=(await rpc(alias,method,{},options)).result;
        const values=result?.[method.split("/")[0]];
        check(Array.isArray(values),"unexpected_protocol");
        item.count=values.length;
        check(!/data_api_run|daily_net|api-1|sales_live/.test(JSON.stringify(values)),"exposed_operation");
      });
    }
    await test("14-protocol-profile-switch-"+label,0,async item=>{
      try {await rpc(alias,"tools/list",{},{session:options.session,profile:profile?"canonical":"legacy"});}
      catch(e){item.rejected=e.message==="tools/list http 400";return check(item.rejected,"switch_status")}
      check(false,"changed_profile");
    });
  }
  await test("14-new-default-positive",1,async()=>{
    const options=await sessionFor(alias);
    truth(await request(alias,A,direct,options),target.connection_id);
  });
}

async function boundaries(){
  for(const alias of ["apiold","apinone"]){
    const session=await sessionFor(alias);
    await test("04-no-grant-"+alias,0,async item=>{
      item.codes=[];
      for(const args of [direct,{...direct,source:"nonexistent"},{...target,parameters:0}]){
        item.codes.push(reject(await request(alias,A,args,session)));
      }
      check(item.codes[0]!=="rejected"&&new Set(item.codes).size===1,"cross_channel_leak");
    });
  }
}

for(const [stage,fn] of Object.entries({catalog,boundaries,profiles,bypass})){
  if(process.argv.length>2&&!process.argv.slice(2).includes(stage))continue;
  try{await fn()}catch(e){
    report.cases.push({name:stage,status:"FAIL",failure:safe(e)});
    process.exitCode=1;
    console.log("FAIL",stage,safe(e));
  }
}
report.end=stamp();
save();
console.log(filename);
