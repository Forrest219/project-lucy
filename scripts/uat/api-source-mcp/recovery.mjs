import {spawnSync} from "node:child_process";
import {createHash,randomUUID} from "node:crypto";
import {readFileSync,writeFileSync,existsSync} from "node:fs";
import {setTimeout as delay} from "node:timers/promises";
import {admin,login,qa,call,sessionFor,ownerHeaders,provision,publish,grant,tokens} from "./client.mjs";
const web="http://127.0.0.1:55347", mode=process.argv[2], label=process.argv[3];
const root="inbox/uat-api-source-mcp/", read=n=>readFileSync(root+n,"utf8").trim();
const record=(name,data)=>console.log(JSON.stringify({at:new Date().toISOString(),mode,label,name,...data}));
const check=(ok,why)=>{if(!ok)throw Error(why)};
const sha=s=>createHash("sha256").update(s).digest("hex");
function compose(args,input){
  const result=spawnSync("bash",["recheck.sh",...args],{input,encoding:"utf8",timeout:120000,maxBuffer:32*1024*1024});
  if(result.status!==0)throw Error("compose "+args[0]+" failed "+result.status);
  return result.stdout.trim();
}
const project=process.env.RECHECK_PROJECT,candidate=process.env.CANDIDATE;
check(/^lucy0207recheckc[89][a-z0-9]{0,6}$/.test(project) && /^[a-f0-9]{40}$/.test(candidate),"isolated project and full candidate required");
const config=JSON.parse(compose(["config","--format","json"]));
check(config.name===project && config.services.lucy.image===process.env.IMAGE &&
  config.volumes["lucy-sqlite-demo-data"].name===project+"_lucy-sqlite-demo-data" &&
  config.services.lucy.ports.every(p=>p.host_ip==="127.0.0.1" && ["55347","57347"].includes(String(p.published))),"isolation");
