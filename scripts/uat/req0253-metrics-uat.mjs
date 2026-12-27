// Dedicated SQLite lean project only. A unique password is created next to the
// bootstrap file. Never target an existing deployment or accept a remote URL.
import { randomBytes,randomUUID } from "node:crypto";
import { readFileSync,writeFileSync,existsSync,mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { chromium } from "../../webui/node_modules/playwright/index.mjs";
import { McpClient, createMList } from "./ior-lib.mjs";
import {captureProcessContinuityContainer,evaluateProcessContinuity} from "./lib/process-continuity-gate.mjs";
import assert from "node:assert/strict";
const env=process.env;
const project="lucy-ops-s5-dm3-1227", CONTAINER=project+"-lucy-1";
const base="http://127.0.0.1:55543",mcp="http://127.0.0.1:57943/mcp";
const docker=(...args)=>execFileSync("docker",args,{encoding:"utf8"});
const inspect=JSON.parse(docker("inspect","--format","{{json .NetworkSettings.Ports}}",CONTAINER));
for(const [port,host] of [[5174,55543],[7879,57943]]) assert.deepEqual(inspect[port+"/tcp"],[{HostIp:"127.0.0.1",HostPort:String(host)}]);
assert.equal(docker("inspect","--format",'{{index .Config.Labels "com.docker.compose.project"}}',CONTAINER).trim(),project);
const dir=env.LUCY_SQLITE_DEMO_SECRET_DIR;
assert(dir && dir.startsWith("/private/tmp/lucy-dm.") && !dir.includes(".."));
const file=dir+"/dm-password", fresh=!existsSync(file);
if(fresh)writeFileSync(file,randomBytes(28).toString("hex")+"Aa2!",{mode:0o600,flag:"wx"});
const password=readFileSync(file,"utf8");
const run="dm"+Date.now().toString(36);
const out="inbox/"+run;
mkdirSync(out,{recursive:true});
const report={run,started:new Date().toISOString(),head:dockerHead(),image:docker("inspect","--format","{{.Image}}",CONTAINER).trim(),api:[],mcp:[],browser:[],checks:[],cleanup:[]};
function dockerHead(){return execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim()}
const roles=["owner","ops","draft","lead","missing","binder","empty"], cookies={}, tokens=[], clients={};
const accounts=Object.fromEntries(roles.map(r=>[r,"dm_"+r]));
let phase="setup",browser;
function check(ok,label){
 report.checks.push({phase,label,ok:!!ok});
 if(!ok)throw Error(label);
}
function start(id){phase=id;console.log(id)}
function save(){writeFileSync(out+"/report.json",JSON.stringify(report,null,2)+"\n",{mode:0o600})}
async function api(who,path,body,status=200,headers={},method=body===undefined?"GET":"POST"){
 const time=performance.now();
 const r=await fetch(base+"/api/"+path,{method,headers:{...cookies[who]&&{cookie:cookies[who]},...body!==undefined&&{"content-type":"application/json"},...headers},body:body===undefined?undefined:JSON.stringify(body)});
 const res=await r.json(), code=res.error?.code;
 if(!path.startsWith("auth/"))report.api.push({phase,who,path:path.split("?")[0].replace(/tokens\/.*/,"tokens"),method,status:r.status,code,ms:Math.round(performance.now()-time),operation:res.data?.receipt?.operation_id??res.data?.preview?.operation_id});
 if(![status].flat().includes(r.status))throw Error([who,method,path.split("?")[0],r.status,code,"expected",status].join(" "));
 if(path==="auth/login")cookies[who]=r.headers.getSetCookie().map(x=>x.split(";")[0]).join("; ");
 return res.data??res.error;
}
const owner=(...args)=>api("owner",...args);
const policy="admin/admins/duty-policy";
const read=["list","get","health"].map(action=>({capability_id:"metric.read",action,view:action==="health"?"summary":"dictionary"}));
const all=["draft.create","draft.update","draft.import","certify","uncertify","certified.update","restore","deprecate","deprecated.update","delete","binding.apply","move","receipt.read"];
const act=key=>({capability_id:"metric."+key,action:key.split(".").at(-1),view:key==="receipt.read"?"receipt":"change"});
const scopes=["metrics/sales/","metrics/finance/"];
let uid;
function grant(role,keys,actions=[],id=role,extra=read){
 return {grant_id:"dmg_"+id,revision:1,subject_account_uid:uid[role],capabilities:[...extra,...actions.map(act)],scope:{object_keys:keys}}
}
function meta(role){
 return {...grant(role,[],[],role+"_src",["list","read"].map(action=>({capability_id:"source.metadata",action,view:"metric_binding"}))),
 scope:{object_keys:["sqlite-demo|main|orders|orders"],connection_ids:["sqlite-demo"]}};
}
// Isolated UAT only. Use with a known fixture in which every unassigned task may be explicitly stopped.
function reviewTasks(policy, grants) {
  if (!policy.migration_tasks) return {};
  const task_checks = policy.migration_tasks.filter(t => !t.prior_grant_id ||
    !grants.some(g=>g.grant_id===t.prior_grant_id && JSON.stringify(g)===JSON.stringify(
      policy.duty_grants.find(old=>old.grant_id===t.prior_grant_id)
    ))
  ).map(t=>({
    task_id:t.task_id, stop_remaining:true,
    grant_ids:grants.filter(g => g.capabilities.some(a=>t.capabilities.some(b=>
      a.capability_id===b.capability_id && a.action===b.action && a.view===b.view
    ))).map(g=>g.grant_id).sort()
  }));
  return {task_checks,...(policy.mode==='legacy'?{acknowledged_unavailable_digest:policy.unavailable_digest}:{})};
}
async function assign(extra=[],draft=["draft.create","draft.update","draft.import"],lead=all){
 const p=await owner(policy);
 const proposed=[
 grant("draft",["sales/"],draft),grant("lead",scopes,lead),meta("lead"),
 grant("binder",["sales/"],["draft.update","binding.apply"]),meta("binder"),
 grant("empty",["empty/"]),...extra
 ];
 const grants=proposed.map(g=>({...g,revision:p.duty_grants.find(old=>old.grant_id===g.grant_id)?.revision??1}));
 const stopped=p.accounts.filter(a=>!grants.some(g=>g.subject_account_uid===a.account_uid)).map(a=>a.account_uid);
 const body={mode:"enforced",expected_generation:p.generation,duty_grants:grants,stopped_account_uids:stopped,
   ...(p.mode==="legacy"?{acknowledged_unavailable_digest:p.unavailable_digest}:{}),...reviewTasks(p,grants)};
 const pre=await owner(policy+"/preview",body);
 await owner(policy+"/commit",{...body,plan_id:pre.plan_id,confirm_digest:pre.confirm_digest,idempotency_key:randomUUID()});
 check((await owner(policy)).mode==="enforced","enforced");
}
async function setupDemo(){
 const connectionId="sqlite-demo";
 const setup=(method,route,body)=>owner(route.slice(5),body,200,{},method);
  const connection = { id: connectionId, driver: "sqlite", database: "data/sqlite-demo-fixture.sqlite", schemas: ["main"] };
  const connections = await setup("GET", "/api/connections");
  if (!connections.connections?.some(item => item.id === connectionId)) {
    for (const dryRun of [true, false]) await setup("POST", "/api/connections", { ...connection, dryRun });
  }
  const tables = ["orders", "people"];
  const { yaml } = await setup("POST", "/api/connections/sqlite-demo/schema-structure", { schema: "main", tables });
  assert(tables.every(name => yaml?.includes("table: " + name)), "SQLite 冻结样本不完整");
  const asset = { connectionId, schema: "main", assetKind: "schema_manifest", filename: "main.yaml", content: yaml };
  const checked = await setup("POST", "/api/catalog/assets/validate", asset);
  assert(checked.valid === true, "清单预检失败");
  // 仅覆盖项目附带的空占位清单，拒绝碰其他配置。先核对容器与宿主回环端口。

  const placeholder = execFileSync("docker", ["exec", CONTAINER, "cat", "/data/lucy/config/semantic-layer/sqlite-demo/_schema/main.yaml"]);
  assert(placeholder.equals(readFileSync("examples/sqlite-demo/project-template/semantic-layer/sqlite-demo/_schema/main.yaml")), "现有清单不是空占位文件");
  await setup("POST", "/api/catalog/assets/upload", { ...asset, confirmOverwrite: true });
  await setup("PUT", "/api/connections/sqlite-demo/enabled-tables", { enabledTables: tables, dryRun: false });
  // 与 P0 SQLite 冻结样本相同的行粒度，用于检验重复业务明细不会被折叠。
  for (const [table, grain] of [["orders", "order_id"], ["people", "region"]]) {
    execFileSync("docker", ["exec", "-i", CONTAINER, "node", "-e",
      'require("node:fs").writeFileSync(process.argv[1], require("node:fs").readFileSync(0), {flag:"wx"})',
      "/data/lucy/config/semantic-layer/sqlite-demo/" + table + ".yaml"],
      { input: "name: " + table + "\ngrain: [" + grain + "]\n" });
  }
  const reindex = await setup("POST", "/api/semantic-assets/reindex", { force: true });
  assert(reindex.reindex?.ok, "语义发布失败");
}
async function connect(agent){
 const label=run+agent;
 const r=await owner("admin/agents/"+agent+"/tokens",{label,expires_at:new Date(Date.now()+3600000).toISOString(),device_name:"dm-uat"},[200,201]);
 tokens.push({agent,label});
 const m=createMList(),client=new McpClient({mcp,token:r.token??r.plaintext,m,label});
 clients[agent]={client,m};
 check((await client.init()).status===200,"MCP initialize "+agent);
}
async function business(){
 for(const agent of ["demo_agent","east_agent"]){
 const {client}=clients[agent];
 for(const fields of [["orders.region","orders.amount"],["people.region","people.manager"]]){
  if(agent==="east_agent"&&fields[0].startsWith("people"))continue;
  const t=performance.now();
  const r=await client.call("data_query_run",{connectionId:"sqlite-demo",dimensions:fields.map(field=>({field})),limit:100});
  const {rows:values,headers}=r.payload.structured??{};
  const rows=values?.map(value=>Object.fromEntries(headers.map((key,i)=>[key,value[i]])));
  check(!r.payload.isError&&Array.isArray(rows),"Public MCP "+agent+" "+fields[0]);
  const regions=rows.map(row=>row.region).sort().join();
  const total=rows.reduce((n,item)=>n+Number(item.amount??0),0);
  report.mcp.push({phase,agent,fields,regions,total,ms:Math.round(performance.now()-t)});
  if(fields[0].startsWith("people"))check(regions==="East,North,West"&&rows.every(x=>x.manager==="Manager-"+x.region),"independent managers");
  else check(agent==="demo_agent"?regions==="East,East,East,North,West,West"&&total===600:regions==="East,East,East"&&total===300,"independent sales and scope");
 }
 }
}
async function prepare(){
 if(fresh)await owner("auth/bootstrap",{adminId:accounts.owner,password,displayName:"指标验收" },[200,201],{"X-Gateway-Bootstrap-Token":readFileSync(dir+"/webui-bootstrap-token","utf8").trim()});
 const login=async role=>{
  const session=dir+"/session-"+role;
  if(existsSync(session)){cookies[role]=readFileSync(session,"utf8");return}
  await api(role,"auth/login",{adminId:accounts[role],password});
  writeFileSync(session,cookies[role],{mode:0o600,flag:"wx"});
 };
 await login("owner");
 const p=await owner(policy);
 check(p.accounts.every(a=>Object.values(accounts).includes(a.id)),"dedicated test accounts");
 for(const role of roles.slice(1)){
  if(!p.accounts.some(x=>x.id===accounts[role]))await owner("admin/admins",{adminId:accounts[role],password,displayName:role,role:"operator"},[200,201]);
  await login(role);
 }
 const info=await owner(policy);
 uid=Object.fromEntries(roles.map(r=>[r,info.accounts.find(x=>x.id===accounts[r]).account_uid]));
 if(info.mode==="legacy"){
  if(!existsSync(dir+"/prepared")){
   await setupDemo();
   writeFileSync(dir+"/prepared","1");
  }
  for(const domain of ["sales","sales_old","finance"]){
   if(!(await owner("metrics")).items.some(x=>x.id===domain+".revenue"))await owner("metrics",draft("revenue","draft",domain),[200,201]);
  }
  await api("ops","metrics");
 }
 await connect("demo_agent");await connect("east_agent");
 await business();
 await assign();
}
const draft=(name,status="draft",domain="sales")=>({domain,name,display_name:"销售金额"+name,description:"订单口径",governance:{status,owner:"测试"},binding:{status:"unbound"}});
const idem=()=>({"Idempotency-Key":randomUUID()});
let processStart;
const heartbeat=()=>captureProcessContinuityContainer(CONTAINER, Date.parse(report.started));
function stableWindow(label){
 const result=evaluateProcessContinuity(processStart,heartbeat());
 check(result.pass,label);
 return result.detail;
}
async function runCases(){
 processStart=heartbeat();
 await prepare();
 start("DM-01");
 await api("ops","metrics",undefined,403);
 const list=await api("draft","metrics");
 const initial=independent();
 report.inventory={initial:initial.generation};
 check(JSON.stringify(initial.keys.filter(x=>x.startsWith("sales.")))===JSON.stringify(list.items.map(x=>x.id).sort()),"raw YAML inventory");
 check(list.counts.total===list.items.length&&list.items.every(m=>m.domain==="sales"),"sales scope");
 const opt=await api("binder","metrics/binding-options?metricId=sales.revenue");
 check(opt.connections.length===1&&opt.connections[0].sources.length===1&&opt.connections[0].sources[0].source==="main.orders","source metadata");
 check(!JSON.stringify(opt).includes("people")&&!JSON.stringify(opt).includes("Manager-East"),"no ungranted sources or facts");
 check(!(await api("draft","metrics/binding-options?metricId=sales.revenue")).connections.length,"no metadata inherited");
 await api("lead","metrics/binding-options",undefined,400);
 await api("ops","metrics",undefined,403,{"X-Agent-Id":"demo_agent"});
 await api("anonymous","metrics",undefined,401);
 await api("draft","metrics/sales_old.revenue",undefined,404);
 await api("draft","metrics/sales.never",undefined,404);
 check(!(await api("draft","metrics?q=finance")).items.length,"scope before search");
 check(!(await api("empty","metrics")).counts.total,"empty visible set");
 const model=draft(run+"bound"), path="metrics/sales."+model.name;
 const bound={...model,binding:{status:"partial",connection:"sqlite-demo",source:"main.orders"}};
 for(const connection of ["lucy-ops","platform-telemetry"])await api("lead","metrics?dryRun=true",{...bound,binding:{...bound.binding,connection}},403);
 await api("draft","metrics",model,200,idem());
 const before=(await api("draft","metrics")).items.find(x=>x.name===model.name);
 await api("draft",path+"?dryRun=true",bound,403,{},"PUT");
 await apply("binder","PUT",path,bound);
 const shown=(await api("binder",path)).item;
 const hidden=(await api("draft",path)).item;
 check(shown.binding.source==="main.orders"&&hidden.binding_restricted&&!JSON.stringify(hidden).includes("main.orders"),"binding projection");
 for(const who of ["draft","binder","draft"]){
  const h=await api(who,"metrics/health");
  check(h.issues.some(i=>i.metricId==="sales."+model.name&&i.code==="METRIC_BINDING_UNVERIFIED")===(who==="draft"),"isolated health "+who);
 }
 const masked=(await api("draft","metrics")).items.find(x=>x.name===model.name);
 const edit={...model,description:"保留原绑定"};delete edit.binding;
 await api("draft",path,edit,412,{...idem(),"If-Match":before.base_revision},"PUT");
 await api("draft",path,edit,200,{...idem(),"If-Match":masked.base_revision},"PUT");
 check((await api("binder",path)).item.binding.source==="main.orders","masked edit preserves binding");
 await api("draft",path+"?dryRun=true",{...edit,binding_action:"clear"},403,{},"PUT");
 await apply("binder","PUT",path,{...edit,binding_action:"clear"});
 check((await api("binder",path)).item.binding.status==="unbound","explicit clear");
 start("DM-02");
 const own=draft(run+"owner");
 await owner("metrics",own,403,idem());
 await api("lead",policy,undefined,403);
 await assign([grant("owner",["sales/"],["draft.create"])]);
 await owner("metrics",own,200,idem());
 await assign();
 await owner("metrics",draft(run+"again"),403,idem());
 start("DM-03");
 const states=["draft","certified","deprecated"];
 const cases=[];
 for(const from of [null,...states])for(const to of [...states,null]){
  if(!from&&!to)continue;
  const name=run+"t"+cases.length, id="sales."+name;
  const required=[];
  if(!to)required.push("delete");
  else{
   if(!from)required.push("draft.create");
   if(from===to)required.push(from+".update");
   if(from!==to&&from==="deprecated")required.push("restore");
   if(from==="certified"&&to==="draft")required.push("uncertify");
   if(from!==to&&to==="certified")required.push("certify");
   if(from!==to&&to==="deprecated")required.push("deprecate");
  }
  cases.push({name,from,to,id,required});
 }
 const grants=cases.map(({name,required},i)=>grant("missing",["sales/"+name],all.filter(a=>a!==required[0]),"omit"+i));
 await assign(grants);
 for(const {from,to,id,name,required} of cases){
  if(from)await apply("lead","POST","metrics",draft(name,from));
  const target=from?"metrics/"+id:"metrics",method=!from?"POST":!to?"DELETE":"PUT";
  const payload=to?draft(name,to):undefined;
  if(from===to)payload.description="修订说明";
  await api("missing",target+"?dryRun=true",payload,403,{},method);
  if(from)check((await api("lead","metrics/"+id)).item.governance.status===from,"blocked write unchanged");
  else await api("lead","metrics/"+id,undefined,404);
  const result=await apply("lead",method,target,payload);
  check(required.length===result.preview.required_actions.length&&required.every(x=>result.preview.required_actions.includes(x)),"matrix "+from+" -> "+to);
  if(to)check((await api("lead","metrics/"+id)).item.governance.status===to,"state persisted");
  else await api("lead","metrics/"+id,undefined,404);
 }
 await api("lead","metrics?dryRun=true",draft(run+"invalid","unknown"),400);
 await assign();
 start("DM-04");
 const src=draft(run+"src"), dest={...src,domain:"finance",name:run+"dst"}, srcPath="metrics/sales."+src.name;
 await api("lead","metrics",src,200,idem());
 for(const scope of [["sales/"],["finance/"]]){
  await assign([grant("missing",scope,all)]);
  await api("missing",srcPath+"?dryRun=true",dest,403,{},"PUT");
 }
 const old=await plan("lead","PUT",srcPath,dest);
 await assign([],undefined,all.filter(a=>a!=="move"));
 await api("lead",srcPath,dest,[403,412],old.headers,"PUT");
 await assign();
 await api("lead",srcPath,dest,412,old.headers,"PUT");
 const occupied=await plan("lead","PUT",srcPath,dest);
 await api("lead","metrics",dest,200,idem());
 await api("lead",srcPath,dest,409,occupied.headers,"PUT");
 const renamed={...src,name:run+"renamed"};
 const rename=await apply("lead","PUT",srcPath,renamed);
 const {"X-Gateway-Operation-Id":operation,...legacy}=rename.headers;
 const replay=await api("lead",srcPath,renamed,200,{...legacy,"X-Lucy-Operation-Id":operation},"PUT");
 check(replay.replayed&&replay.receipt.operation_id===operation,"old alias replays original revision");
 await api("lead",srcPath,undefined,409,rename.headers,"DELETE");
 await api("lead",srcPath,undefined,404);
 await apply("lead","PUT","metrics/sales."+renamed.name,{...renamed,domain:"finance"});
 await api("lead","metrics/finance."+renamed.name);
 const recert=draft(run+"changed");
 const changePath="metrics/sales."+recert.name;
 await apply("lead","POST","metrics",recert);
 const toFinance={...recert,domain:"finance"};
 const staleMove=await plan("lead","PUT",changePath,toFinance);
 await apply("lead","PUT",changePath,draft(recert.name,"certified"));
 await api("lead",changePath,toFinance,412,staleMove.headers,"PUT");
 await api("lead","metrics/finance."+recert.name,undefined,404);
 check((await api("lead",changePath)).item.governance.status==="certified","stale move cannot undo certification");
 start("DM-05");
 const csv="指标名称,英文标识,业务域,口径说明,负责人\n收入,"+run+"import,sales,合成,测试";
 const csvPath="metrics/import-csv";
 await api("draft",csvPath,{csv:csv+"\n支出,"+run+"other,finance,合成,测试",dryRun:false,allowPartial:true},403,idem());
 await api("lead","metrics/sales."+run+"import",undefined,404);
 const preview=await api("draft",csvPath,{csv,dryRun:true});
 const imported=await api("draft",csvPath,{csv,previewToken:preview.previewToken,dryRun:false},200,idem());
 check(imported.summary.created===1,"corrected CSV imported");
 const protectedRows=cases.filter(x=>x.to&&x.to!=="draft").slice(0,2);
 const protect=await api("draft",csvPath,{csv:csv.split("\n")[0]+protectedRows.map(x=>"\n禁止,"+x.name+",sales,不可覆盖,测试").join(""),dryRun:true,conflictPolicy:"overwrite_draft_only"});
 check(protect.results.every(x=>x.action==="protected"),"non-drafts protected");
 start("DM-06");
 const spec=draft(run+"pre","certified");
 await api("lead","metrics",spec,428,idem());
 const created=await plan("lead","POST","metrics",spec);
 const without={...created.headers};delete without["If-None-Match"];
 await api("lead","metrics",spec,428,without);
 await api("lead","metrics",spec,200,created.headers);
 const key="metrics/sales."+spec.name;
 const del=await plan("lead","DELETE",key);
 const bad={...del.headers};delete bad["If-Match"];
 await api("lead",key,undefined,428,bad,"DELETE");
 await api("lead",key,undefined,412,{...del.headers,"If-Match":'"'+"0".repeat(64)+'"'},"DELETE");
 await api("lead",key,undefined,200,del.headers,"DELETE");
 check((await api("lead",key+"?operation_id="+del.preview.operation_id)).receipt.status==="completed","post-delete receipt");
 start("DM-07");
 const data=draft(run+"replay"), keyA=idem();
 const [a,b]=await Promise.all([api("draft","metrics",data,200,keyA),api("draft","metrics",data,200,keyA)]);
 check(a.receipt.operation_id===b.receipt.operation_id&&!!a.replayed!==!!b.replayed,"single claim");
 await api("draft","metrics",{...data,name:data.name+"x"},409,keyA);
 await assign([],["receipt.read"]);
 await api("draft","metrics",data,403,keyA);
 const terminal=await api("draft","metrics?operation_id="+a.receipt.operation_id);
 check(terminal.receipt.status==="completed"&&!JSON.stringify(terminal).includes(data.description),"read-only receipt");
 await assign();
 await browserCases();
 const final=independent();
 report.inventory.final=final.generation;
 check(final.generation>initial.generation&&new Set(final.keys).size===final.keys.length,"domain generation and unique keys");
 check(final.keys.includes("finance."+renamed.name)&&!final.keys.includes("sales."+renamed.name)&&!final.keys.includes("sales."+src.name),"raw moved key");
 await business();
}
async function plan(who,method,path,body){
 const {preview}=await api(who,path+"?dryRun=true",body,200,{},method);
 const headers={...idem(),"X-Gateway-Operation-Id":preview.operation_id,"X-Gateway-Confirm-Digest":preview.confirm_digest,
 ...(preview.base_revision?{"If-Match":preview.base_revision}:{"If-None-Match":"*"})};
 return {headers,preview};
}
async function apply(who,method,path,body){
 const p=await plan(who,method,path,body);
 const result=await api(who,path,body,200,p.headers,method);
 check(result.receipt.status==="completed"&&p.preview.operation_id===result.receipt.operation_id,"effect matches preview");
 return p;
}
const compose=["compose","-p",project,"-f","deploy/compose/docker-compose.sqlite-demo.yml"];
function fault(mode){
 const result=execFileSync("docker",[...compose,"exec","-T","-w","/app/webui","lucy","node","--import","tsx","--input-type=module","-",mode,run,uid.lead],{input:readFileSync("scripts/uat/req0253/partial.mjs"),encoding:"utf8",stdio:["pipe","pipe","pipe"]});
 return {operation:result.match(/partial=([0-9a-f-]{36})/)?.[1],inode:result.match(/inode=(\d+)/)?.[1]};
}
async function restart(){
 const previous=stableWindow("process stable before deliberate restart");
 const before=docker("inspect","--format","{{.State.StartedAt}}",CONTAINER).trim();
 const t=performance.now();
 docker(...compose,"restart","lucy");
 let ready=false;
 for(let i=0;i<90;i++){
  try{
   const r=await fetch(base+"/api/metrics",{headers:{cookie:cookies.lead},signal:AbortSignal.timeout(1500)});
   if(r.status===200){ready=true;break}
  }catch{}
  await new Promise(resolve=>setTimeout(resolve,1000));
 }
 const after=docker("inspect","--format","{{.State.StartedAt}}",CONTAINER).trim();
 report.restart={before,after,ms:Math.round(performance.now()-t),previous};
 processStart=heartbeat();
 check(processStart.processRunId&&processStart.processRunId!==previous.processRunIdAfter&&
   !processStart.prevHeartbeatUnclean&&processStart.uncleanExitCount===0,"one deliberate clean restart");
 check(ready&&before!==after,"container restarted and original account session resumed");
 for(const {client} of Object.values(clients)){
  client.sessionId=null;
  check((await client.init()).status===200,"same Public MCP credential after restart");
 }
}
function independent(){
 const disk=docker(...compose,"exec","-T","-w","/app/webui","lucy","node","--import","tsx","--input-type=module","-e",`
 import {readFile} from "node:fs/promises";
 import {parse} from "yaml";
 import {resolveMetricsDir,readMetricCatalogGeneration} from "./server/metric-store.ts";
 const root=process.env.KTX_PROJECT_ROOT;
 const dir=await resolveMetricsDir(root);
 const keys=[];
 for(const domain of ["sales","sales_old","finance"]){
  for(const m of parse(await readFile(dir+"/"+domain+".yaml","utf8")).metrics){
   keys.push(domain+"."+m.name);
  }
 }
 console.log(JSON.stringify({keys:keys.sort(),generation:(await readMetricCatalogGeneration(root)).generation}));
 `);
 return JSON.parse(disk.trim().split("\n").at(-1));
}

async function partial(page){
 const f=fault("fault");
 check(f.operation&&f.inode,"injected EIO on sales after finance write");
 report.partial=f;
 const query="metrics?operation_id="+f.operation;
 await business();
 await restart();
 const failed=(await api("lead",query)).receipt;
 check(failed.status==="recovery_required"&&failed.partial_io_receipt.written_domains.join()==="finance","durable partial breakdown");
 await api("lead","metrics/finance."+run+"fio",undefined,404);
 await api("lead","metrics/sales."+run+"sio",undefined,404);
 await api("draft",query,undefined,404);
 if(page)await browserRecovery(page,f.operation);
 else await api("lead",query+"&recovery=complete",{});
 check(fault("stat").inode===f.inode,"first completed file unchanged");
 await api("lead","metrics/finance."+run+"fio");
 await api("lead","metrics/sales."+run+"sio");
}

import { unzipSync,zipSync,strFromU8,strToU8 } from "../../webui/node_modules/fflate/esm/index.mjs";
const button=(p,name)=>p.getByRole("button",{name,exact:true});
const row=(p,id)=>p.getByTestId("metric-row-sales."+id);
async function timed(p,label,fn){
 console.log(label);
 await p.evaluate(()=>performance.clearResourceTimings());
 const t=performance.now();
 await fn();
 const ms=Math.round(performance.now()-t);
 const stats=await p.evaluate(()=>({visible:document.visibilityState==="visible",focused:document.hasFocus(),api:performance.getEntriesByType("resource").filter(e=>e.name.includes("/api/")).map(e=>[new URL(e.name).pathname,Math.round(e.duration)])}));
 report.browser.push({label,ms,...stats});
 check(stats.focused&&stats.visible,"foreground "+label);
}
async function openPage(who){
 const ctx=await browser.newContext({viewport:{width:1920,height:1080}});
 await ctx.addCookies(cookies[who].split("; ").map(item=>({name:item.split("=")[0],value:item.slice(item.indexOf("=")+1),url:base})));
 const p=await ctx.newPage();
 p.setDefaultTimeout(6500);
 await p.bringToFront();
 await timed(p,"entry "+who,async()=>{
  await p.goto(base+"/metrics",{waitUntil:"domcontentloaded"});
  if(who==="empty")await p.getByTestId("metrics-empty-no-data").waitFor();
  else await row(p,"revenue").waitFor();
 });
 const summary=await p.getByTestId("metric-duty-summary").innerText();
 check(summary.includes(uid[who])&&summary.includes(who==="empty"?"empty":"sales"),"identity and scope "+who);
 return p;
}
async function browserRecovery(p,id){
 await p.bringToFront();
 await p.getByPlaceholder("填写操作号").fill(id);
 const table=p.getByRole("table",{name:"指标导入分组回执"});
 await timed(p,"E7 read",async()=>{
  await button(p,"查回本人结果").click();
  await table.getByText("写入失败").waitFor();
 });
 const text=await table.innerText();
 check(text.includes("已写入")&&text.includes(run+"fio")&&text.includes(run+"sio"),"two original rows");
 await button(p,"核对恢复权限").click();
 await button(p,"继续完成").click();
 await button(p,"确认继续").waitFor();
 await timed(p,"E7 complete missing row",async()=>{
  await button(p,"确认继续").click();
  await p.getByText(/已完成，请刷新指标清单/).waitFor();
  await row(p,run+"sio").waitFor();
 });
 check((await table.getByText("已写入").count())===2,"two finished rows");
}
async function upload(p,ext){
 const id=run+ext;
 await p.getByTestId("metrics-import-btn").click();
 let buffer=Buffer.from("指标名称,英文标识,业务域,口径说明,负责人\n净额,"+id+",sales,净额口径,林");
 if(ext==="xlsx"){
  const file=p.waitForEvent("download");
  await button(p,"下载 Excel 模板").click();
  const files=unzipSync(readFileSync(await (await file).path()));
  const sheet="xl/worksheets/sheet1.xml";
  const cells=["净额",id,"sales","","净额口径","","林"].map((v,i)=>'<c r="'+String.fromCharCode(65+i)+'2" t="inlineStr"><is><t>'+v+'</t></is></c>').join("");
  files[sheet]=strToU8(strFromU8(files[sheet]).replace("</sheetData>",'<row r="2">'+cells+'</row></sheetData>'));
  buffer=Buffer.from(zipSync(files));
 }
 await timed(p,"DM-05 preview "+ext,async()=>{
  await p.getByTestId("metric-csv-file-input").setInputFiles({name:"metrics."+ext,mimeType:ext==="csv"?"text/csv":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",buffer});
  await p.getByTestId("metric-csv-preview-btn").click();
  await p.getByTestId("metric-csv-commit-btn").waitFor();
 });
 await timed(p,"DM-05 commit "+ext,async()=>{
  await p.getByTestId("metric-csv-commit-btn").click();
  await p.getByText("4. 导入实际结果",{exact:true}).waitFor();
 });
 await button(p,"完成").click();
 await row(p,id).waitFor();
 check((await api("draft","metrics/sales."+id)).item.governance.status==="draft","import persisted "+ext);
}
async function browserCases(){
 start("DM-08");
 browser=await chromium.launch({channel:"chrome",headless:false,args:["--start-maximized"]});
 const empty=await openPage("empty");
 check((await empty.getByTestId("metrics-empty-no-data").innerText()).includes("所有者")&&!(await empty.getByTestId("metrics-create-btn").count()),"E2 no write, owner guidance");
 await empty.close();
 const p=await openPage("draft");
 const test=id=>p.getByTestId(id);
 const url=base+"/api/metrics";
 let release;
 const wait=new Promise(resolve=>{release=resolve});
 await p.route(url,async route=>{await wait;await route.abort("failed")},{times:1});
 await p.reload({waitUntil:"domcontentloaded"});
 await p.getByText(/正在加载指标清单/).first().waitFor();
 check(await p.evaluate(()=>document.hasFocus()),"E3 foreground loading");
 release();
 await button(p,"重试").first().waitFor();
 await timed(p,"E4 retry",async()=>{await button(p,"重试").first().click();await row(p,"revenue").waitFor()});
 await test("metrics-search-input").fill(run+"nomatches");
 const emptySearch=test("metrics-empty-no-match");
 await emptySearch.waitFor();
 await timed(p,"E5 clear",async()=>{await emptySearch.getByText("清除筛选").click();await row(p,"revenue").waitFor()});
 const ui=run+"ui";
 const fill=async name=>{
  await test("metrics-create-btn").click();
  for(const [key,value] of [["display-name","订单"+name],["name",name],["domain","sales"],["owner","林"]])await test("metric-input-"+key).fill(value);
 };
 await fill(ui);
 check(await test("metric-input-status").locator('[value=certified]').evaluate(o=>o.disabled),"certify unavailable");
 const submit=()=>test("metric-save-btn").click();
 await submit();
 await test("metric-drawer-error").waitFor();
 check(await test("metric-input-name").inputValue()===ui,"E4 edit retained");
 await test("metric-input-description").fill("订单数量");
 const writes=[];
 p.on("response",r=>{if(r.request().method()==="POST"&&r.url().includes("/api/metrics"))writes.push(r)});
 await timed(p,"E6 save",async()=>{await submit();await row(p,ui).waitFor()});
 check(writes.length===1&&writes[0].status()===200,"single POST");
 await p.getByText(/已完成，请刷新指标清单/).first().waitFor();
 const lost=run+"lost";
 await fill(lost);
 await test("metric-input-description").fill("丢包验证");
 let original;
 await p.route(url,async route=>{
  const response=await route.fetch();
  original=(await response.json()).data?.receipt?.operation_id;
  await route.abort("failed");
 },{times:1});
 await submit();
 await test("metric-drawer-error").waitFor();
 await timed(p,"DM-07 lost response retry",async()=>{await submit();await row(p,lost).waitFor()});
 const replay=(await writes.at(-1).json()).data;
 check(original&&replay.replayed&&replay.receipt.operation_id===original,"same claim after lost reply");
 await upload(p,"csv");
 await upload(p,"xlsx");
 await p.close();
 const lead=await openPage("lead");
 await row(lead,ui).click();
 await lead.getByTestId("metric-input-status").selectOption("certified");
 await timed(lead,"E8 preview",async()=>{
  await lead.getByTestId("metric-save-btn").click();
  await button(lead,"确认提交").waitFor();
 });
 const confirm=await lead.getByRole("dialog").filter({hasText:"确认指标变更"}).innerText();
 check([uid.lead,"sales."+ui,"认证","不会自动发布"].every(x=>confirm.includes(x)),"E9 impact and actor");
 await timed(lead,"E9 submit",async()=>{
  await button(lead,"确认提交").click();
  await lead.getByText(/已完成，请刷新指标清单/).first().waitFor();
 });
 check((await api("lead","metrics/sales."+ui)).item.governance.status==="certified","certification persisted");
 await partial(lead);
}

try{await runCases();report.restart.next=stableWindow("process stable after recovery");report.outcome="checks passed"}
catch(e){writeFileSync(out+"/err",e.stderr||e.stack,{mode:0o600});report.outcome="failed";report.stage=phase;report.reason=e.message.split("\n")[0].slice(0,140);process.exitCode=1}
finally{
 await browser?.close();
 for(const {agent,label} of tokens){
  try{
   const {client,m}=clients[agent];
   await fetch(mcp,{method:"DELETE",headers:client.headers()});
   report.mcp.push({agent,requests:m.entries.length});
   await owner("admin/agents/"+agent+"/tokens/"+label,undefined,200,{},"DELETE");report.cleanup.push({agent,ok:true})
  }catch{report.cleanup.push({agent,ok:false});process.exitCode=1}
 }
 report.ended=new Date().toISOString();save();console.log(run,report.outcome,report.stage??"",report.reason??"",report.cleanup);
}
