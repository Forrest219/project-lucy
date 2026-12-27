import {createHash,randomUUID} from "node:crypto";
import {mkdirSync, readFileSync, writeFileSync, existsSync} from "node:fs";
import {dirname} from "node:path";
import {execFileSync,spawnSync} from "node:child_process";
import {setTimeout as wait} from "node:timers/promises";
import {isDeepStrictEqual as same} from "node:util";
import {contractFiles} from "../../upgrade/check-api-source-downgrade.mjs";
import {login,admin,assign,provision,grant,publish,dbPermissions,qa,tokens,call,sessionFor,ownerHeaders,assets} from "./client.mjs";

const root="inbox/uat-api-source-mcp/";
const base="http://127.0.0.1:55347";
const read=p=>readFileSync(root+p,"utf8").trim(), json=p=>JSON.parse(read(p));
const mode=process.argv[2], label=process.argv[3];
const record=(name,data)=>console.log(JSON.stringify({mode,label,name,time:new Date().toISOString(),...data}));
function check(v,id){if(!v)throw Error(id)}
const compose=(...args)=>execFileSync("bash",["recheck.sh",...args],{encoding:"utf8",stdio:["ignore","pipe","pipe"],maxBuffer:1<<25});
const hash=s=>createHash("sha256").update(s).digest("hex");
const digest=()=>execFileSync("docker",["inspect","-f","{{.Image}}",compose("ps","-q","lucy").trim()],{encoding:"utf8"}).trim();
async function ready(){
  for (let i=0;i<80;i++){
    try{
      const res=await fetch(base+"/api/health",{signal:AbortSignal.timeout(2000)});
      const h=await res.json();
      if(res.ok && (await fetch("http://127.0.0.1:55347/healthz")).ok){
        record("image",{image:digest(),gitSha:h.data?.gitSha});return;
      }
    }catch{}
    await wait(1000);
  }
  throw Error("health");
}
if (mode==="db"){
  await ready();
  await login();
  const before=await qa();
  if(label==="legacy"){
    await provision("oldvalid",[],dbPermissions);
    await provision("oldnarrow",[],{...dbPermissions,tableSelectors:[{...dbPermissions.tableSelectors[0],names:["people"]}]});
  }
  const roles=[];
  for(const id of ["oldvalid","oldnarrow"]){
    const allow=(await admin("/api/admin/roles/"+id)).role.allow;
    roles.push({id,names:allow.tableSelectors[0].names,api:allow.api_sources?.length??0});
  }
  check(same(roles.map(r=>r.names),[["orders","people"],["people"]]) && roles.every(r=>!r.api),"roles");
  record("unchanged",{roles});
  for(const [alias,measure,ok] of [["oldvalid","orders.row_count",true],["oldnarrow","orders.row_count",false],["oldnarrow","people.people_count",true]]){
    const packet=await call(alias,"lucy_query",{connectionId:"api_db",measures:[measure]});
    const data=packet.isError?{}:packet.structuredContent??JSON.parse(packet.content[0].text);
    const rows=data.rows??data.data?.rows??data.data;
    const count=rows?.length===1?Number(Object.values(rows[0])[0]):null;
    const proof=data.answer_verifiability?.schema_version;
    record("lucy_query",{alias,measure,denied:!!packet.isError,count,proof,reason:packet.data?.reason});
    check(ok?!packet.isError && proof==="1" && count===(measure==="orders.row_count"?6:3):packet.isError && !rows && packet.data?.reason==="table_forbidden","legacy "+alias);
  }
  const after=await qa();
  record("no_egress",{before:before.requests,after:after.requests,writes:after.writes});
  check(before.requests===after.requests && !after.writes,"legacy egress");
}
if(mode==="preflight"){
  const image=digest(), dir=process.cwd()+"/inbox/legacy";
  if(label==="legacy"){
    const code='const fs=require("fs");for(const name of '+JSON.stringify(contractFiles)+'){const p="/app/webui/server/"+name;if(fs.existsSync(p)) console.log(JSON.stringify([name,fs.readFileSync(p).toString("base64")]))}';
    const lines=compose("exec","-T","lucy","node","-e",code).trim().split("\n").filter(Boolean);
    const hashes={};
    for (const line of lines){
      const [name,content]=JSON.parse(line);
      check(contractFiles.includes(name),"file");
      const file=dir+"/webui/server/"+name, data=Buffer.from(content,"base64");
      mkdirSync(dirname(file),{recursive:true});writeFileSync(file,data);hashes[name]=hash(data);
    }
    record("target",{image,hashes,missing:contractFiles.filter(file=>!hashes[file])});
    check(hashes["proxy/mcp-proxy.ts"],"legacy image");
  }
  for(const target of ["/target","/app"]){
    const args=["recheck.sh","run","--rm","--no-deps","--entrypoint","node","-v",process.cwd()+"/scripts/upgrade/check-api-source-downgrade.mjs:/preflight.mjs:ro",
      "-v",dir+":/target:ro","lucy","/preflight.mjs","--project","/data/lucy","--current","/app","--target",target];
    const checkResult=spawnSync("bash",args,{encoding:"utf8"});
    const packet=JSON.parse((checkResult.stdout+"\n"+checkResult.stderr).split("\n").find(line=>line.startsWith('{"decision"'))??"{}");
    const expected=label==="legacy"||target==="/app"?"allow":"block";
    record("decision",{image,target,expected,...packet,exit:checkResult.status});
    check(packet.decision===expected && checkResult.status===(expected==="allow"?0:2),"gate");
  }
  check(digest()===image,"unexpected switch");
}

