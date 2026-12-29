// For the isolated lucy0207 fixture only. Never print tokens, cookies or error payloads.
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";

const base = new URL("../../../inbox/uat-api-source-mcp/",import.meta.url);
const path = name => new URL(name,base);
const read = name => readFileSync(path(name),"utf8").trim();
const save = (name,obj) => writeFileSync(path(name),JSON.stringify(obj),{mode:0o600});
const gov=process.env.LUCY_API_UAT_GOVERNANCE==="1";
const web = "http://127.0.0.1:"+(gov?55237:55207);
export function ownerHeaders(){return {cookie,origin:web}}
let cookie;
const json = {"content-type":"application/json"};
export function tokens() {
  return existsSync(path("tokens.json")) ? JSON.parse(read("tokens.json")) : {};
}
export async function login(){
  if (!existsSync(path("owner.json"))) save("owner.json",{
    adminId:"uatapiowner",password:randomBytes(18).toString("hex")+"Ua9-"
  });
  const user=JSON.parse(read("owner.json"));
  for (const mode of ["bootstrap","login"]) {
    const bootstrap=mode==="bootstrap";
    const res=await fetch(web+"/api/auth/"+mode,{
      method:"POST",redirect:"error",
      headers:bootstrap?{...json,"x-lucy-bootstrap-token":read("webui-bootstrap-token")}:json,
      body:JSON.stringify(bootstrap?{...user,displayName:"UAT Owner"}:user)
    });
    await res.body?.cancel();
    cookie=res.headers.getSetCookie().map(s=>s.split(";")[0]).join("; ");
    if (res.ok && cookie) return;
  }
  throw Error("Isolated UAT owner login failed");
}

export async function admin(route,method="GET",body,optional=false){
  if(!cookie) throw Error("login first");
  const res=await fetch(web+route,{method,redirect:"error",headers:{...json,cookie,origin:web},
    body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(60000)});
  const data=await res.json().catch(()=>({ok:false}));
  if (optional && res.status===404) return null;
  if (!res.ok || data.ok===false) {
    const code=data.error?.code||data.code;
    throw Error([method,route,res.status,/^[A-Za-z_0-9]+$/.test(code)?code:"unexpected"].join(" "));
  }
  return data.data??data;
}