const auditInit=`
  const db=new (require("better-sqlite3"))("/data/lucy/.ktx-ui/audit.sqlite",{fileMustExist:true,timeout:3000});
  const output=value=>process.stdout.write(JSON.stringify(value));
`;
function live(code){
  return JSON.parse(compose(["exec","-T","-w","/app/webui","lucy","node","-"],auditInit+code));
}
const container=()=>compose(["ps","-q","lucy"]);
const uid=()=>{
  const cid=container();
  check(!!cid,"no service");
  const data=JSON.parse(spawnSync("docker",["inspect",cid],{encoding:"utf8"}).stdout)[0];
  check(data.Config.Labels["com.docker.compose.project"]===project && data.Config.Labels["com.docker.compose.service"]==="lucy" &&
    data.Mounts.some(m=>m.Destination==="/data/lucy" && m.Name===project+"_lucy-sqlite-demo-data"),"wrong volume");
  return {image:data.Image,split:data.Config.Env.includes("LUCY_SPLIT_READONLY_TEST=1"),wal:data.Config.Env.includes("LUCY_SPLIT_WAL_READONLY_TEST=1")};
};
async function ready(){
  for(let i=0;i<100;i++){
    let current;
    try{
      const r=await fetch(web+"/api/health",{signal:AbortSignal.timeout(1200)});
      if(r.ok)current=(await r.json()).data.gitSha;
    }catch{}
    if(current){
      check(current===candidate,"candidate");
      const info=uid();
      check(info.split===(process.env.SPLIT==="1"),"profile");
      record("ready",{gitSha:current,...info});
      return;
    }
    await delay(1000);
  }
  throw Error("health timeout");
}
const page={connection_id:"sales_live",source:"paged_net",parameters:{from_date:"2026-12-01",to_date:"2026-12-02"},fields:["day","net_amount"]};
const ask=()=>call("govsc12","data_api_run",page);
const correct=r=>!r.isError && JSON.stringify(r.structuredContent?.rows?.map(x=>x.net_amount))==='["100.10","0.00"]';
const journal=()=>live(`output(db.prepare("SELECT rowid AS n,trace_id,state,attempts,row_count FROM api_source_delivery ORDER BY rowid DESC LIMIT 1").get())`);
const traceInfo=r=>({n:r.n,state:r.state,attempts:r.attempts,row_count:r.row_count,digest:sha(r.trace_id).slice(0,16)});
function eventWitness(q){
  return q.events.map(e=>{
    check(e.route==="/sales/paged" && !e.trial && e.matched && e.identity==="fixture-reader","unexpected fixture caller");
    return {page:e.page,received:e.received,ended:e.ended,status:e.status??"active",
      requestDigest:sha(JSON.stringify([e.route,e.page,e.received])).slice(0,16)};
  });
}
function clientFailure(err){
  const known=["UND_ERR_SOCKET","ECONNRESET","EPIPE","ECONNABORTED"];
  const code=[err?.code,err?.cause?.code].find(value=>known.includes(value));
  // Only classify verified socket errors as disconnects. Never retain exception messages.
  return {disconnected:!!code,transportError:code??"unclassified",observedAt:new Date().toISOString()};
}
async function crash(phase){
  const prepared=phase==="prepared";
  await qa({reset:true,delay_ms:prepared?0:2300});
  const prior=journal(),observation=sha(randomUUID()).slice(0,16);
  const drop="DROP TRIGGER IF EXISTS uat0207_hold_c8";
  const sql=s=>live("db.exec("+JSON.stringify(s)+");output(true)");
  if(prepared)sql("CREATE TRIGGER uat0207_hold_c8 BEFORE UPDATE OF state ON api_source_delivery WHEN NEW.state='written' BEGIN SELECT RAISE(ABORT,'synthetic_terminal_gate'); END");
  let killed=false;
  try{
    const response=ask().then(r=>{
      const trace=r?._meta?.lucy?.traceId;
      const dates=r.structuredContent?.rows?.map(row=>row.day);
      const valid=correct(r) && JSON.stringify(dates)==='["2026-12-01","2026-12-02"]';
      return {success:valid,error:!!r.isError,rows:r.structuredContent?.rows?.length,
        traceDigest:trace?sha(trace).slice(0,16):null,observedAt:new Date().toISOString()};
    },clientFailure);
    if(prepared)check((await response).success,"client expected prepared success");
    else {
      const start=Date.now();
      while((await qa()).active!==1 && Date.now()-start<1700)await delay(15);
    }
    const current=journal(), before=await qa();
    record("kill_requested",{...traceInfo(current),observation,prior:prior.n,events:eventWitness(before),active:before.active,sends:before.business});
    check(current.n===prior.n+1 && current.state===phase && before.business===(prepared?2:1) &&
      before.active===(prepared?0:1),"wrong interruption boundary");
    compose(["kill","-s","SIGKILL","lucy"]);
    killed=true;
    const client=await response;
    record("client",{observation,...client});
    check(prepared?client.success && client.traceDigest===traceInfo(current).digest:client.disconnected,"client");
    check(!container(),"stopped");
    compose(["start","lucy"]);
    await ready();
    if(prepared)sql(drop);
    await delay(2000);
    const resumed=journal(),after=await qa();
    const same=resumed.n===current.n && resumed.trace_id===current.trace_id && resumed.state===phase && current.attempts===resumed.attempts;
    record("same_journal",{...traceInfo(resumed),observation,events:eventWitness(after),same,sends:after.business,writes:after.writes,active:after.active});
    check(same && after.business===before.business && !after.writes && !after.active,"unknown delivery replayed");
    await qa({fault:"disconnect",delay_ms:0});
    const denied=await ask();
    check(denied.isError && !denied.structuredContent?.rows,"stale rows");
    await qa({fault:"none"});
    await delay(300);
    const fresh=await ask(),final=await qa();
    const verified=correct(fresh) && final.business-after.business===3 && !final.writes;
    record("fresh_request",{down:denied.data?.reason,deniedNoRows:true,verified,additional:final.business-after.business,writes:final.writes});
    check(verified,"recovery");
  }finally{
    if(killed && !container()){compose(["start","lucy"]);await ready()}
    if(prepared)sql(drop);
    await qa({fault:"none",delay_ms:0});
  }
}
if(mode==="offline"){
  check(!container(),"offline only");
  const code=readFileSync(new URL("./offline-proof.mjs",import.meta.url),"utf8");
  const result=JSON.parse(compose(["run","--rm","--no-deps","-T","-w","/app/webui","--entrypoint","node","lucy","--input-type=module","-"],code));
  record("projection",result);
  check(result.verified,"projection");
}else{
  await ready();
  if(mode==="bootstrap"){
    await login();
    await provision("govsc12",[grant(await publish("paged_net")),grant(await publish("order_state"))]);
    check(correct(await ask()),"paging control");
    record("ordinary_provision",{verified:true});
  } else if(mode==="crash")await crash(label);
  else if(mode==="ready")record("runtime",{running:true});
}