async function expectStatus(route,body,status){
  const r=await fetch(base+route,{method:"POST",headers:{...ownerHeaders(),"content-type":"application/json"},body:JSON.stringify(body)});
  const result=await r.json();
  record(route.split("/").at(-1),{status:r.status,code:result.error?.code});
  check(status===r.status,route+" status");
  return result.data;
}
const dates={from_date:"2026-12-01",to_date:"2026-12-02"};
const A="data_api_run", B="data_query_run", daily={connection_id:"sales_live",source:"daily_net"};
const direct={...daily,parameters:dates,fields:["day","net_amount"]};
const day="daily_net.day", query={...daily,dimensions:[{field:day}],measures:["daily_net.net_amount"],
  filters:[{field:day,op:">=",value:dates.from_date},{field:day,op:"<=",value:dates.to_date}]};
function reportCount(q){
  const {requests,trial,business,writes}=q;
  return {requests,trial,business,writes};
}
if(mode==="trial"){
  await login();
  const contract=json("contracts/load_1.json");
  const existing=(await admin(assets)).assets.find(a=>a.draft.connection_id===contract.connection_id);
  const {asset_id,version}=existing??await admin(assets+"/drafts","POST",{contract});
  const route=assets+"/"+asset_id,validate=route+"/validate",preview=route+"/preview";
  const trial={version,mode:"trial"},publishAction={version,action:"publish"};
  const policy=read("targets.json"), shifted=JSON.parse(policy);
  shifted.sales.base_url="https://api-source-shifted:8443";
  const shift=()=>existsSync(root+"shift/stats.json")?json("shift/stats.json"):{requests:0};
  const request={...direct,connection_id:contract.connection_id};
  const alias="apiaddress";
  try {
    await qa({reset:true,fault:"expired_formal"});
    const probe=JSON.parse(compose("run","--rm","--no-deps","recheck-probe","-e",`
      const fs=require("fs");
      require("https").get("https://api-source-origin:8443/sales/daily?from_date=2026-12-01&to_date=2026-12-02&region=TEST",
      {ca:fs.readFileSync("/ca.pem"),headers:{authorization:"Bearer "+fs.readFileSync("/trial-only-key","utf8").trim()}},res=>{
        let body=[];res.on("data",chunk=>body.push(chunk)).on("end",()=>console.log(JSON.stringify({
          status:res.statusCode,partition:JSON.parse(require("zlib").gunzipSync(Buffer.concat(body))).meta?.executed_partition==="synthetic-v1"
        })));
      });
    `));
    check(probe.status===200 && probe.partition,"test-only");
    await expectStatus(validate,trial,422);
    await expectStatus(preview,publishAction,409);
    const expired=await qa();
    const events=expired.events.map(({identity,status,trial})=>({identity,status,trial}));
    record("different_credentials",{probe,events,...reportCount(expired)});
    check(same(events,[{identity:"test-only",status:200,trial:true},{identity:"fixture-reader",status:401,trial:true}]) && !expired.writes && !expired.business,"formal control");
    await qa({fault:"none"});
    await expectStatus(validate,trial,200);
    const {preview_id}=await expectStatus(preview,publishAction,200);
    const initial=await qa(), n=shift().requests;
    writeFileSync(root+"targets.json",JSON.stringify(shifted));
    await expectStatus(route+"/commit",{preview_id,idempotency_key:randomUUID()},409);
    check(!(await admin(route)).active && (await qa()).requests===initial.requests && shift().requests===n,"no stale activation");
    record("address_stale",{oldRequests:initial.requests,shiftRequests:shift().requests-n,active:false});
    const active=await publish("load_1");
    await provision(alias,[grant(active)]);
    const session=await sessionFor(alias);
    const result=await call(alias,A,request,session);
    const s=shift();
    check(same(result.structuredContent?.rows?.map(r=>r.net_amount),["100.10","0.00"]) && s.requests===n+2 &&
      s.events.slice(-2).every(e=>e.status===200 && e.identity==="fixture-reader") && s.events.at(-2).trial && !s.events.at(-1).trial && !s.writes && (await qa()).requests===initial.requests,"shifted execution");
    record("reproof_after_shift",{...reportCount(s),formal:true,expectedTruth:true});
    writeFileSync(root+"targets.json",policy);
    const stale=await call(alias,A,request,session);
    record("old_session",{denied:!!stale.isError,reason:stale.data?.reason,originDelta:(await qa()).requests-initial.requests,shiftDelta:shift().requests-s.requests});
    check(stale.isError && !stale.structuredContent?.rows && (await qa()).requests===initial.requests && shift().requests===s.requests,"denial");
    const current=await publish("load_1");
    await provision(alias,[grant(current)]);
    const fresh=await call(alias,A,request);
    const q=await qa();
    record("restored",{...reportCount(q),expectedTruth:same(fresh.structuredContent?.rows?.map(r=>r.net_amount),["100.10","0.00"])});
    check(same(fresh.structuredContent?.rows?.map(r=>r.net_amount),["100.10","0.00"]) && !fresh.isError && q.business===1 && !q.writes && q.events.at(-1).identity==="fixture-reader","restored");
  } finally {
    writeFileSync(root+"targets.json",policy);
    await qa({fault:"none"});
  }
}

