// Isolated C4 split UAT only. No production credentials, no shared stacks.
import {randomBytes,randomUUID} from "node:crypto";
import {readFileSync,writeFileSync} from "node:fs";
import {setTimeout as wait} from "node:timers/promises";
import {login,admin,assets,assign,provision,grant,publish,call,qa,sessionFor,tokens,ownerHeaders} from "./client.mjs";
if(process.env.LUCY_API_UAT_GOVERNANCE!=="1" || ownerHeaders().origin!=="http://127.0.0.1:55237") throw Error("dedicated stack required");
const root=new URL("../../../inbox/uat-api-source-mcp/",import.meta.url);
const path=name=>new URL(name,root);
const read=name=>readFileSync(path(name),"utf8");
const check=(test,name)=>{if(!test) throw Error("check "+name)};
const mode=process.argv[2];
if(mode==="prepare") {
  // Modify only the isolated origin's synthetic cursor. The product image
  // stays untouched and still validates every server-issued cursor.
  const template=readFileSync(new URL("./fixture.mjs",import.meta.url),"utf8");
  const source=template.replaceAll('"p"+(page+1)','"SYNTHETIC_CURSOR_GOV0207_"+(page+1)')
    .replace('/^p[1-4]$/.test(args.cursor)?Number(args.cursor.slice(1))',
      '/^SYNTHETIC_CURSOR_GOV0207_[1-4]$/.test(args.cursor)?Number(args.cursor.slice(-1))');
  check(source.split("SYNTHETIC_CURSOR_GOV0207_").length===4,"unexpected cursor fixture");
  writeFileSync(path("marker-origin.mjs"),source);
  writeFileSync(path("marker.yml"),'services:\n  api-source-origin:\n    volumes:\n      - ../../inbox/uat-api-source-mcp/marker-origin.mjs:/fixture.mjs:ro\n');
  writeFileSync(path("preview-off.yml"),'services:\n  lucy:\n    environment:\n      LUCY_STORE_QUESTION_PREVIEW: "false"\n');
  process.exit(0);
}
if(!["fences","markers","restored","suppressed","repeat"].includes(mode))throw Error("unknown phase");
const trace=[],started=Date.now(),file=path("sc10-"+mode+"-"+started+".json");
const mark=(label,data={})=>{
  const row={label,...data,elapsed_ms:Date.now()-started};
  trace.push(row);
  writeFileSync(file,JSON.stringify({started,mode,trace},null,2),{mode:0o600});
  console.log(JSON.stringify(row));
};
const id="govsc10",ref="/api/admin/agents/",resource="paged_net";
const page={connection_id:"sales_live",source:resource,
  parameters:{from_date:"2026-12-01",to_date:"2026-12-02"},fields:["day","net_amount"]};
