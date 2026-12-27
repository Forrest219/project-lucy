// The harness supplies only synthetic test identities. The emitted JSON never
// includes credentials, request bodies, query results or absolute paths.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile, writeFile, unlink, readdir, readlink } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import Database from "better-sqlite3";
import { captureConsistentRecoveryPoint } from "./server/recovery/consistent-recovery.ts";
import { acquireRecoveryFreeze } from "./server/recovery/write-freeze.ts";
const root="/data/lucy", archive="/backup", path=root+"/.ktx-ui/";

const mode=process.argv[2], session="/ir-run/identity.json";
const user="ir01_operator", tokenPath="admin/agents/east_agent/tokens", label="ir01-split";
let password, cookie="", credential="", step="begin";
const started=Date.now();
function note(name,facts={}){
  console.log("IR-SPLIT "+JSON.stringify({mode,name,elapsedMs:Date.now()-started,...facts}));
}
async function api(method,route,body,headers={}){
  const res=await fetch("http://127.0.0.1:5174/api/"+route,{
    method,redirect:"manual",headers:{...headers,...(cookie?{cookie}:{}),...(body?{"content-type":"application/json"}:{})},
    body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(step.startsWith("setup ")?60000:30000)
  });
  const json=await res.json().catch(()=>null);
  return {json,status:res.status,retry:res.headers.get("retry-after"),cookie:res.headers.getSetCookie().map(x=>x.split(";")[0]).join("; ")};
}
async function mcp(query=false){
  const begin=Date.now();
  const headers={"content-type":"application/json",authorization:"Bearer "+credential,accept:"application/json, text/event-stream"};
  let id=0;
  async function rpc(method,params){
    const response=await fetch("http://127.0.0.1:7879/mcp",{
      method:"POST",headers,
      body:JSON.stringify({jsonrpc:"2.0",id:method.startsWith("notifications/")?undefined:++id,method,params}),
      signal:AbortSignal.timeout(30000)
    });
    const session=response.headers.get("mcp-session-id");
    if(session)headers["mcp-session-id"]=session;
    const text=await response.text();
    const data=text.trim().startsWith("{")?JSON.parse(text):text.split("\n")
      .filter(v=>v.startsWith("data:")).map(v=>JSON.parse(v.slice(5).trim())).at(-1);

    return {status:response.status,retry:response.headers.get("retry-after"),data};
  }
  const init=await rpc("initialize",{protocolVersion:"2025-03-26",capabilities:{},clientInfo:{name:"ir01",version:"1"}});
  if(!query)return init;
  assert.equal(init.status,200);
  assert(headers["mcp-session-id"]);
  await rpc("notifications/initialized",{});
  const tools=(await rpc("tools/list",{})).data?.result?.tools;
  assert(tools?.some(t=>t.name==="data_query_run"));
  const reply=await rpc("tools/call",{name:"data_query_run",arguments:{
    connectionId:"sqlite-demo",measures:["orders.total_amount"]
  }});
  const result=reply.data?.result;
  assert.equal(reply.status,200);
  if(!result||result.isError){
    const code=result?.data?.reason??result?.data?.code??reply.data?.error?.code;
    note("query rejected",{code:/^[A-Za-z_]{2,60}$/.test(code)?code:"other"});
  }
  assert(result&&!result.isError);
  const rows=result.structuredContent?.rows??result.data?.rows??JSON.parse(result.content[0].text).rows;
  assert.equal(rows?.length,1);
  const db=new Database(root+"/data/sqlite-demo-fixture.sqlite",{readonly:true,fileMustExist:true});
  try {
    const {east,total}=db.prepare("SELECT SUM(amount) FILTER (WHERE region='East') east, SUM(amount) total FROM orders").get();
    assert(east>0&&total>east);
    assert.deepEqual(Object.values(rows[0]).map(Number),[east]);
    note(step,{ms:Date.now()-begin,scopedSumMatches:true,allRowsDiffer:true});
  } finally {db.close()}
}
async function waitFor(test){
  for(let i=0;i<400;i++){
    if(await test())return;
    await delay(300);
  }
  throw Error("readiness_timeout");
}
async function setup(){
    password=randomBytes(26).toString("hex")+"2Ab!";
    step="bootstrap";
    const bootstrap=await readFile("/ir-secret/bootstrap","utf8");
    const auth={adminId:user,password};
    const first=await api("POST","auth/bootstrap",{...auth,displayName:"IR operator"},{"x-lucy-bootstrap-token":bootstrap});
    assert(first.json?.ok);
    cookie=first.cookie||(await api("POST","auth/login",auth)).cookie;
    assert(cookie);
    // sqlite-demo ships with an empty connections map. Provision the fixed
    // fixture through the management API before checking the scoped identity.
    const connection="sqlite-demo", tables=["orders","people"];
    async function manage(method,route,body){
      step="setup "+route;
      const {json}=await api(method,route,body);
      assert(json?.ok);
      return json.data;
    }
    if(!(await manage("GET","connections")).connections.some(c=>c.id===connection)){
      for(const dryRun of [true,false])await manage("POST","connections",{
        id:connection,driver:"sqlite",database:"data/sqlite-demo-fixture.sqlite",schemas:["main"],dryRun
      });
    }
    const structure=await manage("POST","connections/sqlite-demo/schema-structure",{schema:"main",tables});
    const asset={connectionId:connection,schema:"main",assetKind:"schema_manifest",filename:"main.yaml",content:structure.yaml};
    assert((await manage("POST","catalog/assets/validate",asset)).valid);
    await manage("POST","catalog/assets/upload",{...asset,confirmOverwrite:true});
    await manage("PUT","connections/sqlite-demo/enabled-tables",{enabledTables:tables,dryRun:false});
    // Preconfigure the same synthetic order grain and published measure as
    // req0177/run.mjs. No direct file mutation in any split phase.
    await writeFile(root+"/config/semantic-layer/sqlite-demo/orders.yaml",
      "name: orders\ngrain: [order_id]\nmeasures:\n  - name: total_amount\n    expr: sum(amount)\n",{flag:"wx"});
    assert((await manage("POST","semantic-assets/reindex",{force:true})).reindex.ok);
    step="issue";
    const issue=await api("POST",tokenPath,{label,expires_at:new Date(Date.now()+1800000).toISOString(),device_name:"ir01"});
    credential=issue.json?.data?.token??issue.json?.data?.plaintext;
    assert(credential);

    await writeFile(session,JSON.stringify({password,credential}),{mode:0o600,flag:"wx"});
    step="seed query";
    await mcp(true);
}
async function readRole(){
  const response=await api("GET","admin/roles/sqlite_full");
  assert(response.json?.ok&&response.json.data.role?.allow);
  return response.json.data.role;
}
const login=()=>api("POST","auth/login",{adminId:user,password});
const role=(patch,dryRun=true,extra={})=>api("PATCH","admin/roles/sqlite_full",{dryRun,patch,...extra});
const unsupported=r=>{
  assert.equal(r.status,503);
  assert.equal(r.json?.error?.code,"ACCESS_GUARD_SYNC_UNAVAILABLE");
};
const frozen=r=>{
  assert.equal(r.status,503);
  assert.equal(r.retry,"1");
  assert.equal((r.json??r.data)?.error?.code,"RECOVERY_FREEZE");
};
// The copied authority must reflect the serving source, including the single
// acknowledged role write. Do not use a Lucy reader for this cross-check.
async function checkAuthority(manifest){
  const copy=archive+"/"+mode;
  const authority=manifest.authority;
  if(mode==="split"){
    assert.equal(authority.mode,"legacy");
    const rel="/webui/config/access.yaml";
    assert((await readFile(root+rel)).equals(await readFile(copy+rel)));
    return;
  }
  assert.equal(authority.mode,"wal");
  const read=dir=>{
    const db=new Database(dir+"/.lucy-access/access.sqlite",{readonly:true,fileMustExist:true});
    try {
      assert.equal(db.pragma("quick_check",{simple:true}),"ok");
      const revision=db.prepare("SELECT policy_rev FROM authority_metadata WHERE singleton=1").pluck().get();
      const role=db.prepare("SELECT spec, object_version FROM roles WHERE role_id='sqlite_full'").get();
      assert(role&&revision===authority.policy_revision);
      return role;
    } finally {db.close()}
  };
  assert.deepEqual(read(copy),read(root));
}
async function testProfile(db){
  const count=table=>db.prepare("SELECT COUNT(*) FROM "+table).pluck().get();
  const roster=db.prepare("SELECT ingress,pid,profile,generation FROM participants JOIN freeze_members USING(id) ORDER BY ingress");
  const votes=db.prepare("SELECT ingress FROM participants WHERE ack=(SELECT owner FROM freeze) ORDER BY ingress").pluck();
  const ingresses=["control","ktx","proxy"];
  step="roster";
  await waitFor(()=>roster.all().length===3);
  const initial=roster.all();
  assert.deepEqual(initial.map(r=>r.ingress),ingresses);
  assert.equal(new Set(initial.map(r=>r.pid)).size,3);
  assert(initial.every(r=>r.profile===mode&&r.generation));
  assert.equal(count("freeze"),0);
  note(step,{ingresses,distinctProcesses:3});
  step="before query";
  await mcp(true);
  step="profile boundary";
  const writable=mode==="split-wal-role";
  const patch={description:"Recovery probe on synthetic fixture"};
  const original=await readRole();
  assert.notEqual(original.description,patch.description);
  const before=await role(patch);
  if(writable){
    assert(before.json?.ok&&before.json.data.version&&Number.isInteger(before.json.data.policyRev));
  } else unsupported(before);
  const forbidden=await role({allow:{}});
  if(writable){
    assert.equal(forbidden.status,400);
    assert.equal(forbidden.json.error.code,"BAD_REQUEST");
  } else unsupported(forbidden);
  const op={operationId:randomUUID(),version:before.json?.data?.version};
  note(step,{descriptionPreview:before.status,aclPatch:forbidden.status});
  const pid=initial.find(r=>r.ingress==="ktx").generation;
  assert(/^\d+$/.test(pid));
  const state=async tid=>(await readFile("/proc/"+tid+"/stat","utf8")).split(") ").at(-1).split(" ");
  const resumedKtx=()=>waitFor(async()=>(await state(pid))[0]!=="T");
  step="hold";
  const startedAt=Date.now();
  const lease=await acquireRecoveryFreeze(root,Date.now()+30000,true);
  try {
    lease.check();
    assert.deepEqual(roster.all(),initial);
    assert.deepEqual(votes.all(),ingresses);
    assert.equal(count("recovery_writes"),0);
    const processes=await readdir("/proc");
    const members=[];
    for(const child of processes.filter(p=>/^\d+$/.test(p))){
      const fields=await state(child).catch(()=>[]);
      if(fields[2]===pid && fields[3]===pid) members.push(child);
    }
    assert(members.includes(pid));
    const listeners=new Set();
    for(const table of ["tcp","tcp6"]){
      const rows=await readFile("/proc/net/"+table,"utf8").catch(error=>{
        if(error.code==="ENOENT"&&table==="tcp6")return "";
        throw error;
      });
      for(const row of rows.trim().split("\n").slice(1)){
        const fields=row.trim().split(/\s+/);
        if(fields[3]==="0A" && parseInt(fields[1].split(":").at(-1),16)===7878)
          listeners.add("socket:["+fields[9]+"]");
      }
    }
    assert(listeners.size>0);
    let threads=0;
    for(const child of members){
      const base="/proc/"+child;
      const tasks=await readdir(base+"/task");
      assert(tasks.length);
      assert((await Promise.all(tasks.map(state))).every(x=>x[0]==="T"));
      threads+=tasks.length;
      for(const fd of await readdir(base+"/fd")){
        const target=await readlink(base+"/fd/"+fd).catch(()=>null);
        listeners.delete(target);
      }
    }
    assert.equal(listeners.size,0);
    note(step,{ack:ingresses,ms:Date.now()-startedAt,ktxThreadsStopped:threads,listenerInGroup:true,activeJobs:0});
    step="during hold";
    assert.equal((await api("GET","auth/me")).json?.data?.me?.id,user);
    assert.equal((await api("GET","readyz")).status,200);
    frozen(await login());
    frozen(await role(patch,false,op));
    frozen(await mcp());
    assert.deepEqual(await readRole(),original);
    lease.check();
    assert.deepEqual(votes.all(),ingresses);
    note(step,{identity:200,roleReadUnchanged:true,ready:200,login:503,roleCommit:503,mcpInitialize:503,retryAfter:1,code:"RECOVERY_FREEZE"});
  } finally {lease.release()}
  step="release";
  assert.equal(count("freeze"),0);
  await resumedKtx();
  // The agents observe release on 50 ms heartbeats. Respect the advertised
  // backoff if an otherwise legal request still sees the old hold.
  let resumed=await login();
  if(resumed.json?.error?.code==="RECOVERY_FREEZE"){
    frozen(resumed);
    note("release pending",{login:503,retryAfter:1});
    await delay(1000);
    resumed=await login();
  }
  assert(resumed.cookie);
  cookie=resumed.cookie;
  const retry=await role(patch,false,op);
  if(writable){
    assert(retry.json?.ok);
    const after=await role(patch);
    assert.equal(after.json?.data?.policyRev,before.json.data.policyRev+1);
    assert.notEqual(after.json.data.version,op.version);
  } else unsupported(retry);
  assert.deepEqual(await readRole(),writable?{...original,...patch}:original);
  note(step,{roleMatches:true,login:resumed.status,sameRoleCommit:retry.status,policyRevIncrement:writable?1:undefined});
  step="capture";
  const start=Date.now();
  const result=await captureConsistentRecoveryPoint({
    taskId:"ir01-"+mode,projectRoot:root,outputDir:archive+"/"+mode,online:true,freezeTimeoutMs:30000
  });
  const captureMs=Date.now()-start;
  assert(result.manifest.complete);
  step="authority";
  await checkAuthority(result.manifest);
  if(writable)assert.equal(result.manifest.authority.policy_revision,before.json.data.policyRev+1);
  step="capture";
  assert.deepEqual(roster.all(),initial);
  assert.equal(count("freeze"),0);
  note(step,{complete:true,ms:captureMs,authority:result.manifest.authority.mode,authorityMatches:true,stableRoster:true,released:true});
  await resumedKtx();
  await delay(100);
  step="after query";
  await mcp(true);
}

