// Run only in an exclusive lucy0207 window. Real Owner reindex publishes a
// synthetic binding in a temporary overlay. No production registry writes.
import {category,denial} from "./r1-diagnostics.mjs";
import {createHash} from "node:crypto";
import {spawn,execFileSync} from "node:child_process";
import {writeFileSync,readFileSync,mkdirSync,mkdtempSync,renameSync,chmodSync} from "node:fs";
import {join,resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {setTimeout as sleep} from "node:timers/promises";
import {isDeepStrictEqual as same} from "node:util";
import {R1_FROZEN_V1_MANIFEST as gold} from "../../smoke/mcp-contract-profiles/manifests.mjs";

const candidate=process.env.LUCY_0207_CANDIDATE, image=process.env.LUCY_SQLITE_DEMO_IMAGE;
if(process.argv[2]!=="--run" || !/^[a-f0-9]{40}$/.test(candidate) ||
   image!=="project-lucy:req0207-"+candidate.slice(0,9) || process.env.LUCY_API_UAT_GOVERNANCE==="1")
  throw Error("requires an explicit local lucy0207 image, candidate and --run");
const here=fileURLToPath(new URL("../../../",import.meta.url));
const root=resolve(process.env.LUCY_0207_UAT_ROOT||here);
const {login,admin,provision,qa,call,rpc,sessionFor}=await import(pathToFileURL(join(root,"scripts/uat/api-source-mcp/client.mjs")));
const base=join(here,"inbox/uat-api-source-mcp");
mkdirSync(base,{recursive:true,mode:0o700});
const run=mkdtempSync(join(base,"r1-"));
const dir=join(run,"caliber-bindings");
mkdirSync(dir);
chmodSync(dir,0o777); // Only the new synthetic directory, inside a private parent.
const overlay=join(run,"compose.json");
const alias="apir1frozen";
const binding="r1_orders";
const source="orders",connectionId="api_db",measure="orders.row_count";
const sha=x=>createHash("sha256").update(x).digest("hex");
const yaml=JSON.stringify({bindingId:binding,title:"R1 order count",status:"published",
  triggers:["固定订单计数"],connectionId,source,
  caliber:{measures:[measure],dimensions:["orders.region"],segments:[],filterFields:[],requireMeasures:[measure]}});
const file=binding+".yaml";
const settings={environment:{LUCY_QUESTION_BUDGET:"off"},volumes:[
  {type:"bind",source:dir,target:"/data/lucy/config/caliber-bindings"}]};
writeFileSync(overlay,JSON.stringify({services:{lucy:settings}}));
const observer=fileURLToPath(new URL("r1-diagnostics.mjs",import.meta.url));
const smoke="scripts/smoke/lucy-r1-mcp-contract-smoke.mjs";
const report={at:new Date().toISOString(),candidate,image,alias,profile:gold.profile,
  originalDigest:sha(readFileSync(join(here,smoke))),observerDigest:sha(readFileSync(observer)),
  scriptDigest:sha(readFileSync(fileURLToPath(import.meta.url))),events:[]};
const evidence=join(base,"frozen-r1-"+Date.now()+".json");
const save=()=>writeFileSync(evidence,JSON.stringify(report,null,2)+"\n",{mode:0o600});
class ProbeFailure extends Error {
  constructor(code){super("fixture check failed");this.code=code;}
}
const check=(ok,name)=>{if(!ok)throw new ProbeFailure(name)};
const note=name=>{report.events.push({name,at:new Date().toISOString()});save();console.log(name)};
const error=e=>e instanceof ProbeFailure ? e.code : category(e);
const compose=(extra,...args)=>execFileSync("docker",["compose","-p","lucy0207",
  ...["sqlite-demo","api-source-mcp","api-source-budget"].flatMap(n=>["-f","deploy/compose/docker-compose."+n+".yml"]),
  ...(extra?["-f",overlay]:[]),...args],{cwd:root,encoding:"utf8",stdio:["ignore","pipe","pipe"],timeout:120000});
const current=extra=>JSON.parse(compose(extra,"exec","-T","lucy","node","-e",`
const fs=require("node:fs"),d="/data/lucy/config/caliber-bindings",f=d+"/.caliber-binding/active-generation.json";
console.log(JSON.stringify({bindings:fs.existsSync(d)?fs.readdirSync(d).filter(k=>/\\.ya?ml$/.test(k)).length:0,
  originalDigest:fs.existsSync(f)?require("node:crypto").createHash("sha256").update(fs.readFileSync(f)).digest("hex"):null,
  auto:process.env.LUCY_BUDGET_AUTO_ESCAPE,budget:process.env.LUCY_QUESTION_BUDGET||"default"}))`));
async function waitHealthy(){
  for(let i=0;i<100;i++){
    try{
      const res=await fetch("http://127.0.0.1:55207/api/health",{redirect:"error",signal:AbortSignal.timeout(1500)});
      await res.body?.cancel();
      if(res.ok){await login();await sessionFor(alias,"legacy");return;}
    }catch{}
    await sleep(1000);
  }
  throw new ProbeFailure("health");
}
async function reindex(label,total){
  const pending=await admin("/api/diff");
  check(pending.pendingDigest&&pending.files.length===1&&pending.files[0].filePath==="caliber-bindings/"+file,"unexpected_pending");
  const result=await admin("/api/semantic-assets/reindex","POST",{pendingDigest:pending.pendingDigest});
  check(result.reindex?.ok,"reindex");
  const c=JSON.parse(readFileSync(join(dir,".caliber-binding","active-generation.json"),"utf8"));
  const expected=sha(total?file+":"+sha(yaml):"[]");
  report[label]={generation:c.generation,fileCount:c.fileCount,committed:c.phase==="committed",verified:c.digest===expected,
    sourceVersion:!!c.sourceMapVersion,sourceVersionMatches:total?!!c.sourceMapVersion:c.sourceMapVersion==="",releaseMatched:c.releaseId===result.id,receipt:c.receipts?.some(r=>r.digest===expected)};
  check(c.generation>0&&c.fileCount===total&&c.phase==="committed"&&c.digest===expected&&
    report[label].sourceVersionMatches&&c.releaseId===result.id&&report[label].receipt,"generation");
  note(label);
  await waitHealthy();
}
const count=value=>Number.isInteger(value)&&value>=0&&value<=16?value:null;
const expectedChecks=["initialize","toolSurface","upstreamSemanticToolsHidden","toolSchemas",
  "negativeSamples","deniedToolsHidden","forbiddenToolRejected","catalog","forbiddenTableRejected",
  "explainQuery","concurrencyGuardrail","freshness","beginQuestion","rawSqlRejected",
  "runtimeArgumentValidation","queryArgumentNormalization","limitCapped","readSourceMetadata","lucyMetadata"];
async function runSmoke(token,mode){
  const lane=report[mode]={at:new Date().toISOString(),observations:[]};
  note(mode+"_started");
  // Capture the original script's full evidence through a FIFO. The persisted
  // record contains only statuses, timing and fixed enums, never excerpts.
  const pipe=join(run,mode+".pipe");
  execFileSync("mkfifo",[pipe]);
  const reader=spawn("cat",[pipe],{stdio:["ignore","pipe","ignore"],timeout:245000});
  let json="";
  reader.stdout.setEncoding("utf8").on("data",chunk=>{json+=chunk});
  const read=new Promise(resolve=>reader.on("close",resolve));
  const child=spawn(process.execPath,["--import",observer,smoke,
    "--profile",gold.profile,"--proxy-url","http://127.0.0.1:57207/mcp",
    "--connection",connectionId,"--source",source,"--measure",measure,"--dimension","orders.region",
    "--forbid-tool","sql_execution","--forbid-source","people","--forbid-measure","people.people_count","--out",pipe],
    {cwd:here,env:{PATH:process.env.PATH,LUCY_R1_PROXY_TOKEN:token,LUCY_0207_R1_OBSERVE:mode},
      stdio:["ignore","ignore","ignore","pipe"],timeout:240000});
  let pending="";
  child.stdio[3].setEncoding("utf8").on("data",chunk=>{
    const lines=(pending+chunk).split("\n");
    pending=lines.pop();
    // Descriptor 3 is private to the observer. Only fixed error enums,
    // status codes and timing data are emitted by this observer.
    for(const line of lines) lane.observations.push(JSON.parse(line));
    save();
  });
  const exit=new Promise(resolve=>child.on("close",resolve));

  const status=await exit;
  lane.ended=new Date().toISOString();
  if(status!==0&&status!==1){reader.kill();throw new ProbeFailure("smoke_child");}
  const timer=setTimeout(()=>reader.kill(),1500);
  const readerStatus=await read;
  clearTimeout(timer);
  check(readerStatus===0&&json.length>0,"smoke_summary");
  check(lane.observations.length>0&&!pending,"observer");
  const data=JSON.parse(json);
  json="";
  const details=data.checkDetails??{};
  const checks=Object.fromEntries(expectedChecks.map(k=>[k,data.checks?.[k]==="pass"?"pass":"fail"]));
  const raw=details.rawSqlRejected;
  Object.assign(lane,{checks,exit:status,serverMatch:data.serverInfoName===gold.expectedServerInfoName,
    exactTools:same(data.actualTools,gold.expectedTools.map(t=>t.name).sort()),
    fatalCategory:data.fatalError?category(data.fatalError):null,receivedChecks:expectedChecks.filter(k=>Object.hasOwn(details,k)),
    rawSqlReason:denial(raw?.reason),rawSqlStatus:Number.isInteger(raw?.httpStatus)?raw.httpStatus:null,
    probeCount:count(details.concurrencyGuardrail?.probeCount),denials:count(details.concurrencyGuardrail?.denialCount)});
  lane.goldChecks=Object.fromEntries(gold.requiredChecks.map(k=>[k,checks[k]]));
  lane.pass=lane.exactTools&&lane.serverMatch&&status===0&&same(Object.keys(data.checks).sort(),[...expectedChecks].sort())&&
    Object.values(checks).every(s=>s==="pass")&&gold.requiredChecks.every(k=>checks[k]==="pass");
  note(mode+"_completed");
}
async function verify(){
  const opts=await sessionFor(alias,"legacy");
  const tools=(await rpc(alias,"tools/list",{},opts)).result.tools.map(t=>t.name).sort();
  report.exactTools=same(tools,gold.expectedTools.map(t=>t.name).sort());
  check(report.exactTools,"exact_tools");
  const sourceName=source;
  for (const [name,args,required] of [
    ["lucy_catalog",{},"orders"],["lucy_read_source",{connectionId,sourceName},"row_count"],
    ["lucy_explain_query",{connectionId,measures:[measure]},"plan_only"],
    ["lucy_freshness",{connectionId,sourceName},"metadata_only"]]){
    const r=await call(alias,name,args,opts);
    check(!r.isError&&JSON.stringify(r).includes(required)&&!JSON.stringify(r).includes("sales_live"),name);
    report[name]=true;
  }
  const begin=await call(alias,"lucy_begin_question",{intentSummary:"固定订单计数",question:"固定订单计数",caliberBindingId:binding},opts);
  const meta=JSON.parse(begin.content[0].text);
  report.active=!!meta.turnId&&meta.activeBindingId===binding;
  check(report.active,"active_binding");
  const db=await call(alias,"lucy_query",{connectionId,measures:[measure]},opts);
  report.sqliteTruth=!db.isError&&db.structuredContent?.answer_verifiability?.schema_version==="1"&&
    same(db.structuredContent.rows,[[6]]);
  check(report.sqliteTruth,"truth");
  const denied=[];
  for(const [tool,args] of [["data_api_run",{connection_id:"sales_live",source:"daily_net",parameters:{}}],
    ["lucy_query",{connectionId:"sales_live",measures:["daily_net.net_amount"]}],
    ["lucy_read_source",{connectionId:"sales_live",sourceName:"daily_net"}]]){
    const r=await call(alias,tool,args,opts);
    check(r.isError&&!r.structuredContent?.rows&&!r?._meta?.lucy?.answer_verifiability,"widened");
    denied.push({tool,rejected:true});
  }
  report.denied=denied;
  note("active_and_legacy");
}
let switched=false,staged=false;
try {
  report.baseline=current(false);
  check(!report.baseline.bindings&&report.baseline.auto==="0"&&report.baseline.budget==="default","baseline");
  await login();
  check((await admin("/api/diff")).files.length===0,"pending_baseline");
  const expected={connections:[connectionId],tableSelectors:[{connection:connectionId,schema:"main",names:[source],row_access:"all"}],
    tools:gold.expectedTools.map(t=>t.name)};
  const token=await provision(alias,[],expected);
  const grant=(await admin("/api/admin/roles/"+alias)).role.allow;
  check(same(grant.tools,expected.tools)&&same(grant.tableSelectors,expected.tableSelectors)&&!grant.api_sources?.length,"grant");
  note("role");
  switched=true;
  compose(true,"up","-d","--no-build","--no-deps","lucy");
  await waitHealthy();
  report.overlay=current(true);
  check(report.overlay.budget==="off"&&!report.overlay.bindings&&!report.overlay.originalDigest,"overlay");
  note("isolated");
  writeFileSync(join(dir,file),yaml,{flag:"wx"});
  staged=true;
  await reindex("published",1);
  const before=await qa();
  try{
    await verify();
    // Distinct MCP sessions. Never count the unique-ID control as a pass for
    // the original smoke. Run the control before the original hard deadline.
    await runSmoke(token,"unique_parallel");
    await runSmoke(token,"original");
  }finally{
    const after=await qa();
    report.egress=after.requests-before.requests;
    save();
  }
  check(report.egress===0,"egress");
  check(report.original.pass,"r1_smoke");
  note("r1_smoke");
}catch(e){
  report.failure=error(e);
  console.log(report.failure);
  process.exitCode=1;
}finally{
  if(staged){
    try{
      renameSync(join(dir,file),join(run,file));
      if(report.published){
        try {await reindex("unpublished",0);}
        catch(e){
          report.initialCleanupError=error(e);
          // A failed smoke may outlive an HTTP connection. The same exact
          // single-file pending check and fresh pending digest still apply.
          await waitHealthy();
          await reindex("unpublished",0);
        }
      }
    }catch(e){report.unpublishFailure=error(e);process.exitCode=1;}
  }
  if(switched){
    try {
      compose(false,"up","-d","--no-build");
      await waitHealthy();
      report.after=current(false);
      const restored=await sessionFor(alias,"legacy");
      const listed=(await rpc(alias,"tools/list",{},restored)).result.tools.map(t=>t.name);
      report.restored=same(report.after,report.baseline)&&listed.includes("lucy_continue_question")&&
        (await admin("/api/diff")).files.length===0;
      check(report.restored,"restore");
      note("restored");
    }catch(e){report.restoreFailure=error(e);process.exitCode=1;}
  }
  report.ended=new Date().toISOString();
  save();
  console.log(evidence);
}