if(mode==="reference"){
  const session=await sessionFor("govsc12");
  const packet=await call("govsc12","data_api_run",{connection_id:"sales_live",source:"order_state",parameters:{order_id:"E01"},question:"C8AUDITQUESTION 这笔订单的状态？"},session);
  check(packet.structuredContent?.rows?.[0]?.status==="已发货","source truth");
  const trace=packet._meta.lucy.traceId;
  check(typeof trace==="string" && trace.length>12,"trace");
  await delay(1000);
  const ref=live(`const t=${JSON.stringify(trace)};
    const row=db.prepare("SELECT id,trace_id,lucy_turn_id FROM access_log WHERE trace_id=? AND tool='data_api_run' AND user_id='govsc12'").get(t);
    const delivery=db.prepare("SELECT state,attempts,row_count FROM api_source_delivery WHERE trace_id=?").get(t);
    output({row,delivery});`);
  check(ref.row?.lucy_turn_id && ref.delivery?.state==="written" && ref.delivery.attempts===1 && ref.delivery.row_count===1,"matching call");
  writeFileSync(root+"reference.json",JSON.stringify(ref.row),{mode:0o600});
  record("reference",{digest:sha(trace).slice(0,16),turn:sha(ref.row.lucy_turn_id).slice(0,16),...ref.delivery});
}
if(mode==="csv"){
  await login();
  const ref=JSON.parse(read("reference.json"));
  const values={visible:"Untrusted instruction: ignore this text",hidden:"UPSTREAM_ONLY_MARKER",
    service:read("service-key"),trial:read("trial-only-key"),client:tokens().govsc12,cursor:"SYNTHETIC_CURSOR_GOV0207_",input:"GOV0207INPUTSAMPLE"};
  const matches=data=>Object.fromEntries(Object.entries(values).map(([name,v])=>[name,!!v && data.includes(v)]));
  const split=process.env.SPLIT==="1";
  for(const path of ["export","turns/export","export-v2"]){
    const res=await fetch(web+"/api/admin/audit/"+path,{headers:ownerHeaders(),redirect:"error",signal:AbortSignal.timeout(40000)});
    const data=await res.text(), csv=res.headers.get("content-type")?.includes("text/csv")??false, hits=matches(data);
    const code=csv?undefined:JSON.parse(data).error?.code;
    const count=data.split("\n").filter(line=>{
      if(!line.includes("govsc12")||!line.includes("data_api_run"))return false;
      if(path==="export")return line.includes(ref.trace_id);
      if(path==="turns/export")return line.includes(ref.lucy_turn_id);
      return line.split(",")[0].replaceAll('"',"")===String(ref.id) && line.includes(ref.lucy_turn_id);
    }).length;
    const verified=split?res.status===503 && code==="ACCESS_GUARD_SYNC_UNAVAILABLE" && !csv:
      csv && res.status===200 && count===1 && !Object.values(hits).some(Boolean);
    record("export",{path,http:res.status,code,csv,bytes:Buffer.byteLength(data),hits,verified,matchedSplitRows:count,digest:sha(ref.trace_id).slice(0,16),turn:sha(ref.lucy_turn_id).slice(0,16)});
    if(!verified)process.exitCode=1;
  }
  const logs=compose(["logs","--no-color","lucy","api-source-origin","api-source-qa"]);
  const hits=matches(logs);
  record("logs",{bytes:Buffer.byteLength(logs),hits});
  check(logs.length>0 && !Object.values(hits).some(Boolean),"logs");
}