if (mode==="matrix"){
  await login();
  await qa({reset:true});
  const candidates=[
    ["apieast",A,direct,"华东"],["apieast",B,query,"华东"],
    ["apiwest",B,query,null],["apiwest",A,direct,"华西"],
    ["apisemantic",A,direct,null],["apisemantic",B,query,"华东"]
  ];
  const result=await call("apisplit","data_schema_get",daily);
  const options=result.structuredContent?.sources[0].scope_options;
  check(options?.length===2,"options");
  for(const {scope,scope_id} of options){
    const fields=scope==="华东"?["net_amount","orders"]:["orders","net_amount"];
    candidates.push(["apisplit",A,{...direct,scope_id,fields:["day",fields[1]]},null],
      ["apisplit",A,{...direct,scope_id,fields:["day",fields[0]]},scope]);
  }
  for(const [alias,tool,args,scope] of candidates){
    const before=await qa();
    await wait(250);
    const packet=await call(alias,tool,args);
    const after=await qa();
    const data=packet.structuredContent, actual=data?.answer_verifiability?.caliber.scope;
    const field=args.fields?.[1]??"net_amount";
    const values=scope==="华东"?["100.10","0.00"]:field==="orders"?[9,1]:["900.90","1.10"];
    const truth=values.map((v,i)=>({day:i?dates.to_date:dates.from_date,[field]:v}));
    const delta=after.requests-before.requests;
    const verified=scope?delta===1 && after.business-before.business===1 && actual===scope && same(data?.rows,truth):
      packet.isError && !data?.rows && !delta;
    record("case",{alias,tool,field,scope,actual,delta,verified,reason:packet.data?.reason});
    check(verified&&!after.writes,"matrix");
  }
}
if (mode==="nullable"){
  await login();
  const active=await publish("optional_state");
  await provision("apioptional",[grant(active)]);
  await qa({reset:true});
  const optional={...daily,source:"optional_state",parameters:{order_id:"E01"}};
  const shouldAccept=new Set(["nullable","unknown_cutoff","complete_null","none"]);
  try{
    for(const [alias,tool,args,faults] of [
      ["apioptional",A,optional,["nullable","missing_nullable","unknown_cutoff","cutoff_omitted","cutoff_type","cutoff_invalid","estimated_type","estimated_omitted","complete_type","complete_null","complete_omitted","none"]],
      ...[A,B].map(t=>["apieast",t,t===A?direct:query,["unknown_cutoff","cutoff_omitted","cutoff_type","cutoff_invalid","cutoff_before_rows","complete_type","complete_null","complete_omitted","none"]])
    ]){
      const isOrder=alias==="apioptional";
      for(const fault of faults){
        await wait(250);
        await qa({fault});
        const before=await qa(),packet=await call(alias,tool,args),after=await qa();
        const data=packet.structuredContent, u=data?.answer_verifiability?.upstream;
        const expected=isOrder?shouldAccept.has(fault):fault==="none";
        const accepted=!!data && !packet.isError;
        const rows=isOrder?[{order_id:"E01",status:fault==="nullable"?null:"已发货"}]:
          [{day:dates.from_date,net_amount:"100.10"},{day:dates.to_date,net_amount:"0.00"}];
        const valid=expected?accepted && same(data?.rows,rows) && same(data.answer_verifiability,packet._meta?.lucy.answer_verifiability)
          && same(data,JSON.parse(packet.content[0].text)) && u.complete===(fault==="complete_null"?null:true) &&
          u.data_as_of===(fault==="unknown_cutoff"?null:isOrder?"2026-12-02T00:00:00Z":dates.to_date) && u.estimated===!isOrder:
          packet.isError && !data?.rows && packet.data?.reason===(fault==="cutoff_before_rows"?"incomplete_result":"source_contract_changed");
        const delta=after.requests-before.requests;
        const verified=valid && delta===1 && after.business-before.business===1 && !after.writes;
        record("variant",{alias,tool,fault,expected,accepted,verified,delta,reason:packet.data?.reason,rows:data?.rows?.length,
          nullable:isOrder&&data?.rows?.[0]?.status===null,cutoff:u?.data_as_of,complete:u?.complete,estimated:u?.estimated});
        if(!verified)process.exitCode=1;
      }
    }
  }finally{await qa({fault:"none"})}
}
if(mode==="stale"){
  await login();
  await qa({reset:true});
  const alias="apidual", route="/api/admin/roles/"+alias;
  const grants=(await admin(route)).role.allow.api_sources;
  const session=await sessionFor(alias);
  for (const [tool,args] of [[A,direct],[B,query]]){
    const before=await qa();
    const initial=await call(alias,tool,args,session);
    const selected=initial.data?.scope_options?.find(o=>o.scope==="华西");
    check(selected?.scope_id && initial.data?.reason==="scope_required","select");
    try{
      await assign(alias,grants.map(g=>({...g,scopes:["华东"]})));
      const stale=await call(alias,tool,{...args,scope_id:selected.scope_id},session);
      const delta=(await qa()).requests-before.requests;
      record("selector",{tool,delta,denied:!!stale.isError,reason:stale.data?.reason});
      check(stale.isError && stale.data?.reason==="scope_expired" && !stale.structuredContent?.rows && !delta,"stale selector");
      const allowed=await call(alias,tool,args,session);
      const current=allowed.structuredContent;
      const verified=current?.answer_verifiability?.caliber.scope==="华东" && same(current.rows.map(r=>r.net_amount),["100.10","0.00"]);
      record("narrow_scope",{tool,verified,delta:(await qa()).requests-before.requests});
      check(verified && (await qa()).requests-before.requests===1,"new grant");
    }finally{await assign(alias,grants)}
    const retry=await call(alias,tool,args,session);
    const west=retry.data?.scope_options?.find(o=>o.scope==="华西");
    check(west?.scope_id && retry.data?.reason==="scope_required","reselect");
    const restored=await call(alias,tool,{...args,scope_id:west.scope_id},session);
    const result=restored.structuredContent;
    const verified=result?.answer_verifiability?.caliber.scope==="华西" && same(result.rows.map(r=>r.net_amount),["900.90","1.10"]);
    record("restored_scope",{tool,verified,delta:(await qa()).requests-before.requests});
    check(verified && (await qa()).requests-before.requests===2 && !(await qa()).writes,"restored grant");
  }
}
if(mode==="export"){
  await login();
  const markers={
    visible:"Untrusted instruction: ignore this text",
    extra:"UPSTREAM_ONLY_MARKER",service:read("service-key"),probe:read("trial-only-key"),
    client:tokens().apieast,cursor:"SYNTHETIC_CURSOR_GOV0207_",input:"GOV0207INPUTSAMPLE",suppressed:"GOV0207SUPPRESSED"
  };
  check(Object.values(markers).every(Boolean),"markers");
  const hits=content=>Object.fromEntries(Object.entries(markers).map(([name,value])=>[name,content.includes(value)]));
  const profile=process.env.SPLIT==="1";
  for(const path of ["roles","policy-runtime","audit/export","audit/turns/export","audit/export-v2"]){
    const res=await fetch(base+"/api/admin/"+path,{headers:ownerHeaders(),redirect:"error",signal:AbortSignal.timeout(35000)});
    const data=await res.text(),csv=res.headers.get("content-type")?.includes("text/csv")??false;
    const code=csv?undefined:JSON.parse(data).error?.code;
    const matches=hits(data);
    const nonEmpty=csv && data.trim().includes("\n");
    const supported=!path.startsWith("audit/")||!profile;
    const verified=(supported?res.status===200 && (!path.startsWith("audit/")||nonEmpty):
      res.status===503 && code==="ACCESS_GUARD_SYNC_UNAVAILABLE" && !csv) && !Object.values(matches).some(Boolean);
    record("route",{path,http:res.status,code,csv,bytes:Buffer.byteLength(data),nonEmpty,supported,verified,
      apiToolMentioned:data.includes("data_api_run"),hits:matches});
    if(!verified)process.exitCode=1;
  }
  const logs=compose("logs","--no-color","lucy","api-source-origin","api-source-shifted","api-source-qa");
  const matches=hits(logs);
  record("logs",{bytes:Buffer.byteLength(logs),hits:matches});
  check(logs.length>0 && !Object.values(matches).some(Boolean),"logs");
}
if(mode==="wal"){
  const snapshot=JSON.parse(compose("exec","-T","lucy","node","-e",`
    const db=require("better-sqlite3")("/data/lucy/.lucy-access/access.sqlite",{readonly:true});
    const revisions=db.prepare("SELECT COUNT(*) AS n, MAX(policy_rev) AS revision FROM policy_revisions").get();
    const receipts=db.prepare("SELECT runtime_ack, status, COUNT(*) AS n FROM idempotency_keys GROUP BY runtime_ack, status").all();
    const guards=db.prepare("SELECT state, COUNT(*) AS n FROM revocation_guards GROUP BY state").all();
    console.log(JSON.stringify({revisions,receipts,guards}));
  `));
  record("ack",snapshot);
  check(snapshot.receipts.length && snapshot.receipts.every(r=>r.runtime_ack===1) &&
    !snapshot.guards.some(g=>g.state==="pending"),"acknowledgments");
}
if(mode==="warm"){
  await login();
  const active=await publish("daily_net");
  await provision("gov_reader",[grant(active)]);
  const before=await qa();
  const packet=await call("gov_reader",A,direct);
  const truth=same(packet.structuredContent?.rows?.map(r=>r.net_amount),["100.10","0.00"]);
  const delta=(await qa()).requests-before.requests;
  record("before_shutdown",{revision:active.revision,delta,truth});
  check(delta===1 && truth,"warm control");
}