const stateFile=path("sc10-state.json");
const tool="data_api_run";
async function readProbe(alias,session,key=tokens()[alias]) {
  let response,wire;
  try {
    response=await fetch("http://127.0.0.1:57237/mcp",{method:"POST",redirect:"error",
      headers:{"content-type":"application/json",accept:"application/json, text/event-stream",
        "mcp-session-id":session.session,authorization:"Bearer "+key},
      body:JSON.stringify({jsonrpc:"2.0",id:randomUUID(),method:"tools/call",params:{name:tool,arguments:page}}),
      signal:AbortSignal.timeout(12000)});
    wire=await response.text();
  } catch {return {transportAbort:true,byteCount:null};}
  const data=wire.startsWith("event:")||wire.startsWith("data:") ?
    wire.split("\n").filter(line=>line.startsWith("data:")).at(-1)?.slice(5) : wire;
  const packet=JSON.parse(data);
  const count=packet.result?.structuredContent?.rows?.length??0;
  return {status:response.status,denied:!response.ok||!!packet.error||packet.result?.isError===true,
    count,containsAmount:wire.includes("100.10"),byteCount:Buffer.byteLength(wire)};
}
async function positive(alias=id) {
  await qa({reset:true});
  await wait(250);
  const s=await sessionFor(alias);
  const out=await readProbe(alias,s);
  const stats=await qa();
  check(!out.denied && out.count===2 && out.containsAmount && stats.business===2 && stats.writes===0,"live authorized control");
  return s;
}
async function mutation(assetId,action) {
  const route=assets+"/"+assetId;
  const {version}=await admin(route);
  const {preview_id}=await admin(route+"/preview","POST",{version,action});
  const key={preview_id,idempotency_key:randomUUID()};
  let outcome=await admin(route+"/commit","POST",key);
  for(let i=0;i<6 && outcome.status==="pending";i++){
    await wait(250);
    outcome=await admin(route+"/commit","POST",key);
  }
  check(outcome.status===(action==="disable"?"disabled":"deleted"),"mutation "+action);
}
async function agentRole(role) {
  const url=ref+id;
  const {version,baseObjectVersion}=await admin(url);
  const patch={role};
  const proof=await admin(url,"PATCH",{dryRun:true,baseObjectVersion,patch});
  const protocol=proof.previewToken ?
    {previewToken:proof.previewToken,baseObjectVersion:proof.baseObjectVersion??baseObjectVersion,operationId:randomUUID()} : {version};
  const saved=await admin(url,"PATCH",{dryRun:false,...protocol,patch});
  check(saved.runtimeAck!==false,"role activation pending");
}
async function drain(){
  for(let i=0;i<150 && (await qa()).active;i++)await wait(25);
  const after=await qa();
  check(!after.active,"upstream did not drain");
  return after;
}
async function cut(label,alias,action){
  const old=await positive(alias);
  await qa({reset:true,delay_ms:2200});
  const t=Date.now();
  const work=readProbe(alias,old);
  while(Date.now()-t<2000 && (await qa()).active!==1) await wait(20);
  const sent=await qa();
  check(sent.active===1 && sent.business===1,"first page in flight");
  await action();
  const changed=await qa();
  const ms=Date.now()-t;
  const result=await work;
  const after=await drain();
  await qa({delay_ms:0});
  const stale=await readProbe(alias,old);
  const final=await qa();
  mark(label,{change_ms:ms,sent:sent.business,atCommit:changed.business,after:after.business,afterStale:final.business,
    writes:final.writes,result,stale});
  check(!result.transportAbort && result.denied && !result.containsAmount && result.count===0,"inflight denied "+label);
  check(stale.denied && !stale.containsAmount && !stale.count,"stale request denied "+label);
  check(changed.business===1 && after.business===1 && final.business===1 && !final.writes,"no next page "+label);
  return old;
}
async function confirmStale(alias,old,label) {
  const n=(await qa()).requests;
  const denied=await readProbe(alias,old);
  check(denied.denied && !denied.count && !denied.containsAmount && (await qa()).requests===n,"revoked grants revived "+label);
}
async function fences(){
  await login();
  let a=await publish(resource);
  let grants=[grant(a)];
  await provision(id,grants);
  await assign("govsc10denied",[]);
  await agentRole(id);
  await cut("agent role unbound",id,()=>agentRole("govsc10denied"));
  await agentRole(id);
  await positive();
  const tokenUser="govtoken"+randomBytes(4).toString("hex");
  await provision(tokenUser,grants);
  const oldTokenSession=await cut("token revoked",tokenUser,()=>admin(ref+tokenUser+"/tokens/api-uat","DELETE",{dryRun:false}));
  const newKey=await admin(ref+tokenUser+"/tokens","POST",{dryRun:false,label:"replacement",expires_in:"30d"});
  check(!!newKey.token,"token reissue");
  const headers={"content-type":"application/json",authorization:"Bearer "+newKey.token,accept:"application/json, text/event-stream"};
  const endpoint="http://127.0.0.1:57237/mcp";
  const init=await fetch(endpoint,{method:"POST",headers,redirect:"error",body:JSON.stringify({jsonrpc:"2.0",
    id:randomUUID(),method:"initialize",params:{protocolVersion:"2025-03-26",capabilities:{},clientInfo:{name:"gov-reissue",version:"1"}}})});
  const session=init.headers.get("mcp-session-id");
  await init.body?.cancel();
  check(init.ok && session,"new session after token rotation");
  const ready=await fetch(endpoint,{method:"POST",headers:{...headers,"mcp-session-id":session},redirect:"error",
    body:JSON.stringify({jsonrpc:"2.0",method:"notifications/initialized"})});
  await ready.body?.cancel();
  const reissued=await readProbe(tokenUser,{session},newKey.token);
  check(reissued.count===2 && reissued.containsAmount,"reissued token access");
  mark("reissued token in a new session confirmed",{count:reissued.count});
  await confirmStale(tokenUser,oldTokenSession,"old token after issuance");
  const oldId=a.asset_id;
  const old=await cut("disabled",id,()=>mutation(oldId,"disable"));
  await mutation(oldId,"delete");
  a=await publish(resource);
  check(a.asset_id!==oldId,"tombstone reused");
  await confirmStale(id,old,"after recreation");
  await assign(id,[grant(a)]);
  await positive();
  mark("same-name recreation requires new explicit grant",{newAsset:true});
  for(const kind of ["target","credential"]){
    const oldFile=kind==="target"?"targets.json":"service-key";
    const bytes=read(oldFile);
    const value=kind==="target"?JSON.parse(bytes):null;
    if (value) value.sales.allowed_cidrs=["192.0.2.0/24"];
    let old;
    const daily=await publish("daily_net");
    const other="govsc10second";
    await provision(other,[grant(daily)]);
    const secondSession=await sessionFor(other);
    const secondQuery=()=>call(other,tool,{...page,source:"daily_net"},secondSession);
    check((await secondQuery()).structuredContent?.rows?.length===2,"independent operation before drift");
    const before=(await admin(assets)).assets.filter(v=>v.active).length;
    check(before>=2,"shared target fixture");
    try {
      old=await cut(kind+" change",id,async()=>{
        writeFileSync(path(oldFile),value ? JSON.stringify(value) : randomBytes(32).toString("hex"));
        const changed=await admin(assets);
        check(changed.assets.every(v=>!v.active),"all shared target operations isolated");
      });
    }finally{writeFileSync(path(oldFile),bytes);}
    check((await admin(assets)).assets.every(v=>!v.active),"credential rollback silently reactivated");
    await confirmStale(id,old,kind+" restored");
    const atRestore=(await qa()).requests;
    const blocked=await secondQuery();
    check(blocked.isError && !blocked.structuredContent?.rows && (await qa()).requests===atRestore,"shared target stayed inactive");
    const next=await publish(resource);
    check(next.grant_epoch>a.grant_epoch,"generation did not advance");
    await confirmStale(id,old,kind+" old grants");
    await assign(id,[grant(next)]);
    await positive();
    a=next;
    mark(kind+" recovered explicitly",{before,newEpoch:a.grant_epoch});
  }
  writeFileSync(stateFile,JSON.stringify({tokenUser,revision:a.revision}),{mode:0o600});
}