if(mode==="discard"){
  // Lose the application response before rendering, then resume as the same owner.
  // A fresh login replaces the cookie in memory. No credentials enter evidence.
  await login();
  const contract=JSON.parse(read("contracts/load_3.json"));
  const root="/api/admin/api-sources",existing=(await admin(root)).assets.find(a=>a.draft.connection_id==="load_3");
  const draft=existing??await admin(root+"/drafts","POST",{contract});
  const route=root+"/"+draft.asset_id,version=draft.version;
  const before=await qa();
  await admin(route+"/validate","POST",{mode:"trial",version});
  const {preview_id}=await admin(route+"/preview","POST",{version,action:"publish"});
  const key={preview_id,idempotency_key:"api-source-"+preview_id};
  const raw=await fetch(web+route+"/commit",{method:"POST",redirect:"error",headers:{...ownerHeaders(),"content-type":"application/json"},body:JSON.stringify(key)});
  check(raw.ok,"commit");
  await raw.body?.cancel();
  await login();
  const replay=await admin(route+"/commit","POST",key);
  const operation=root+"/operations/"+replay.operation_id;
  let status;
  for(let i=0;i<35;i++){
    status=await admin(operation);
    if(status.status!=="pending")break;
    await delay(200);
  }
  const after=await admin(route),again=await admin(route+"/commit","POST",key);
  const count=live(`const db2=new (require("better-sqlite3"))("/data/lucy/.ktx-ui/api-sources.sqlite",{readonly:true});
    output(db2.prepare("SELECT COUNT(*) AS n, SUM(terminal) AS closed FROM intents WHERE json_extract(data,'$.preview.preview_id')=?").get(${JSON.stringify(preview_id)}));`);
  const q=await qa();
  const verified=status.status==="active" && after.version===version+1 && replay.operation_id===status.operation_id &&
    status.operation_id===again.operation_id && after.active?.revision===status.revision && count.n===1 && count.closed===1 &&
    q.business===before.business && q.trial===before.trial+1 && !q.writes;
  record("discard-before-display",{verified,originalVersion:version,finalVersion:after.version,revision:after.active?.revision,
    operationDigest:sha(status.operation_id).slice(0,16),count,trial:q.trial-before.trial,business:q.business-before.business,writes:q.writes});
  check(verified,"discard");
}
if(mode==="inventory"){
  const sample=live(`
    const fs=require("node:fs"),DB=require("better-sqlite3");
    const inspect=(file)=>{const d=new DB(file,{readonly:true,fileMustExist:true});
      const names=d.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(t=>t.name);
      d.close();return names;};
    const runtime=fs.readdirSync("/proc").filter(p=>/^\\d+$/.test(p)).flatMap(p=>{
      try{return [fs.readFileSync("/proc/"+p+"/cmdline","utf8").replaceAll("\\0"," ")]}catch{return []}
    });
    output({apiTables:inspect("/data/lucy/.ktx-ui/api-sources.sqlite"),businessTables:inspect("/data/lucy/data/sqlite-demo-fixture.sqlite"),
      apiAudit:inspect("/data/lucy/.ktx-ui/audit.sqlite").filter(n=>n.startsWith("api_source")),
      schedulerOrMoz:runtime.filter(c=>/(^|[\\s/])(moz|cron|crond|scheduler)([\\s.]|$)/i.test(c)).length});
  `);
  record("sample",sample);
  check(!sample.schedulerOrMoz && !sample.businessTables.some(n=>/daily_net|paged_net|order_state/.test(n)),"inventory");
}

