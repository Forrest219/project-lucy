// The harness supplies only synthetic test identities. The emitted JSON never
// includes credentials, request bodies, query results or absolute paths.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile, writeFile, mkdir, access, readdir, readlink } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import Database from "better-sqlite3";
import { captureConsistentRecoveryPoint } from "./server/recovery/consistent-recovery.ts";
import { guardRecoveryJob } from "./server/recovery/guard-job.ts";
import { acquireRecoveryFreeze, participateInFreeze } from "./server/recovery/write-freeze.ts";
const root="/data/lucy", archive="/backup", path=root+"/.ktx-ui/";
const audit=path+"audit.sqlite";
const user="ir01_operator", password=randomBytes(26).toString("hex")+"2Ab!";
const tokenPath="admin/agents/east_agent/tokens", label="ir01-fresh";
let cookie="", credential="", step="begin", success=true;
const report={started:new Date().toISOString(),checks:[]};
function note(name,facts={}){
  report.checks.push({name,at:new Date().toISOString(),...facts});
}
async function api(method,route,body,headers={}){
  const res=await fetch("http://127.0.0.1:5174/api/"+route,{
    method,redirect:"manual",headers:{...headers,...(cookie?{cookie}:{}),...(body?{"content-type":"application/json"}:{})},
    body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(step.startsWith("setup ")?60000:10000)
  });
  const json=await res.json().catch(()=>null);
  return {json,status:res.status,retry:res.headers.get("retry-after"),cookie:res.headers.getSetCookie().map(x=>x.split(";")[0]).join("; ")};
}
async function mcp(){
  const headers={"content-type":"application/json",authorization:"Bearer "+credential,accept:"application/json, text/event-stream"};
  let id=0;
  async function rpc(method,params){
    const response=await fetch("http://127.0.0.1:7879/mcp",{
      method:"POST",headers,
      body:JSON.stringify({jsonrpc:"2.0",id:method.startsWith("notifications/")?undefined:++id,method,params}),
      signal:AbortSignal.timeout(10000)
    });
    const session=response.headers.get("mcp-session-id");
    if(session)headers["mcp-session-id"]=session;
    const text=await response.text();
    const data=text.trim().startsWith("{")?JSON.parse(text):text.split("\n")
      .filter(v=>v.startsWith("data:")).map(v=>JSON.parse(v.slice(5).trim())).at(-1);
    const tools=data?.result?.tools??[];
    return {status:response.status,retry:response.headers.get("retry-after"),count:tools.length,
      frozen:data?.error?.code==="RECOVERY_FREEZE",visible:tools.some(t=>t.name==="data_query_run"),queryName:tools.some(t=>t.name==="data_query_run")?"data_query_run":undefined};
  }
  const init=await rpc("initialize",{protocolVersion:"2025-03-26",capabilities:{},clientInfo:{name:"ir01",version:"1"}});
  if(init.status!==200||!headers["mcp-session-id"])return init;
  await rpc("notifications/initialized",{});
  return rpc("tools/list",{});
}
async function waitFor(test){
  for(let i=0;i<200;i++){
    if(await test())return;
    await delay(300);
  }
  throw Error("readiness_timeout");
}
const db=(file,readonly=false)=>new Database(file,{fileMustExist:true,readonly,timeout:0});
const active=(coordinator)=>coordinator.prepare("SELECT COUNT(*) FROM freeze").pluck().get();
const capture=(id,freezeTimeoutMs=10000)=>captureConsistentRecoveryPoint({
  taskId:"ir01-"+id,projectRoot:root,outputDir:archive+"/"+id,online:true,freezeTimeoutMs
});
async function expectRefused(id,reason){
  const t=Date.now();
  await assert.rejects(capture(id,500),e=>e.detail?.cause===reason);
  await assert.rejects(access(archive+"/"+id+"/manifest.json"),{code:"ENOENT"});
  note(id,{cause:reason,ms:Date.now()-t,noManifest:true});
}
async function run(){
  step="ready";
  await waitFor(async()=>(await api("GET","readyz").catch(()=>null))?.status===200);
  const coordinator=db(path+"recovery-coordinator.sqlite",true);
  try {
    const roster=()=>coordinator.prepare("SELECT ingress FROM participants ORDER BY ingress").pluck().all();
    await waitFor(()=>roster().length===3);
    assert.deepEqual(roster(),["control","ktx","proxy"]);
    const topology=coordinator.prepare("SELECT ingress,profile,pid,generation FROM participants JOIN freeze_members USING(id)").all();
    assert(topology.every(t=>t.profile==="monolith"));
    const ktxIdentity=()=>coordinator.prepare("SELECT generation FROM participants JOIN freeze_members USING(id) WHERE ingress='ktx'").pluck().get();
    const original=ktxIdentity();
    let generation;
    assert.equal(new Set(topology.map(t=>t.pid)).size,2);
    const state=async pid=>(await readFile("/proc/"+pid+"/stat","utf8")).split(") ").at(-1).split(" ");
    const stopped=async()=>{
      assert.equal(ktxIdentity(),generation);
      const processes=await readdir("/proc");
      const members=[];
      for(const pid of processes.filter(p=>/^\d+$/.test(p))){
        const fields=await state(pid).catch(()=>[]);
        if(fields[2]===generation && fields[3]===generation) members.push(pid);
      }
      assert(members.includes(generation));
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
      let paused=true;
      for(const pid of members){
        const base="/proc/"+pid;
        const tasks=await readdir(base+"/task");
        assert(tasks.length);
        if(!(await Promise.all(tasks.map(state))).every(x=>x[0]==="T"))paused=false;
        for(const fd of await readdir(base+"/fd")){
          const target=await readlink(base+"/fd/"+fd).catch(()=>null);
          listeners.delete(target);
        }
      }
      assert.equal(listeners.size,0);
      return paused;
    };
    note("live roster",{ingress:roster()});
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
    assert((await manage("POST","semantic-assets/reindex",{force:true})).reindex.ok);
    step="issue";
    const issue=await api("POST",tokenPath,{label,expires_at:new Date(Date.now()+3600000).toISOString(),device_name:"ir01"});
    credential=issue.json?.data?.token??issue.json?.data?.plaintext;
    assert(credential);
    step="before";
    const before=await mcp();
    note("business MCP before",before);
    assert(before.visible);
    for(const participant of ["proxy","foreign"]){
      step="extra "+participant;
      const third=await participateInFreeze(root,participant);
      try { await expectRefused(participant,"recovery_writer_unregistered"); }
      finally { third.close(); }
      assert.equal(active(coordinator),0);
    }
    step="unregistered active SQL writer";
    const writer=db(audit);
    try {
      // Wait for the preceding MCP audit only when creating the lock.
      // The product capture below still has its original 500 ms deadline.
      writer.pragma("busy_timeout=1500");
      writer.exec("BEGIN IMMEDIATE");
      writer.pragma("busy_timeout=0");
      await expectRefused("sql-busy","recovery_freeze_deadline");
      writer.exec("ROLLBACK");
      assert.equal(active(coordinator),0);
    } finally { writer.close(); }
    // Configuring the connection legitimately restarts KTX. Pin the live
    // generation *after* reindex and reject any change through this capture.
    generation=ktxIdentity();
    assert(generation && /^\d+$/.test(generation));
    note("post-configuration roster",{reloaded:generation!==original});
    step="drain pending background work";
    let resolve;
    const started=new Promise(ready=>{resolve=ready});
    const job=guardRecoveryJob("discovery",async()=>{
      resolve();
      await waitFor(()=>active(coordinator)===1);
      assert.equal(coordinator.prepare("SELECT COUNT(*) FROM recovery_writes WHERE role='discovery'").pluck().get(),1);
      assert(!await stopped());
    });
    await Promise.race([started,job]);
    void job.catch(()=>{});
    const drained=await acquireRecoveryFreeze(root,Date.now()+10000,true);
    try {
      await job;
      drained.check();
      assert(await stopped());
      note(step,{upstreamRunningWhileBusy:true,stoppedAfterDrain:true});
    } finally {drained.release()}
    await waitFor(async()=>!await stopped());
    // Only this synthetic owner exists. Make the next read require the
    // normal 60s touch, then hold the same write lock as an online capture.
    step="age isolated session";
    const agedAt=Date.now()-65000;
    const security=db(path+"security.sqlite");
    const seenAt=()=>security.prepare("SELECT last_seen_at FROM admin_sessions WHERE revoked_at IS NULL").pluck().get();
    security.pragma("busy_timeout=2000");
    assert.equal(security.prepare("UPDATE admin_sessions SET last_seen_at=? WHERE revoked_at IS NULL").run(agedAt).changes,1);
    step="barrier";
    const hold=await acquireRecoveryFreeze(root,Date.now()+10000,true);
    try{
      hold.check();
      assert.equal(coordinator.prepare("SELECT COUNT(*) FROM participants WHERE ack=(SELECT owner FROM freeze)").pluck().get(),3);
      assert(await stopped());
      const deniedRoles=[];
      for(const role of ["trace-maintenance","audit-rebuild","wal-role-commit","security-projector","audit-log",
        "discovery","notification","retention","audit-index","inferred-turn","wal-activation","audit-read","control-tool"]){
        await assert.rejects(guardRecoveryJob(role,async()=>assert.fail("admitted during hold")),/recovery_write_deferred/);
        deniedRoles.push(role);
      }
      note("KTX threads stopped and new job tickets denied",{roles:deniedRoles});
      security.exec("BEGIN IMMEDIATE");
      let read;
      try {
        const start=Date.now();
        read=await api("GET","auth/me");
        note("aged session under security write lock",{status:read.status,ms:Date.now()-start,unchanged:seenAt()===agedAt});
        assert.equal(read.status,200);
        assert.equal(seenAt(),agedAt);
        hold.check();
      } finally { security.exec("ROLLBACK"); }
      const probe=await api("GET","readyz");
      const login=await api("POST","auth/login",auth);
      const oidc=await api("GET","auth/oidc/callback?state=synthetic");
      const business=await mcp();
      note("during freeze",{read:read.status,ready:probe.status,login:login.status,oidc:oidc.status,mcp:business.status});
      assert.equal(read.json?.data?.me?.id,user);assert.equal(probe.status,200);
      for(const r of [login,oidc,business]){assert.equal(r.status,503);assert.equal(r.retry,"1");}
      assert(business.frozen&&!business.visible);
      assert.equal(login.json?.error?.code,"RECOVERY_FREEZE");
      step="external file writer";
      const wiki=root+"/config/wiki";
      await mkdir(wiki,{recursive:true});
      // This process deliberately does not participate. This is a canary
      // in a disposable volume, never a live account, policy or protected file.
      await writeFile(wiki+"/ir01-canary.md","Synthetic frozen writer witness\n",{flag:"wx",mode:0o600});
      hold.check();
      note("unregistered direct fixture write",{writeSucceeded:true,barrierAccepted:true});
    } finally {hold.release();}
    step="after";
    await waitFor(async()=>!await stopped());
    await waitFor(async()=> (await mcp()).visible);
    try {
      const resumed=await api("GET","auth/me");
      assert.equal(resumed.json?.data?.me?.id,user);
      assert(seenAt()>agedAt);
      note("session touch after release",{status:resumed.status,advanced:true});
    } finally { security.close(); }
    const refreshed=await api("POST","auth/login",auth);
    assert(refreshed.cookie);cookie=refreshed.cookie;
    note("after release",{login:refreshed.status,visible:true});
    await delay(350);
    step="lost KTX hold";
    const disturbed=await acquireRecoveryFreeze(root,Date.now()+10000,true);
    try {
      assert(await stopped());
      // This test runs only inside the disposable same-UID, no-network project.
      // Above we verified the process group and actual serving socket.
      process.kill(-Number(generation),"SIGCONT");
      await waitFor(()=>coordinator.prepare("SELECT ack FROM participants WHERE ingress='ktx'").pluck().get()===null);
      assert.throws(()=>disturbed.check(),/recovery_writer_changed/);
      note(step,{lostVote:true,publicationRefused:true});
    } finally {disturbed.release()}
    await waitFor(async()=> (await mcp()).visible);
    step="passive checkpoint";
    const owner=db(audit);
    const reader=db(audit,true);
    try {
      assert.equal(owner.pragma("journal_mode",{simple:true}),"wal");
      // Fixture seeding can overlap the last resumed MCP audit commit.
      // Only these two setup writes wait. Probe immediate post-refusal access
      // with a zero busy timeout, exactly as in the blocked-writer control.
      owner.pragma("busy_timeout=1500");
      owner.exec("CREATE TABLE ir01_fixture(marker INTEGER PRIMARY KEY); INSERT INTO ir01_fixture VALUES(1)");
      owner.pragma("wal_checkpoint(PASSIVE)");
      reader.exec("BEGIN");
      const seen=reader.prepare("SELECT COUNT(*) FROM ir01_fixture").pluck();
      assert.equal(seen.get(),1);
      owner.exec("INSERT INTO ir01_fixture VALUES(2)");
      owner.pragma("busy_timeout=0");
      const pinned=owner.pragma("wal_checkpoint(PASSIVE)")[0];
      assert(pinned.log>pinned.checkpointed);
      step="online capture with pinned reader";
      const start=Date.now();
      await assert.rejects(capture("pinned",2500),e=>e.detail?.cause==="recovery_wal_reader_pending");
      await assert.rejects(access(archive+"/pinned/manifest.json"),{code:"ENOENT"});
      assert.equal(active(coordinator),0);
      owner.exec("BEGIN IMMEDIATE; ROLLBACK");
      const after=owner.pragma("wal_checkpoint(PASSIVE)")[0];
      assert(reader.inTransaction&&seen.get()===1&&after.log>after.checkpointed);
      note(step,{ms:Date.now()-start,complete:false,noManifest:true,
        pinnedBefore:pinned.log-pinned.checkpointed,pinnedAfter:after.log-after.checkpointed,
        readerStillActive:true,writeResumed:true});
      reader.exec("ROLLBACK");
      const drained=owner.pragma("wal_checkpoint(PASSIVE)")[0];
      assert.equal(drained.log,drained.checkpointed);
      note("explicit release of reader",{remaining:drained.log-drained.checkpointed});
    } finally {reader.close();owner.close();}
    for(const side of ["source","bundle"]){
      step="change "+side+" while snapshotting";
      const output=archive+"/"+side;
      const file="/config/wiki/ir01-canary.md";
      const before=await readFile(root+file,"utf8");
      const change=(async()=>{
        for(let i=0;i<5000;i++){
          if(await access(output+"/.ktx-ui/audit.sqlite").then(()=>true,()=>false))break;
          await delay(2);
        }
        await access(output+file);
        assert.equal(active(coordinator),1);
        // Change an equal-length synthetic file after it was copied, while the
        // product is collecting its databases. No runtime code instrumentation.
        await writeFile((side==="bundle"?output:root)+file,(side==="source"?"X":"Z")+before.slice(1));
      })();
      await Promise.all([change,assert.rejects(capture(side),e=>{
        return side==="bundle"?e.code==="RECOVERY_BUNDLE_INTEGRITY_FAILED":
          e.code==="RECOVERY_CAPTURE_UNSTABLE"||e.detail?.cause==="recovery_file_changed";
      })]);
      await assert.rejects(access(output+"/manifest.json"),{code:"ENOENT"});
      assert.equal(active(coordinator),0);
      assert.equal(await readFile(root+file,"utf8"),side==="source"?"X"+before.slice(1):before);
      note(step,{rejected:true,noManifest:true,released:true});
    }
    step="transient out-of-band writer";
    const transient=root+"/config/wiki/transient.md";
    const mutate=(async()=>{
      const canary=archive+"/transient/config/wiki/ir01-canary.md";
      for(let attempt=0;attempt<4000;attempt++) {
        if(await access(canary).then(()=>true,()=>false))break;
        await delay(2);
      }
      await access(canary);
      assert.equal(active(coordinator),1);
      await writeFile(transient,"synthetic",{flag:"wx",mode:0o600});
      await (await import("node:fs/promises")).unlink(transient);
    })();
    await Promise.all([mutate,assert.rejects(capture("transient"),e=>e.code==="RECOVERY_CAPTURE_UNSTABLE" ||
      e.detail?.cause==="recovery_authority_changed")]);
    await assert.rejects(access(archive+"/transient/manifest.json"),{code:"ENOENT"});
    assert.equal(active(coordinator),0);
    note(step,{rejected:true,noManifest:true,released:true});
    step="clean capture";
    const start=Date.now();
    const clean=await capture("clean");
    assert(clean.manifest.complete&&active(coordinator)===0);
    const copy=db(archive+"/clean/.ktx-ui/audit.sqlite",true);
    try {
      assert.equal(copy.prepare("SELECT COUNT(*) FROM ir01_fixture").pluck().get(),2);
      assert.equal(copy.pragma("integrity_check",{simple:true}),"ok");
    } finally {copy.close();}
    assert.equal(await readFile(archive+"/clean/config/wiki/ir01-canary.md","utf8"),
      await readFile(root+"/config/wiki/ir01-canary.md","utf8"));
    await waitFor(async()=> (await mcp()).visible);
    note(step,{backupHasLatestCommit:true,integrity:true,fileMatches:true,point:clean.manifest.recovery_point_id,ms:Date.now()-start,complete:true,visible:true});
    const revised=await manage("POST","connections/sqlite-demo/schema-structure",{schema:"main",tables:["orders"]});
    const manifestPath="/config/semantic-layer/sqlite-demo/_schema/main.yaml", aclPath="/webui/config/access.yaml";
    const previous=await readFile(root+aclPath);
    assert.notEqual(revised.yaml,asset.content);
    const writes=()=>Promise.all([
      api("POST","catalog/assets/upload",{...asset,content:revised.yaml,confirmOverwrite:true}),
      api("DELETE",tokenPath+"/"+label)
    ]);
    step="joint semantic and ACL writes during freeze";
    const joint=await acquireRecoveryFreeze(root,Date.now()+10000,true);
    try {
      const attempts=await writes();
      joint.check();
      for(const r of attempts){assert.equal(r.status,503);assert.equal(r.retry,"1");}
      assert.equal(await readFile(root+manifestPath,"utf8"),asset.content);
      assert(previous.equals(await readFile(root+aclPath)));
      note(step,{deferred:attempts.map(r=>r.status),unchanged:true});
    } finally {joint.release();}
    await waitFor(async()=> (await mcp()).visible);
    step="joint retry and hot snapshot";
    const hot=db(audit);
    try {
      assert.equal(hot.pragma("journal_mode",{simple:true}),"wal");
      const results=await writes();
      const code=r=>/^[\w.-]{1,70}$/.test(r.json?.error?.code??"")?r.json.error.code:undefined;
      note(step,{retry:results.map(r=>r.status),codes:results.map(code)});
      assert(results[1].json?.ok);
      await waitFor(async()=> (await mcp()).status===401);
      credential="";
      note("revoked",{status:401});
      assert(!previous.equals(await readFile(root+aclPath)));
      if(results[0].status===503){
        assert.equal(await readFile(root+manifestPath,"utf8"),asset.content);
        await delay(1000);
        results[0]=await api("POST","catalog/assets/upload",{...asset,content:revised.yaml,confirmOverwrite:true});
        note(step,{semanticRetry:results[0].status,code:code(results[0])});
      }
      assert(results[0].json?.ok);
      assert.equal(await readFile(root+manifestPath,"utf8"),revised.yaml);
      hot.pragma("busy_timeout=1500");
      hot.exec("CREATE TABLE ir02_marker(value INTEGER); INSERT INTO ir02_marker VALUES(1)");
      const walBytes=(await readFile(audit+"-wal")).length;
      assert(walBytes>32);
      const snapshot=await capture("joint");
      assert(snapshot.manifest.complete&&active(coordinator)===0);
      for(const file of [manifestPath,aclPath]){
        assert((await readFile(root+file)).equals(await readFile(archive+"/joint"+file)));
      }
      const recovered=db(archive+"/joint/.ktx-ui/audit.sqlite",true);
      try { assert.equal(recovered.prepare("SELECT value FROM ir02_marker").pluck().get(),1); }
      finally { recovered.close(); }
      note(step,{point:snapshot.manifest.recovery_point_id,walBytes,latestCommit:true,aclMatches:true,semanticMatches:true});
    } finally {hot.close();}
  } finally {coordinator.close();}
}
try { await run(); }
catch(e){
  success=false;
  const reason=[e.code,e.detail?.cause,e.message].filter(x=>typeof x==="string"&&/^(?:recovery_|RECOVERY_|ERR_|SQLITE_)[a-zA-Z_]+$/.test(x));
  report.failure={step,reason,timeout:e.name==="TimeoutError",line:e.stack?.match(/online-probe\.mjs:(\d+)/)?.[1]};
}
if(credential){
  try {
    await delay(200);
    const revoked=await api("DELETE",tokenPath+"/"+label);
    assert(revoked.json?.ok);
    const denied=await mcp();
    assert.equal(denied.status,401);
    note("revoked",{status:denied.status});
  } catch {success=false;report.cleanup="revocation unconfirmed";}
}
report.finished=new Date().toISOString();
report.result=success?"SNAPSHOT_CHECKS_PASSED":"FAIL";
report.fullWriterCoverage=false;
console.log("IR01 "+JSON.stringify(report));
if(!success)process.exitCode=1;