async function run(){
  note("start",{at:new Date().toISOString()});
  step="ready";
  await waitFor(async()=>(await api("GET","readyz").catch(()=>null))?.status===200);
  if(mode==="setup")return setup();
  ({password,credential}=JSON.parse(await readFile(session,"utf8")));
  step="login";
  cookie=(await login()).cookie;
  assert(cookie);
  if(mode==="revoke"){
    step="revoke";
    assert((await api("DELETE",tokenPath+"/"+label)).json?.ok);
    assert.equal((await mcp()).status,401);
    await unlink(session);
    note(step,{mcp:401,sessionRemoved:true});
    return;
  }
  const db=new Database(path+"recovery-coordinator.sqlite",{readonly:true,fileMustExist:true,timeout:1000});
  try {await testProfile(db)} finally {db.close()}
}
try {
  await run();
  note("PASS");
} catch(e){
  const reason=[e.code,e.detail?.cause,e.message].filter(x=>typeof x==="string"&&/^(?:recovery_|RECOVERY_|ERR_|SQLITE_)[a-zA-Z_]+$/.test(x));
  note("FAIL",{step,reason,line:e.stack?.match(/split-profiles\.mjs:(\d+)/)?.[1],timeout:e.name==="TimeoutError"});
  process.exitCode=1;
}