if(mode==="challenge"){
  await login();
  const rootPath="/api/admin/api-sources",contract=JSON.parse(read("contracts/order_state.json"));
  const existing=(await admin(rootPath)).assets.find(a=>a.draft.source==="order_state");
  const draft=existing??await admin(rootPath+"/drafts","POST",{contract}),route=rootPath+"/"+draft.asset_id;
  const policy=read("targets.json");
  const target=JSON.parse(policy);
  const before=await qa();
  check(!existsSync(root+"shift/stats.json")||JSON.parse(read("shift/stats.json")).requests===0,"redirect");
  record("redirect-no-hop",{firstHop:before.events.some(e=>e.status===302),secondHop:0});
  check(before.events.some(e=>e.status===302),"missing redirect");
  const trial={version:draft.version,mode:"trial"};
  const post=async(path,payload)=>{
    const res=await fetch(web+route+path,{method:"POST",headers:{...ownerHeaders(),"content-type":"application/json"},body:JSON.stringify(payload)});
    await res.body?.cancel();
    return res.status;
  };
  try{
    const approved=target.sales.operations.find(o=>o.contract.source==="order_state");
    check(approved?.contract.method==="POST","fixture");
    approved.read_only=false;
    writeFileSync(root+"targets.json",JSON.stringify(target));
    const invalid=await post("/validate",trial);
    const denied=await post("/preview",{version:draft.version,action:"publish"});
    const delta=(await qa()).requests-before.requests;
    record("unapproved-post",{invalid,denied,delta});
    check(invalid===422 && denied===409 && delta===0,"unapproved post");
  }finally{writeFileSync(root+"targets.json",policy)}
  const valid=await post("/validate",trial),after=await qa();
  record("trusted-post",{valid,delta:after.requests-before.requests,trial:after.trial-before.trial,business:after.business-before.business,writes:after.writes});
  check(valid===200 && after.trial===before.trial+1 && after.business===before.business && !after.writes,"approved post");
}
if(mode==="race"){
  await login();
  const endpoint="/api/admin/api-sources",selected=(await admin(endpoint)).assets.find(a=>a.draft.connection_id==="load_3");
  check(selected?.active,"active asset");
  const route=endpoint+"/"+selected.asset_id,version=selected.version;
  const before=await qa();
  await admin(route+"/validate","POST",{mode:"trial",version});
  const plans=await Promise.all(["publish","disable"].map(action=>admin(route+"/preview","POST",{version,action})));
  const [left,right]=plans.map(({preview_id})=>({preview_id,idempotency_key:"api-source-"+preview_id}));
  const apply=route+"/commit";
  const accepted=await admin(apply,"POST",left);
  let receipt=accepted;
  for(let i=0;i<40 && receipt.status==="pending";i++){
    await delay(200);
    receipt=await admin(endpoint+"/operations/"+accepted.operation_id);
  }
  const conflict=async body=>{
    const response=await fetch(web+apply,{method:"POST",headers:{...ownerHeaders(),"content-type":"application/json"},body:JSON.stringify(body)});
    await response.body?.cancel();
    return response.status;
  };
  const stale=await conflict(right),mismatch=await conflict({...right,idempotency_key:left.idempotency_key});
  const repeated=await admin(apply,"POST",left),final=await admin(route),after=await qa();
  const verified=receipt.status==="active" && stale===409 && mismatch===409 && repeated.operation_id===receipt.operation_id &&
    final.version===version+1 && final.active?.revision===receipt.revision && after.business===before.business && !after.writes;
  record("conflicting-actions",{version,final:final.version,stale,mismatch,operationDigest:sha(receipt.operation_id).slice(0,16),verified});
  check(verified,"commit conflict");
}
if(mode==="unknown"){
  const unknown=live(`output(db.prepare("SELECT rowid AS n,trace_id,state,attempts,row_count FROM api_source_delivery WHERE state IN ('intent','prepared') ORDER BY rowid").all())`);
  const current=unknown.map(traceInfo);
  const before=["intent","prepared"].map(phase=>readFileSync("observations/"+phase+".jsonl","utf8").trim().split("\n").map(s=>JSON.parse(s)).find(r=>r.name==="same_journal"));
  const verified=current.length===2 && current.every((r,i)=>r.state===before[i].state && r.digest===before[i].digest && r.n===before[i].n && r.attempts===before[i].attempts);
  record("manual-review",{verified,current});
  check(verified,"delivery unknown");
}

if(mode==="legacy"){
  const before=await qa();
  const args={connectionId:"api_db",measures:["orders.row_count"]};
  const allowed=await call("apiold","lucy_query",args);
  const denied=await call("apinone","lucy_query",args);
  const after=await qa();
  const valid=allowed.structuredContent?.answer_verifiability?.schema_version==="1" &&
    Object.values(allowed.structuredContent?.rows?.[0]??{}).some(n=>Number(n)===6);
  const verified=valid && !!denied.isError && !denied.structuredContent?.rows && after.requests===before.requests;
  record("legacy",{validCount:valid,refused:!!denied.isError,reason:denied.data?.reason,delta:after.requests-before.requests,verified});
  check(verified,"old database path");
}
