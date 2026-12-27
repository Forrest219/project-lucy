// REQ-0174 IR-02/03/04/05/08, isolated synthetic Compose volumes only. No host copies of
// security stores or archives. Only non-secret observations go to the report.
import { mkdtempSync, chmodSync, writeFileSync, unlinkSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { createHash, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";
import { reconciliation, negativeControls, rejectStaleExecution, sessionContrast } from "./reconcile.mjs";
import assert from "node:assert/strict";

const { IR_IMAGE, IR_REVISION, IR_IMAGE_ID } = process.env;
assert(IR_IMAGE && /^[0-9a-f]{40}$/.test(IR_REVISION) && /^sha256:[0-9a-f]{64}$/.test(IR_IMAGE_ID));
const wal=process.env.IR_WAL==="1";
const full=!wal&&process.env.IR_FULL==="1";
const takeover=full||process.env.IR_TAKEOVER==="1";
assert(!wal || takeover, "WAL drill requires takeover and independent reissue");
let migrated=false;
const resultMarker="ir_probe_"+randomBytes(12).toString("hex");
const task = "ir05-" + Date.now().toString(36) + "-" + randomBytes(3).toString("hex");
const source = task+"-source", recovery = task+"-recovery";
const report = { task,operator:"isolated fixture operator",full,takeover,storage:wal?"wal":"legacy", image:IR_IMAGE_ID, revision:IR_REVISION, started:new Date().toISOString(), checks:[] };
let stage="prepare", branch=takeover?"matched":"stale";
const observe=(label, facts={})=>{
  report.checks.push({label,branch,at:new Date().toISOString(),...facts});
  console.log(label);
};
const secretDir=mkdtempSync(tmpdir()+"/ir-private-");
chmodSync(secretDir,0o700);
const bootstrap=randomBytes(32).toString("hex");
const privateFile=secretDir+"/webui-bootstrap-token";
writeFileSync(privateFile,bootstrap,{mode:0o600,flag:"wx"});
const password=randomBytes(28).toString("hex")+"!A2a";
const settings={
  LUCY_SQLITE_DEMO_IMAGE:IR_IMAGE, LUCY_SQLITE_DEMO_SECRET_DIR:secretDir,
  LUCY_SQLITE_DEMO_WEBUI_HOST_PORT:"127.0.0.1:55547", LUCY_SQLITE_DEMO_PROXY_HOST_PORT:"127.0.0.1:57947",
  LUCY_RECOVERY_CANDIDATE:IR_IMAGE, LUCY_RECOVERY_OFFLINE_FIXTURE:source+"_lucy-sqlite-demo-data"
};
function docker(args,input,soft=false){
  const proc=spawnSync("docker",args,{encoding:"utf8",input,timeout:125000,
    env:{...process.env,...settings,IR_PARTIAL_VOLUME:task+"-"+branch}});
  if (proc.status===0) return proc.stdout.trim();
  if (soft) return null;
  const code=(proc.stderr+proc.stdout).match(/"code":"(RECOVERY_[A-Z_]+)"/)?.[1]
    ??proc.stderr.match(/Error: (ir_[A-Za-z0-9_]+)\b/)?.[1];
  throw Error(code ?? "compose_"+args[0]+"_failed_"+proc.status);
}
const compose=(area,...args)=>["compose","-p",area,...(area===source ?
  ["-f","deploy/compose/docker-compose.sqlite-demo.yml","-f","scripts/uat/req0251/limits.yml"]:
  ["-f","deploy/compose/docker-compose.req0174-integrated.yml","-f","scripts/uat/req0174/partial.yml"]),...(migrated ? ["-f","scripts/uat/req0174/wal-"+(area===source?"source":"target")+".yml"] : []),...args];
const src=(...args)=>docker(compose(source,...args));
const rec=(...args)=>docker(compose(recovery,...args));
const runtime=(area,...args)=>["exec","-i","-w","/app/webui",area+"-"+(area===source?"lucy":"runtime")+"-1",...args];
const job=(service,...args)=>rec("run","--rm","--no-deps",service,...args);
function safeResult(raw) { return JSON.parse(raw.split("\n").at(-1)); }
function cli(...args) { return docker(runtime(recovery,"node","--import","tsx","server/recovery/cli.ts",...args)); }
const status=()=>safeResult(cli("status","--target","/data/lucy"));
const verify=()=>safeResult(cli("verify","--target","/data/lucy","--current","/current"));
function inspect(area,format) {
  return docker(["inspect","--format",format,area+"-"+(area===source?"lucy":"runtime")+"-1"]);
}
async function start(area,restart=false) {
  const id=area===source?"lucy":"runtime";
  const start=performance.now();
  if(restart) docker(compose(area,"restart",id));
  else docker(compose(area,"up","--no-build","--pull","never","-d","--no-deps",id));
  assert.equal(inspect(area,"{{.Image}}"),IR_IMAGE_ID);
  assert.equal(docker(runtime(area,"cat","/app/BUILD_REVISION")),IR_REVISION);
  if(area===recovery) {
    assert.equal(inspect(area,"{{.HostConfig.NetworkMode}}"),"none");
    const mounts=JSON.parse(inspect(area,"{{json .Mounts}}"));
    assert(mounts.some(m=>m.Destination==="/current" && !m.RW && m.Name===settings.LUCY_RECOVERY_OFFLINE_FIXTURE));
    assert(mounts.some(m=>m.Destination==="/data/lucy" && m.RW && m.Name===task+"-"+branch));
  }
  for(let i=0;i<60;i++) {
    const ready=docker(runtime(area,"node","-e",
      'fetch("http://127.0.0.1:5174/api/readyz").then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))'),undefined,true);
    if(ready!==null) {
      if(migrated) {
        const state=safeResult(docker(runtime(area,"node","-e",`
          const db=new(require('better-sqlite3'))('/data/lucy/.lucy-access/access.sqlite',{readonly:true,fileMustExist:true});
          console.log(JSON.stringify(db.prepare('SELECT status FROM migration_state WHERE singleton=1').get()));
          db.close();
        `)));
        assert.equal(state.status,"completed");
        observe("access WAL",{completed:true,area:area===source?"source":"target"});
      }
      observe(area===source?"source ready":"target ready",{restart,ms:Math.round(performance.now()-start)}); return; }
    await pause(800);
  }
  throw Error("startup_unconfirmed");
}
const adminId="ir_owner", connection="sqlite-demo";
let cookie="";
function api(area,method,route,body,headers={}) {
  const code='const input=JSON.parse(require("node:fs").readFileSync(0,"utf8"));fetch("http://127.0.0.1:5174/api/"+input.route,{method:input.method,headers:input.headers,body:JSON.stringify(input.body)}).then(async r=>console.log(JSON.stringify({code:r.status,cookie:r.headers.getSetCookie().map(v=>v.split(";")[0]).join("; "),body:await r.json()})))';
  return JSON.parse(docker(runtime(area,"node","-e",code),JSON.stringify({route,method,body,
    headers:{...(cookie?{cookie}:{}),...(body?{"content-type":"application/json"}:{}),...headers}})));
}
function checked(method,route,body) {
  const result=api(source,method,route,body);
  if(!result.body?.ok) throw Error(route.split("/").slice(0,2).join("_")+"_"+result.code+"_"+result.body?.error?.code);
  return result.body.data;
}
function login(first=false) {
  cookie="";
  const result=api(source,"POST",first?"auth/bootstrap":"auth/login",{adminId,password,...(first?{displayName:"IR operator"}:{})},
    first?{"x-lucy-bootstrap-token":bootstrap}:{});
  if(first && !result.cookie && result.body.ok)return login();
  assert(result.body.ok&&result.cookie);
  cookie=result.cookie;secrets.push(cookie);
}
const accounts=["ir_east","ir_south","ir_departed","ir_revoke","ir_ops",...(takeover?["ir_narrow"]:[])];
const issued=new Map();
const label="ir-synthetic";
function seed(){
  stage="synthetic dataset";
  const code='const db=new (require("better-sqlite3"))("/data/lucy/data/sqlite-demo-fixture.sqlite",{fileMustExist:true});db.exec(require("node:fs").readFileSync(0,"utf8"));db.close()';
  docker(runtime(source,"node","-e",code),`
    CREATE TABLE ir_sales(order_id INTEGER PRIMARY KEY,region TEXT,amount INTEGER,paid INTEGER,refunded INTEGER);
    INSERT INTO ir_sales VALUES(1,'East',100,1,0),(2,'East',40,1,1),(3,'East',20,0,0),(4,'South',70,1,0);
    ALTER TABLE ir_sales ADD COLUMN result_tag TEXT;
    UPDATE ir_sales SET result_tag='${resultMarker}';`);
  if(!checked("GET","connections").connections.some(c=>c.id===connection)) {
    for(const dryRun of [true,false]) checked("POST","connections",{id:connection,driver:"sqlite",database:"data/sqlite-demo-fixture.sqlite",schemas:["main"],dryRun});
  }
  const tables=["orders","people","ir_sales"];
  const manifest=checked("POST","connections/"+connection+"/schema-structure",{schema:"main",tables});
  assert(tables.every(name=>manifest.yaml.includes("table: "+name)));
  const asset={connectionId:connection,schema:"main",assetKind:"schema_manifest",filename:"main.yaml",content:manifest.yaml};
  assert(checked("POST","catalog/assets/validate",asset).valid);
  checked("POST","catalog/assets/upload",{...asset,confirmOverwrite:true});
  checked("PUT","connections/"+connection+"/enabled-tables",{enabledTables:tables,dryRun:false});
  docker(runtime(source,"node","-e",
    'require("node:fs").writeFileSync("/data/lucy/config/semantic-layer/sqlite-demo/ir_sales.yaml",require("node:fs").readFileSync(0),{flag:"wx"})'),
    "name: ir_sales\ngrain: [order_id]\nmeasures:\n  - name: net_amount\n    expr: sum(case when paid=1 and refunded=0 then amount else 0 end)\n  - name: raw_count\n    expr: count(distinct order_id)\n");
  assert(checked("POST","semantic-assets/reindex",{force:true}).reindex.ok);
  if(takeover){
    // Non-production sentinels. Use the actual budget writer so both state
    // and the idempotency row exist even for clients without a question id.
    stage="seed private and budget controls";
    docker(runtime(source,"node","--import","tsx","--input-type=module","-e",`
      import fs from "node:fs";
      import {randomBytes} from "node:crypto";
      import {saveBudgetState,closeAuditDb} from "./server/proxy/audit.ts";
      const privateDir="/data/lucy/.ktx/secrets";
      fs.mkdirSync(privateDir,{recursive:true,mode:0o700});
      fs.writeFileSync(privateDir+"/ir-material-password",randomBytes(32).toString("hex"),{mode:0o600,flag:"wx"});
      try{
        await saveBudgetState("ir-budget",{startedAt:Date.now(),originStartedAt:Date.now(),calls:4,
          continuations:1,attempts:5,peakConcurrency:1,currentConcurrency:0,generation:7,busyMs:37},"ir-once");
      }finally{closeAuditDb();}
    `));
  }
  stage="operator provisioning";
  // Create the narrower role before capture. Later change only one Agent's
  // binding, never the shared Role generation required for local admission.
  for(const name of ["East","South",...(takeover?["Metadata"]:[])]){
    const region=name==="Metadata"?"East":name;
    const roleId=name==="Metadata"?"ir_metadata":"ir_"+region.toLowerCase()+"_role";
    const tools=[...(name==="Metadata"?[]:["data_query_run"]),"data_schema_get","data_catalog_list"];
    const role={permission_model_version:2,allow:{connections:[connection],tools,
      tableSelectors:[{connection,schema:"main",names:["ir_sales"],row_access:"scoped",
        row_policy:{predicates:[{field:"region",op:"eq",value:region}]}}]}};
    const preview=checked("POST","admin/roles/preview-row-policy",{roleId,role,operation:"role.create",confirmationOnly:true,
      tables:[{connection,schema:"main",name:"ir_sales"}]});
    assert(preview.confirmation);
    checked("POST","admin/roles",{roleId,role,dryRun:false,rowPolicyConfirmation:preview.confirmation});
  }
  checked("POST","admin/roles",{roleId:"ir_control",dryRun:false,role:{permission_model_version:2,
    allow:{ops:[{tools:["gov_role_read"],asset_kinds:["governance"],actions:["read"]}]}}});
  for (const id of accounts) {
    const roles=id==="ir_ops"?["ir_control"]:[id==="ir_south"?"ir_south_role":"ir_east_role"];
    checked("POST","admin/agents",{dryRun:false,agent:{id,name:id,enabled:true,roles}});
    const response=checked("POST","admin/agents/"+id+"/tokens",{label,expires_at:new Date(Date.now()+3600000).toISOString(),device_name:"ir05"});
    const token=response.token??response.accessToken??response.secret??response.plaintext;
    assert(token);
    issued.set(id,token);
  }
}

// Runs in the actual runtime container, calling the public proxy over loopback.
// Credential input on stdin, never Docker arguments. No result rows in output.
async function publicClient() {
  const {readFileSync}=await import("node:fs");
  const {token,control,expected,extended,marker}=JSON.parse(readFileSync(0,"utf8"));
  let sequence=0;
  const headers={"content-type":"application/json",authorization:"Bearer "+token,accept:"application/json, text/event-stream"};
  async function rpc(method,params) {
    const res=await fetch("http://127.0.0.1:7879/mcp",{method:"POST",headers,
      body:JSON.stringify({jsonrpc:"2.0",id:method.startsWith("notifications/")?undefined:++sequence,method,params})});
    const text=await res.text();
    if(res.headers.get("mcp-session-id"))headers["mcp-session-id"]=res.headers.get("mcp-session-id");
    const json=text.trim().startsWith("{")?JSON.parse(text):text.split("\n").filter(v=>v.startsWith("data:")).map(v=>JSON.parse(v.slice(5).trim())).at(-1);
    return {status:res.status,json};
  }
  const init=await rpc("initialize",{protocolVersion:"2025-03-26",capabilities:{},clientInfo:{name:"ir05",version:"1"}});
  if(init.status!==200 || !headers["mcp-session-id"]) return {status:init.status,code:init.json?.error?.code??"no_session"};
  await rpc("notifications/initialized",{});
  const list=await rpc("tools/list",{});
  const tools=list.json?.result?.tools?.map(t=>t.name)??[];
  if(control)return {status:list.status,visible:tools.some(name=>["gov_role_read","ops_role_read"].includes(name))};
  const query={connectionId:"sqlite-demo",measures:["ir_sales.net_amount","ir_sales.raw_count"]};
  const call=async args=>rpc("tools/call",{name:"lucy_query",arguments:args});
  if(extended)query.dimensions=[{field:"ir_sales.result_tag"}];
  const callMs=[];
  let firstLegal;
  let proven=0;
  for (let i=0;i<2;i++){
    const started=Date.now();
    const out=await call(query);
    callMs.push(Date.now()-started);
    const result=out.json?.result;
    const rows=result?.structuredContent?.rows??result?.data?.rows;
    if(out.status!==200||result?.isError||!Array.isArray(rows)||rows.length!==1) return {status:out.status,code:result?.data?.reason??result?.data?.code??"no_result"};
    const data=Object.values(rows[0]);
    if(extended&&!data.includes(marker))return {status:out.status,code:"marker_mismatch"};
    const totals=data.filter(v=>v!==marker).map(Number).sort((a,b)=>a-b);
    if(JSON.stringify(totals)!==JSON.stringify(expected)) return {status:out.status,code:"ground_truth_mismatch"};
    proven++;firstLegal??=new Date().toISOString();
  }
  let empty;
  if(extended){
    const out=await call({...query,filters:[{field:"ir_sales.region",op:"eq",value:"NoSuchRegion"}]});
    const result=out.json?.result,rows=result?.structuredContent?.rows??result?.data?.rows;
    empty=out.status===200&&!result?.isError&&Array.isArray(rows)&&!rows.length;
  }
  const cross=await call({connectionId:"sqlite-demo",dimensions:[{field:"people.region"}]});
  return {status:200,proven,...(extended?{firstLegal,callMs,empty}:{}),crossDenied:cross.json?.result?.isError===true && !cross.json?.result?.structuredContent?.rows?.length,reason:cross.json?.result?.data?.reason};
}

function probe(area,id,deny=false,replacement) {
  stage=branch+" "+area+" "+id;
  const start=performance.now();
  const facts=JSON.parse(docker(runtime(area,"node","--input-type=module","-e",
    "console.log(JSON.stringify(await ("+publicClient.toString()+")()))"),
    JSON.stringify({token:replacement??issued.get(id),extended:takeover,marker:resultMarker,control:id==="ir_ops",expected:id==="ir_south"?[1,70]:[3,100]})));
  observe((area===source?"source ":"target ")+id,{...facts,...(replacement?{replacement:true}:{}),ms:Math.round(performance.now()-start)});
  if(deny==="retired"&&facts.status===401)return;
  if(deny) {assert.equal(facts.status,503);assert.equal(facts.code,"RECOVERY_ISOLATED");}
  else if(id==="ir_ops")assert(facts.visible);
  else {assert.equal(facts.proven,2);assert(facts.crossDenied);if(takeover)assert(facts.empty);}
}
const backup="/backup/recovery", checkpointName=id=>"/checkpoint/"+id+".json";
function checkpoint(id) {
  stage="checkpoint "+id;
  const result=safeResult(job("checkpoint","checkpoint","--source","/data/lucy","--baseline",checkpointName(id)));
  assert.equal(result.checkpoint,"exported");observe(stage);
}
async function readerOn(){
  rec("up","-d","--no-build","--pull","never","authority-reader");
  await pause(700);
}
const readerOff=()=>rec("stop","authority-reader");
function restore(id,expected) {
  stage="restore "+id;
  const result=safeResult(job("restore","restore","--bundle",backup,"--target","/data/lucy",
    "--current","/current","--baseline",checkpointName(id)));
  assert.equal(result.task,task);assert.equal(result.point,report.point);
  if(takeover){
    assert.equal(result.security,expected);
    return reportRestore(result);
  }
  observe(stage,{security:result.security,reason:result.reason,execution:result.execution,ms:result.duration_ms});
  assert.equal(result.security,expected);
}
function adopt(){
  stage="adopt execution";
  const start=performance.now(), result=verify();
  assert.equal(result.security,"partial");assert.equal(result.execution,"verified");
  const state=status();
  assert.equal(state.scope,"partial");assert.equal(state.phase,"verified");
  observe(stage,{ms:Math.round(performance.now()-start),phase:state.phase,scope:state.scope});
}
function oldSession(){
  const check=api(recovery,"GET","auth/me");
  assert([401,403,503].includes(check.code));
  observe("prior session denied",{status:check.code});
}
const nr=ms=>Math.round(ms);
const secrets=[bootstrap,password];
function inspectRedaction(surface, text){
  const sessionValues=secrets.flatMap(s=>s.split("; ").map(pair=>pair.split("=")[1])).filter(v=>v?.length>20);
  const clear=[...secrets,...sessionValues,...issued.values(),resultMarker].every(value=>!text.includes(value));
  observe("redaction",{surface,clear});
  assert(clear);
}
function inspectLogs(area) {
  inspectRedaction(area===source?"source logs":"target logs",
    docker(compose(area,"logs","--no-color",area===source?"lucy":"runtime")));
}
function compareConnections(area,operation,token){
  stage="held and fresh MCP "+operation;
  const before=performance.now();
  const facts=safeResult(docker(runtime(area,"node","--input-type=commonjs","-e",
    "("+sessionContrast.toString()+")(require).then(x=>console.log(JSON.stringify(x)))"),
    JSON.stringify({operation,cookie,token,marker:resultMarker})));
  observe(stage,{...facts,ms:nr(performance.now()-before)});
}
function reconcileTarget(){
  stage="target independent history";
  const start=performance.now();
  const facts=safeResult(rec("run","--rm","--no-deps","--entrypoint","node","restore","-e",
    "console.log(JSON.stringify(("+reconciliation.toString()+")(require).restored()))"));
  observe(stage,{...facts,ms:nr(performance.now()-start)});
}
function verifyNegativeControls(stale){
  stage=stale?"stale baseline and merged denials":"damaged copies and foreign authority";
  const start=performance.now();
  const facts=safeResult(rec("run","--rm","--no-deps","--entrypoint","node","restore","--import","tsx",
    "--input-type=commonjs","-e","("+negativeControls.toString()+")(require,"+stale+").then(x=>console.log(JSON.stringify(x)))"));
  observe(stage,{...facts,ms:nr(performance.now()-start)});
}
function measuredCapture(){
  // Poll the private coordinator read-only from a separate process while the
  // unmodified product CLI captures. Count actual concurrent acknowledgements
  // independently of the product receipt. Record no PIDs or lease secrets.
  const code=`
    const fs=require("node:fs"), DB=require("better-sqlite3");
    const file="/data/lucy/.ktx-ui/recovery-coordinator.sqlite";
    let db, first, last, n=0, confirmed=0;
    const oracle=(${reconciliation.toString()})(require);
    const beforeAt=new Date().toISOString();
    const before=oracle.before(${wal});
    const beforeEnd=new Date().toISOString();
    const child=require("node:child_process").spawn(process.execPath,["--import","tsx","server/recovery/cli.ts",...process.argv.slice(1)]);
    let raw="";
    child.stdout.on("data",chunk=>raw+=chunk);
    const timer=setInterval(()=>{
      if(!fs.existsSync(file))return;
      try{
        db??=new DB(file,{readonly:true,fileMustExist:true,timeout:0});
        if(db.prepare("SELECT 1 FROM freeze").get()){
          first??=Date.now();last=Date.now();n++;
          const votes=db.prepare("SELECT ingress,profile,pid FROM participants JOIN freeze_members USING(id) WHERE ack=(SELECT owner FROM freeze)").all();
          if(votes.length===3 && votes.every(v=>v.profile==="split-wal-write") &&
             new Set(votes.map(v=>v.pid)).size===3 &&
             votes.map(v=>v.ingress).sort().join(",")==="control,ktx,proxy" &&
             !db.prepare("SELECT 1 FROM recovery_writes").get()) confirmed++;
        }
      }catch{}
    },1);
    child.once("close",exit=>{
      clearInterval(timer);
      db?.close();
      if(exit||!n)process.exit(1);
      const receipt=JSON.parse(raw.trim().split("\\n").at(-1));
      const checkedAt=Date.now();
      const independent=oracle.verifyCapture(before,${wal},receipt);
      console.log(JSON.stringify({...receipt,first,last,n,confirmed,beforeAt,beforeEnd,independent,verifyMs:Date.now()-checkedAt}));
    });`;
  const capture=safeResult(rec("run","--rm","--no-deps","--entrypoint","node","capture","-e",code,"capture","--source","/data/lucy","--bundle",backup,"--task",task,...(wal?[]:["--offline"])));
  assert(capture.independent?.beforeMatches&&Date.parse(capture.beforeEnd)<=capture.first);
  observe("before freeze inventory",{start:capture.beforeAt,end:capture.beforeEnd});
  if(wal)assert(capture.confirmed>0);
  observe(wal?"split WAL online freeze":"offline freeze observed",{confirmedSamples:capture.confirmed,first:new Date(capture.first).toISOString(),last:new Date(capture.last).toISOString(),
    lowerBoundMs:capture.last-capture.first,samples:capture.n});
  observe("captured files and database reconciliation",{...capture.independent,ms:capture.verifyMs});
  const raw=rec("run","--rm","--no-deps","--entrypoint","cat","restore",backup+"/manifest.json");
  inspectRedaction("manifest",raw);
  const references=JSON.parse(raw).external_references;
  assert.equal(Object.keys(references).length,1);
  assert(references.LUCY_WEBUI_BOOTSTRAP_TOKEN_FILE===createHash("sha256").update(bootstrap).digest("hex"));
  observe("external reference matched",{count:1});
  return capture;
}
function restoreWithoutBaseline(owner){
  stage="restore without baseline";
  const receipt=safeResult(job("restore","restore","--bundle",backup,"--target","/data/lucy",
    "--current","/current",...(owner?["--owner",owner]:[])));
  assert.equal(receipt.task,task);assert.equal(receipt.point,report.point);
  assert.equal(receipt.restore,"files_verified");assert.equal(receipt.security,"isolated");
  assert.equal(receipt.execution,"pending");assert.equal(receipt.business,"pending");
  if(!owner)assert(receipt.next.some(step=>step.includes("Owner")&&step.includes("缺少")));
  reportRestore(receipt);
}
function reportRestore(receipt){
  // Times recorded in the volume by the unmodified CLI. The admission claim
  // follows integrity checks. Rotation follows copy and per-file verification.
  const times=safeResult(rec("run","--rm","--no-deps","--entrypoint","node","restore","-e",`
    const info=f=>require("node:fs").statSync("/data/lucy/.ktx-ui/"+f);
    console.log(JSON.stringify([info("recovery-admission").birthtimeMs,
      info("webui-session-secret").mtimeMs,info("recovery-admission/state.json").mtimeMs]));
  `));
  const [claim,rotation,final]=times;
  const throughClaim=nr(receipt.duration_ms-(final-claim));
  assert(throughClaim>=0&&rotation>=claim&&final>=rotation);
  observe(stage,{ms:receipt.duration_ms,security:receipt.security,reason:receipt.reason,
    throughIntegrityAndClaimMs:throughClaim,installAndVerifyMs:nr(rotation-claim),securityMs:nr(final-rotation),
    ownerInstructions:receipt.security==="isolated",handoff:receipt.security==="isolated"?"security owner":"execution operator"});
  reconcileTarget();
}
async function globalTest(ownerUid,oldCookie,keepSource=false) {
  const checkOld=()=>{
    const old=api(recovery,"GET","auth/me",undefined,{cookie:oldCookie});
    observe("captured session denied",{status:old.code});
    assert.equal(old.code,401);
    const mode=api(recovery,"GET","auth/status",undefined,{cookie:oldCookie}).body?.data;
    assert(mode?.mode==="required"&&mode.me===null);
    const claim=api(recovery,"POST","auth/bootstrap",{adminId:"blocked_claim",password},{cookie:""});
    observe("bootstrap closed",{status:claim.code});
    assert([401,403,409,503].includes(claim.code));
  };
  for(const owner of [undefined,ownerUid]){
    branch=owner?"owner":"noowner";
    job("prepare-target");
    restoreWithoutBaseline(owner);
    await start(recovery);
    const state=status();
    assert.equal(state.ownerConfirmed,!!owner);
    assert.equal(state.phase,"isolated");
    checkOld();cookie="";
    for(const id of accounts)probe(recovery,id,true);
    stage="owner sign-in";
    const login=api(recovery,"POST","auth/login",{adminId,password});
    observe(stage,{status:login.code,ownerConfirmed:state.ownerConfirmed});
    if(!owner){
      assert.equal(login.code,503);
      inspectLogs(recovery);
      rec("stop","runtime");
      continue;
    }
    assert(login.body.ok&&login.cookie);
    cookie=login.cookie;
    secrets.push(cookie);
    const request=(method,route,body)=>{
      const result=api(recovery,method,route,body);
      if(!result.body?.ok)throw Error("owner_"+result.code+"_"+result.body?.error?.code);
      return result.body.data;
    };
    assert.equal(request("GET","auth/me").me.id,adminId);
    const forbidden=api(recovery,"GET","connections");
    assert.equal(forbidden.code,503);
    const route="admin/agents/ir_east", issue=route+"/tokens";
    const payload={label:"ir-new",expires_at:new Date(Date.now()+3600000).toISOString(),device_name:"ir05"};
    stage="premature issue denied";
    const early=api(recovery,"POST",issue,payload);
    observe(stage,{status:early.code,code:early.body?.error?.code,unrelated:forbidden.code});
    assert.equal(early.code,409);assert.equal(early.body.error.code,"RECOVERY_REVOCATION_REQUIRED");
    for(const [id,key] of [...accounts.map(id=>[id,label]),["demo_agent","p0-sqlite-demo-full"],["east_agent","p0-sqlite-demo-east"],["none_agent","p0-sqlite-demo-none"]]){
      stage="retire "+id;
      request("DELETE","admin/agents/"+id+"/tokens/"+key);
      observe(stage);
    }
    stage="regrant";
    for(const id of accounts)probe(recovery,id,true);
    for(const enabled of [false,true]){
      request("PATCH",route,{dryRun:false,patch:{enabled,roles:["ir_east_role"]}});
      observe(enabled?"explicit scoped grant":"disable prior assignment");
    }
    stage="owner reissue";
    const response=request("POST",issue,payload);
    const token=response.token??response.accessToken??response.secret??response.plaintext;
    assert(token && !Array.from(issued.values()).includes(token));
    secrets.push(token);observe(stage);
    probe(recovery,"ir_east",true,token);
    const confirm=()=>{
      stage="verify successor";
      const start=performance.now();
      const result=safeResult(cli("verify","--target","/data/lucy","--current","/current","--agent","ir_east"));
      assert.equal(result.execution,"verified");assert.equal(result.business,"pending");
      assert.equal(result.point,report.point);
      const ms=nr(performance.now()-start);
      assert.equal(status().phase,"verified");
      observe(stage,{ms});
    };
    confirm();
    probe(recovery,"ir_east",false,token);
    for(const id of accounts)probe(recovery,id,true);
    checkOld();
    await start(recovery,true);
    probe(recovery,"ir_east",true,token);
    confirm();
    probe(recovery,"ir_east",false,token);
    probe(recovery,"ir_east",true);
    compareConnections(recovery,"replacement",token);
    observe("retire replacement");
    probe(recovery,"ir_east","retired",token);
    inspectLogs(recovery);
    rec("stop","runtime");
  }
  if(keepSource){cookie=oldCookie;return;}
  readerOff();
  stage="retire synthetic credentials";
  await start(source);login();
  for(const id of accounts.filter(id=>id!=="ir_revoke"))checked("DELETE","admin/agents/"+id+"/tokens/"+label);
  observe(stage);
  inspectLogs(source);
  inspectRedaction("report",JSON.stringify(report));
}

async function scenario(){
  assert.equal(docker(["image","inspect",IR_IMAGE,"--format","{{.Id}}"]),IR_IMAGE_ID);
  assert.equal(docker(["volume","inspect",settings.LUCY_RECOVERY_OFFLINE_FIXTURE],undefined,true),null);
  src("run","--rm","--no-deps","lucy-data-init");
  stage="read-only reference preflight";
  const preflight=rec("run","--rm","--no-deps","--entrypoint","node","capture","-e",`
    const fs=require("node:fs"), f=process.env.LUCY_WEBUI_BOOTSTRAP_TOKEN_FILE;
    const st=fs.lstatSync(f);
    if(!st.isFile()||st.nlink!==1||![0o400,0o440,0o600,0o640].includes(st.mode&0o777)||!fs.readFileSync(f).length)process.exit(1);
    console.log("verified")`);
  assert.equal(preflight,"verified");
  observe(stage,{private:true});
  await start(source);
  login(true);
  seed();
  const ownerUid=takeover?checked("GET","admin/admins/duty-policy").accounts.find(a=>a.id===adminId)?.account_uid:undefined;
  if(takeover) assert(ownerUid);
  if(wal){
    // Only the synthetic source is bootstrapped in file mode. The official
    // entrypoint migrates it once. Both sides of every recovery use split WAL.
    stage="source WAL migration";
    src("stop","lucy");
    migrated=true;
    await start(source);
    login();
  }
  const capturedCookie=cookie;
  for(const id of accounts)probe(source,id);
  if(!wal)src("stop","lucy");
  rec("up","-d","--no-build","--pull","never","keep-volumes");
  job("prepare");
  job("copy-dataset");
  stage="capture";
  const capture=takeover?measuredCapture():safeResult(job("capture","capture","--source","/data/lucy","--bundle",backup,"--task",task,"--offline"));
  report.point=capture.point;assert.equal(capture.capture,"complete");observe(stage,{ms:capture.duration_ms});
  if(wal)src("stop","lucy");
  await readerOn();checkpoint("old");
  if(takeover){
    verifyNegativeControls(false);
    restore("old","restored");
    await start(recovery);
    oldSession();probe(recovery,"ir_east",true);
    stage="reject prior execution generation";
    observe(stage,safeResult(docker(runtime(recovery,"node","-e",
      "console.log(JSON.stringify(("+rejectStaleExecution.toString()+")(require)))"))));
    stage="verify unchanged readers";
    const verifiedStart=performance.now(),result=verify();
    assert.equal(result.execution,"verified");assert.equal(result.point,report.point);
    observe(stage,{ms:nr(performance.now()-verifiedStart)});
    stage="runtime mirror and adopted publication";
    observe(stage,safeResult(docker(runtime(recovery,"node","-e",
      "console.log(JSON.stringify(("+reconciliation.toString()+")(require).execution()))"))));
    for(const id of ["ir_east","ir_south"])probe(recovery,id);
    inspectLogs(recovery);
    rec("stop","runtime");
  }
  readerOff();
  stage="local change";
  await start(source);
  login();
  if(!takeover){
    checked("PATCH","admin/agents/ir_departed",{dryRun:false,patch:{enabled:false}});
    checked("DELETE","admin/agents/ir_revoke/tokens/"+label);
  }else{
    for(const [operation,id] of [["disable","ir_departed"],["revoke","ir_revoke"],["narrow","ir_narrow"]]){
      compareConnections(source,operation,issued.get(id));
    }
    stage="invalidate captured session";
    const logout=api(source,"POST","auth/logout",undefined,{cookie:capturedCookie});
    assert(logout.body?.ok);
    const retired=api(source,"GET","auth/me",undefined,{cookie:capturedCookie});
    assert.equal(retired.code,401);
    observe(stage,{status:retired.code});
  }
  probe(source,"ir_east");probe(source,"ir_south");
  src("stop","lucy");await readerOn();
  checkpoint("fresh");
  if(takeover)verifyNegativeControls(true);
  if(takeover&&!full)return globalTest(ownerUid,capturedCookie);
  if(full){
    // The subsequent shared-role change MUST invalidate the old policy.
    // Run reissue first and preserve the source for the partial drill.
    await globalTest(ownerUid,capturedCookie,true);
    branch="stale";job("prepare-target");
  }
  restore("old","isolated");
  await start(recovery);
  oldSession();
  for(const id of accounts)probe(recovery,id,true);
  inspectLogs(recovery);
  rec("stop","runtime");
  branch="partial";job("prepare-target");
  restore("fresh","partial");
  await start(recovery);
  assert.equal(status().phase,"pending_execution");
  oldSession();
  probe(recovery,"ir_east",true);
  adopt();
  oldSession();
  for(const id of accounts)probe(recovery,id,!["ir_east","ir_south"].includes(id));
  inspectLogs(recovery);
  await start(recovery,true);
  assert.equal(status().phase,"pending_execution");
  probe(recovery,"ir_south",true);
  adopt();
  probe(recovery,"ir_east");probe(recovery,"ir_south");probe(recovery,"ir_departed",true);
  inspectLogs(recovery);
  rec("stop","runtime");readerOff();
  stage="new revocation";
  await start(source);
  login();
  checked("DELETE","admin/agents/ir_east/tokens/"+label);
  src("stop","lucy");await readerOn();
  await start(recovery);
  assert.equal(status().phase,"isolated");
  assert.equal(docker(runtime(recovery,"node","--import","tsx","server/recovery/cli.ts","verify","--target","/data/lucy","--current","/current"),undefined,true),null);
  probe(recovery,"ir_east",true);probe(recovery,"ir_south",true);
  inspectLogs(recovery);
  rec("stop","runtime");readerOff();
  stage="shared change";branch="shared";
  await start(source);
  login();
  checked("PATCH","admin/roles/ir_control",{dryRun:false,patch:{description:"new shared role revision"}});
  src("stop","lucy");await readerOn();
  job("prepare-target");checkpoint("shared");
  restore("shared","isolated");await start(recovery);
  probe(recovery,"ir_south",true);probe(recovery,"ir_ops",true);
  inspectLogs(recovery);
  rec("stop","runtime");readerOff();
  stage="retire synthetic credentials";
  await start(source);login();
  for(const id of ["ir_south","ir_departed","ir_ops",...(full?["ir_narrow"]:[])])checked("DELETE","admin/agents/"+id+"/tokens/"+label);
  observe(stage);
  if(full){inspectLogs(source);inspectRedaction("report",JSON.stringify(report));}
}
try {
  await scenario();
  report.result="PASS";
} catch(error) {
  report.result="FAIL";report.stage=stage;
  report.reason=error.code==="ERR_ASSERTION"?"assertion":/^[A-Za-z0-9_]+$/.test(error.message)?error.message:"unconfirmed";
  console.error(stage,report.reason,error.stack?.split("\n").find(line=>line.includes("partial.mjs"))?.split("partial.mjs:").pop()?.slice(0,12));
  process.exitCode=1;
} finally {
  report.down=[recovery,source].map(area=>docker(compose(area,"down"),undefined,true)!==null);
  unlinkSync(privateFile);rmdirSync(secretDir);
  report.ended=new Date().toISOString();
  if(report.down.includes(false)) {report.result="FAIL";process.exitCode=1;}
  writeFileSync("inbox/"+task+".json",JSON.stringify(report,null,2)+"\n",{mode:0o600});
  console.log(task,report.result);
}