export const assets="/api/admin/api-sources";
export async function publish(name){
  const contract=JSON.parse(read("contracts/"+name+".json"));
  const existing=(await admin(assets)).assets.find(a=>a.draft.connection_id===contract.connection_id && a.draft.source===contract.source);
  if(existing?.active) return existing.active;
  const draft=existing??await admin(assets+"/drafts","POST",{contract});
  const route=assets+"/"+draft.asset_id;
  const {version}=draft;
  for (const mode of ["offline","trial"]) await admin(route+"/validate","POST",{mode,version});
  const {preview_id}=await admin(route+"/preview","POST",{version,action:"publish"});
  const key={preview_id,idempotency_key:randomUUID()};
  let op=await admin(route+"/commit","POST",key);
  const replay=await admin(route+"/commit","POST",key);
  if(op.operation_id!==replay.operation_id) throw Error("mismatched replay");
  for(let i=0;i<60 && op.status==="pending";i++){
    await wait(200);
    op=await admin(assets+"/operations/"+op.operation_id);
  }
  const active=(await admin(route)).active;
  if (!active || op.status!=="active") throw Error("activation "+op.status);
  return active;
}
export function grant(active,mode="A",scopes=["华东"],fields){
  const {asset_id,contract_digest,grant_epoch,contract:c}=active;
  const visible=c.fields.filter(f=>!f.internal).map(f=>f.name);
  const day=c.semantic?.dimensions??[];
  const domains=c.parameters.filter(p=>p.source==="user").map(p=>[p.name,{}]);
  return {asset_id,contract_digest,grant_epoch,mode,scopes,fields:fields??visible,
    filter_fields:day,sort_fields:day,parameter_domains:Object.fromEntries(domains)};
}
export const dbPermissions={
  connections:["api_db"],
  tableSelectors:[{connection:"api_db",schema:"main",names:["orders","people"],row_access:"all"}],
  tools:["lucy_catalog","lucy_query","lucy_read_source"]
};
export async function assign(id,grants,base){
  const route="/api/admin/roles/"+id;
  let data=await admin(route,"GET",undefined,true);
  if(!data){
    const role={description:"UAT "+id,permission_model_version:2,allow:base??{tools:["wiki_search"]}};
    await admin("/api/admin/roles","POST",{roleId:id,role,dryRun:false});
    data=await admin(route);
  }
  const allow=base??data.role.allow??{};
  const patch={allow:{...allow,api_sources:grants}};
  if (isDeepStrictEqual({...data.role.allow,api_sources:data.role.allow?.api_sources??[]},patch.allow)) return;
  const {baseObjectVersion,version}=data;
  const dry=await admin(route,"PATCH",{dryRun:true,baseObjectVersion,patch});
  const proof=dry.previewToken ? {previewToken:dry.previewToken,
    baseObjectVersion:dry.baseObjectVersion??baseObjectVersion,operationId:randomUUID()}:{version};
  await admin(route,"PATCH",{dryRun:false,patch,...proof});
  const saved=await admin(route);
  if(!isDeepStrictEqual(saved.role.allow?.api_sources??[],grants)) throw Error("readback "+id);
}
export async function provision(id,grants,base,role=id){
  await assign(role,grants,base);
  if (!await admin("/api/admin/agents/"+id,"GET",undefined,true)){
    await admin("/api/admin/agents","POST",{dryRun:false,agent:{id,name:"UAT "+id,role}});
  }
  if(!tokens()[id]){
    const {token}=await admin("/api/admin/agents/"+id+"/tokens","POST",{
      dryRun:false,label:"api-uat",expires_in:"30d"});
    if(!token) throw Error("token issuance");
    save("tokens.json",{...tokens(),[id]:token});
  }
  return tokens()[id];
}

export async function rpc(alias,method,params,{signal,session,profile}={}){
  const token=tokens()[alias];
  if(!token) throw Error("No fixture token for "+alias);
  const headers={...json,authorization:"Bearer "+token,accept:"application/json, text/event-stream"};
  if(session) headers["mcp-session-id"]=session;
  if(profile) headers["x-mcp-tool-profile"]=profile;
  const id=method.startsWith("notifications/")?undefined:randomUUID();
  const response=await fetch("http://127.0.0.1:"+(gov?57237:57207)+"/mcp",{method:"POST",headers,
    redirect:"error",signal:signal??AbortSignal.timeout(20000),body:JSON.stringify({jsonrpc:"2.0",id,method,params})});
  const text=await response.text();
  if(!response.ok) throw Error(method+" http "+response.status);
  const packet=text.startsWith("event:") || text.startsWith("data:")
    ? text.split("\n").filter(l=>l.startsWith("data:")).at(-1)?.slice(5) : text;
  const envelope=packet?JSON.parse(packet):{};
  if (envelope.error) throw Error(method+" rpc "+envelope.error.code);
  return {session:response.headers.get("mcp-session-id"),result:envelope.result};
}
export async function sessionFor(alias,profile){
  const {session}=await rpc(alias,"initialize",{protocolVersion:"2025-03-26",capabilities:{},
    clientInfo:{name:"api-source-uat",version:"1"}},{profile});
  if(!session) throw Error("no initialized session");
  await rpc(alias,"notifications/initialized",{},{session,profile});
  return {session,profile};
}
export async function call(alias,name,args,options){
  return (await rpc(alias,"tools/call",{name,arguments:args},options)).result;
}
export async function qa(patch){
  const res=await fetch("http://127.0.0.1:"+(gov?59237:59207)+"/"+(patch?"mode":"stats"),{
    method:patch?"POST":"GET",redirect:"error",headers:{...json,connection:"close",authorization:"Bearer "+read("qa-key")},
    body:patch?JSON.stringify(patch):undefined,signal:AbortSignal.timeout(5000)});
  if(!res.ok) throw Error("fixture control "+res.status);
  return res.json();
}