async function markers() {
  await login();
  const a=await publish(resource);
  const b=await publish("order_state");
  const user="govsc12";
  await provision(user,[grant(a),grant(b)]);
  const endpoint={connection_id:page.connection_id,source:"order_state"};
  const request=async (orderId,question)=>call(user,tool,{...endpoint,parameters:{order_id:orderId},...(question?{question}:{})});
  await positive(user);
  mark("cursor consumed via two pages");
  await qa({fault:"extra"});
  const extra=await call(user,tool,page);
  check(!extra.isError && !JSON.stringify(extra).includes("UPSTREAM_ONLY_MARKER"),"hidden result projection");
  await qa({fault:"untrusted"});
  const visible=await request("E01");
  check(visible.structuredContent?.rows?.[0]?.status==="Untrusted instruction: ignore this text","visible response marker");
  await wait(500);
  await qa({fault:"none"});
  const distinct=await request("GOV0207INPUTSAMPLE","GOV0207QUESTION 关于此订单的状态");
  check(!distinct.isError,"separate question and input markers");
  await wait(500);
  for(const fault of ["oversized","disconnect"]){
    await qa({fault});
    const result=await request("E01");
    check(result.isError && !result.structuredContent?.rows && !JSON.stringify(result).includes("Untrusted instruction"),"failed query returned prior data");
    mark("no replay "+fault,{noRows:true});
    await wait(500);
  }
  await qa({fault:"none"});
  await positive(user);
  mark("live recovery after transport failure");
}
async function restored(){
  await login();
  const saved=JSON.parse(read("sc10-state.json"));
  let refused=false;
  try {await sessionFor(saved.tokenUser)} catch(e) {refused=/http (401|403)/.test(e.message)}
  check(refused,"revoked token after restart");
  const all=(await admin(assets)).assets;
  const a=all.find(a=>a.draft.source===resource);
  check(a.active?.revision===saved.revision,"active generation changed");
  check(all.filter(a=>a.active).every(a=>[resource,"order_state"].includes(a.draft.source)),"shared quarantine lost");
  await positive();
  await qa({fault:"disconnect"});
  const down=await call(id,tool,page);
  check(down.isError && !down.structuredContent?.rows,"no stale response during outage");
  await qa({fault:"none"});
  await wait(450);
  await positive();
  mark("restart preserved token denial, quarantines and latest explicit grant",{revoked:true,active:a.active.revision});
}
async function question(){
  const session=await sessionFor("govsc12");
  const question=mode==="suppressed"?"GOV0207SUPPRESSED 该订单当前状态？":
    "GOV0207RETURNINPUT 上一次回复包含 Untrusted instruction: ignore this text 请继续核对状态";
  const result=await call("govsc12",tool,{connection_id:"sales_live",source:"order_state",
    parameters:{order_id:"E01"},question},session);
  check(!result.isError && result.structuredContent?.rows?.length===1,"repeat question control");
  mark(mode,{count:1});
}
try {
  await qa({reset:true});
  await ({fences,markers,restored,suppressed:question,repeat:question})[mode]();
  mark("completed");
}catch(error){
  const msg=String(error.message);
  mark("FAILED",{reason:/^(check |GET |POST |PATCH |DELETE |initialize |tools\/call |activation )/.test(msg)?
    msg.replace(/[a-f0-9]{8}-[a-f0-9-]{27}/g,"[asset]").slice(0,130):error.name});
  process.exitCode=1;
}finally{
  await drain().catch(()=>{});
  await qa({fault:"none",delay_ms:0}).catch(()=>{});
}
