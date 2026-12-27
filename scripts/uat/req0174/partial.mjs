// REQ-0174 IR-05, isolated synthetic Compose volumes only. No host copies of
// security stores or archives. Only non-secret observations go to the report.
import { mkdtempSync, chmodSync, writeFileSync, unlinkSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";
import assert from "node:assert/strict";

const { IR_IMAGE, IR_REVISION, IR_IMAGE_ID } = process.env;
assert(IR_IMAGE && /^[0-9a-f]{40}$/.test(IR_REVISION) && /^sha256:[0-9a-f]{64}$/.test(IR_IMAGE_ID));
const task = "ir05-" + Date.now().toString(36) + "-" + randomBytes(3).toString("hex");
const source = task+"-source", recovery = task+"-recovery";
const report = { task, image:IR_IMAGE_ID, revision:IR_REVISION, started:new Date().toISOString(), checks:[] };
let stage="prepare", branch="stale";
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
  const code=(proc.stderr+proc.stdout).match(/"code":"(RECOVERY_[A-Z_]+)"/)?.[1];
  throw Error(code ?? "compose_"+args[0]+"_failed_"+proc.status);
}
const compose=(area,...args)=>["compose","-p",area,...(area===source ?
  ["-f","deploy/compose/docker-compose.sqlite-demo.yml","-f","scripts/uat/req0251/limits.yml"]:
  ["-f","deploy/compose/docker-compose.req0174-integrated.yml","-f","scripts/uat/req0174/partial.yml"]),...args];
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
    if(ready!==null) { observe(area===source?"source ready":"target ready",{restart,ms:Math.round(performance.now()-start)}); return; }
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
  cookie=result.cookie;
}
const accounts=["ir_east","ir_south","ir_departed","ir_revoke","ir_ops"];
const issued=new Map();
const label="ir-synthetic";
function seed(){
  stage="synthetic dataset";
  const code='const db=new (require("better-sqlite3"))("/data/lucy/data/sqlite-demo-fixture.sqlite",{fileMustExist:true});db.exec(require("node:fs").readFileSync(0,"utf8"));db.close()';
  docker(runtime(source,"node","-e",code),`
    CREATE TABLE ir_sales(order_id INTEGER PRIMARY KEY,region TEXT,amount INTEGER,paid INTEGER,refunded INTEGER);
    INSERT INTO ir_sales VALUES(1,'East',100,1,0),(2,'East',40,1,1),(3,'East',20,0,0),(4,'South',70,1,0);`);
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
  stage="operator provisioning";
  for(const region of ["East","South"]){
    const roleId="ir_"+region.toLowerCase()+"_role";
    const role={permission_model_version:2,allow:{connections:[connection],tools:["data_query_run","data_schema_get","data_catalog_list"],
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
  const {token,control,expected}=JSON.parse(readFileSync(0,"utf8"));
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
  let proven=0;
  for (let i=0;i<2;i++){
    const out=await call(query);
    const result=out.json?.result;
    const rows=result?.structuredContent?.rows??result?.data?.rows;
    if(out.status!==200||result?.isError||!Array.isArray(rows)||rows.length!==1) return {status:out.status,code:result?.data?.reason??result?.data?.code??"no_result"};
    const totals=Object.values(rows[0]).map(Number).sort((a,b)=>a-b);
    if(JSON.stringify(totals)!==JSON.stringify(expected)) return {status:out.status,code:"ground_truth_mismatch"};
    proven++;
  }
  const cross=await call({connectionId:"sqlite-demo",dimensions:[{field:"people.region"}]});
  return {status:200,proven,crossDenied:cross.json?.result?.isError===true && !cross.json?.result?.structuredContent?.rows?.length,reason:cross.json?.result?.data?.reason};
}

function probe(area,id,deny=false) {
  stage=branch+" "+area+" "+id;
  const start=performance.now();
  const facts=JSON.parse(docker(runtime(area,"node","--input-type=module","-e",
    "console.log(JSON.stringify(await ("+publicClient.toString()+")()))"),
    JSON.stringify({token:issued.get(id),control:id==="ir_ops",expected:id==="ir_south"?[1,70]:[3,100]})));
  observe((area===source?"source ":"target ")+id,{...facts,ms:Math.round(performance.now()-start)});
  if(deny) {assert.equal(facts.status,503);assert.equal(facts.code,"RECOVERY_ISOLATED");}
  else if(id==="ir_ops")assert(facts.visible);
  else {assert.equal(facts.proven,2);assert(facts.crossDenied);}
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
  observe(stage,{security:result.security,reason:result.reason,execution:result.execution,ms:result.duration_ms});
  assert.equal(result.task,task);assert.equal(result.point,report.point);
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
async function scenario(){
  assert.equal(docker(["image","inspect",IR_IMAGE,"--format","{{.Id}}"]),IR_IMAGE_ID);
  assert.equal(docker(["volume","inspect",settings.LUCY_RECOVERY_OFFLINE_FIXTURE],undefined,true),null);
  src("run","--rm","--no-deps","lucy-data-init");
  await start(source);
  login(true);
  seed();
  for(const id of accounts)probe(source,id);
  src("stop","lucy");
  job("prepare");
  job("copy-dataset");
  stage="capture";
  const capture=safeResult(job("capture","capture","--source","/data/lucy","--bundle",backup,"--task",task,"--offline"));
  report.point=capture.point;assert.equal(capture.capture,"complete");observe(stage,{ms:capture.duration_ms});
  await readerOn();checkpoint("old");readerOff();
  stage="local change";
  await start(source);
  login();
  checked("PATCH","admin/agents/ir_departed",{dryRun:false,patch:{enabled:false}});
  checked("DELETE","admin/agents/ir_revoke/tokens/"+label);
  probe(source,"ir_east");probe(source,"ir_south");
  src("stop","lucy");await readerOn();
  checkpoint("fresh");
  restore("old","isolated");
  await start(recovery);
  oldSession();
  for(const id of accounts)probe(recovery,id,true);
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
  await start(recovery,true);
  assert.equal(status().phase,"pending_execution");
  probe(recovery,"ir_south",true);
  adopt();
  probe(recovery,"ir_east");probe(recovery,"ir_south");probe(recovery,"ir_departed",true);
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
  rec("stop","runtime");readerOff();
  stage="shared change";branch="shared";
  await start(source);
  login();
  checked("PATCH","admin/roles/ir_control",{dryRun:false,patch:{description:"new shared role revision"}});
  src("stop","lucy");await readerOn();
  job("prepare-target");checkpoint("shared");
  restore("shared","isolated");await start(recovery);
  probe(recovery,"ir_south",true);probe(recovery,"ir_ops",true);
  rec("stop","runtime");readerOff();
  stage="retire synthetic credentials";
  await start(source);login();
  for(const id of ["ir_south","ir_departed","ir_ops"])checked("DELETE","admin/agents/"+id+"/tokens/"+label);
  observe(stage);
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
