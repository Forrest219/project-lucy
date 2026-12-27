#!/usr/bin/env node
// Isolated lucy0207gov stack only. Never print request bodies, error details or credentials.
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { createRequire } from "node:module";
import { login, admin, assets, ownerHeaders, grant, qa, provision, sessionFor, call, assign } from "./client.mjs";

const {stringify} = createRequire(new URL("../../../webui/package.json",import.meta.url))("yaml");
const dir = new URL("../../../inbox/uat-api-source-mcp/",import.meta.url);
const path = name => new URL(name,dir);
const read = name => JSON.parse(readFileSync(path(name),"utf8"));
const save = (name,obj) => writeFileSync(path(name),JSON.stringify(obj),{mode:0o600});
const web = "http://127.0.0.1:55237";
const mode = process.argv[2];
const proof = [];
const started = Date.now();
let stage = "preflight";

function check(ok,label) {
  if (!ok) throw Error("Failed check: "+label);
}
function mark(label,data={}) {
  const entry={stage,label,elapsed_ms:Date.now()-started,...data};
  proof.push(entry);
  console.log(JSON.stringify(entry));
}
async function request(route,body,status=200,headers=ownerHeaders()) {
  const res = await fetch(web+route,{
    method:body === undefined ? "GET":"POST",
    headers:{"content-type":"application/json",...headers},
    body:body===undefined ? undefined : typeof body==="string" ? body : JSON.stringify(body),
    signal:AbortSignal.timeout(10000),redirect:"error"
  });
  const payload=await res.json().catch(()=>({}));
  const code=payload.error?.code;
  check([status].flat().includes(res.status),[res.status,route.split("/").at(-1),/^[\w-]+$/.test(code)?code:"unexpected"].join(" "));
  return payload.data;
}
async function other(role) {
  const file="gov-"+role+".json";
  if (!existsSync(path(file))) save(file,{adminId:"gov"+role,password:randomBytes(18).toString("hex")+"Aa9-"});
  const user=read(file);
  if (mode==="ordinary") await request("/api/admin/admins",{...user,role},[200,201,409]);
  const res = await fetch(web+"/api/auth/login",{
    method:"POST",headers:{"content-type":"application/json",origin:web},redirect:"error",body:JSON.stringify(user)
  });
  await res.body?.cancel();
  const cookie=res.headers.getSetCookie().map(s=>s.split(";")[0]).join("; ");
  check(res.ok && cookie,"second session");
  return {cookie,origin:web};
}

const c=read("contracts/daily_net.json");
const input={connection_id:c.connection_id,source:c.source,parameters:{from_date:"2026-12-01",to_date:"2026-12-03"},
  fields:["day","net_amount","estimated"]};
const agent="gov_reader";
async function query(expected) {
  const before=await qa();
  const session=await sessionFor(agent);
  const reply=await call(agent,"data_api_run",input,session);
  const after=await qa();
  if (expected) {
    check(!reply.isError && JSON.stringify(reply).includes("100.10") && after.business===before.business+1,"granted live query");
  } else check(reply.isError && after.requests===before.requests,"no API rights retained");
}

async function importCases() {
  stage="UAT-API-01";
  const schema={type:"object",properties:{day:{type:"string",format:"date"},net_amount:{type:"number"}}};
  const operation={operationId:c.source,responses:{"200":{content:{"application/json":{schema}}}}};
  const api={openapi:"3.0.3",paths:{[c.path]:{get:operation,delete:operation,post:operation}}};
  const test=async raw=>(await admin(assets+"/import","POST",{raw})).operations;
  const fromJson=await test(JSON.stringify(api)),fromYaml=await test(stringify(api,{aliasDuplicateObjects:false}));
  check(isDeepStrictEqual(fromJson,fromYaml) && fromJson.length===3,"equivalent JSON/YAML");
  check(fromJson.some(o=>o.method==="GET" && !o.disabled && o.source===c.source) &&
    fromJson.filter(o=>o.method!=="GET").every(o=>o.disabled && o.issues.length),"per-operation isolation");
  for (const raw of [
    '{"openapi":"3.0.3","openapi":"3.0.3","paths":{}}',
    "openapi: 3.0.3\nopenapi: 3.0.3\npaths: {}",
    JSON.stringify({...api,components:{$ref:"https://example.invalid/external"}}),
    JSON.stringify({...api,example:{api_key:randomUUID()}}),
    JSON.stringify({...api,components:"X".repeat(1024*1024)}),
    JSON.stringify({...api,components:Array.from({length:40}).reduce(a=>[a],{})})
  ]) await request(assets+"/import",{raw},[400,413,422]);
  check((await qa()).requests===0,"import performed no request");
  mark("JSON/YAML equivalence, disabled writes, six rejected inputs",{outbound:0});
}

// A self-resuming stall in the dedicated split fixture. The observer only reads
// operation state. It does not issue ACKs or write the administration database.
async function pauseSender(phase,assetId,run) {
  const observer=`
    const fs=require("node:fs");
    const [phase,id]=process.argv.slice(1);
    const pids=fs.readdirSync("/proc").filter(n=>/^\\d+$/.test(n)).filter(n=>{
      try {
        const args=fs.readFileSync("/proc/"+n+"/cmdline","utf8").split("\\0");
        return args.includes("server/runtime/start-split-test-plane.ts") && args.at(-2)==="lucy-mcp-proxy";
      } catch { return false; }
    });
    if (pids.length!==1) process.exit(3);
    const pid=Number(pids[0]);
    const role=phase==="role";
    const db=new (require("better-sqlite3"))(role?"/data/lucy/.lucy-access/access.sqlite":"/data/lucy/.ktx-ui/api-sources.sqlite",{readonly:true});
    const head=role?db.prepare("SELECT policy_rev FROM authority_metadata WHERE singleton=1").get().policy_rev:0;
    const committed=role
      ? db.prepare("SELECT r.policy_rev FROM policy_revisions r JOIN idempotency_keys k ON k.operation_id=r.operation_id, json_each(r.changed_role_ids) j WHERE r.policy_rev>? AND j.value=? AND k.persisted=1 AND k.runtime_ack=0")
      : db.prepare("SELECT 1 FROM intents WHERE terminal=0 AND json_extract(data,'$.preview.asset_id')=? AND json_extract(data,'$.stage')='activate'");
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    (async()=>{
      if (phase==="activate" || role) {
        console.log("ready");
        const limit=Date.now()+(role?75000:10000);
        while (!(role?committed.get(head,id):committed.get(id))) {
          if(Date.now()>=limit) process.exit(4);
          await wait(3);
        }
      }
      process.kill(pid,"SIGSTOP");
      try {
        if(phase!=="activate" && !role) console.log("ready");
        await wait(role?6500:3200);
      } finally { process.kill(pid,"SIGCONT"); db.close(); }
    })();
  `;
  const child=spawn("docker",["compose","-p","lucy0207gov",
    "-f","deploy/compose/docker-compose.sqlite-demo.yml",
    "-f","deploy/compose/docker-compose.api-source-mcp.yml",
    "-f","deploy/compose/docker-compose.api-source-governance.yml",
    "-f","deploy/compose/docker-compose.demo.split.yml",
    "-f","deploy/compose/docker-compose.demo.split-wal.yml",
    "exec","-T","-w","/app/webui","lucy","node","-e",observer,phase,assetId],
    {stdio:["ignore","pipe","ignore"]});
  const done = new Promise(resolve=>{
    child.once("error",()=>resolve(false));
    child.once("exit",code=>resolve(code===0));
  });
  const ready = await Promise.race([done.then(()=>false),
    new Promise(resolve=>child.stdout.once("data",data=>resolve(data.toString().trim()==="ready")))]);
  check(ready,"isolated split sender observer");
  try { return await run(); }
  finally { check(await done,"split sender resumed"); }
}

async function interruption(expiry) {
  stage=expiry?"UAT-API-02":"UAT-API-03";
  const name=expiry?"load_5":"load_4";
  const contract=read("contracts/"+name+".json");
  const a=(await admin(assets)).assets.find(a=>a.draft.connection_id===name) ??
    await admin(assets+"/drafts","POST",{contract});
  const id=assets+"/"+a.asset_id;
  for(const phase of expiry?["expire"]:["protect","activate"]) {
    const {version,active:before}=await admin(id);
    const {expires_at}=await admin(id+"/validate","POST",{version,mode:"trial"});
    const {preview_id}=await admin(id+"/preview","POST",{version,action:"publish"});
    const key={preview_id,idempotency_key:randomUUID()};
    if (expiry) {
      mark("waiting for actual proof age",{ttl_ms:expires_at-Date.now()});
      await wait(Math.max(0,expires_at-Date.now()-2300));
    }
    const pending=await pauseSender(phase,a.asset_id,async()=>{
      if (expiry) await wait(Math.max(0,expires_at-Date.now()-1100));
      const result=await admin(id+"/commit","POST",key);
      const stored=await admin(id);
      if (result.status==="pending") check(!stored.active,"fenced before receipt");
      else check(expiry && result.status==="aborted","unknown expiry result");
      if (!expiry) {
        check(result.status==="pending" && stored.pending_operation_id===result.operation_id,"pending receipt "+phase);
        check(stored.version===version+(phase==="activate"?1:0),"precise interruption point");
      }
      return result;
    });
    const op=assets+"/operations/"+pending.operation_id;
    if (phase==="protect") await admin(id+"/commit","POST",key);
    let confirmed;
    for(let retry=0; retry<25; retry++){
      confirmed=await admin(op);
      if (confirmed.status!=="pending") break;
      await wait(240);
    }
    const final=await admin(id);
    check(confirmed.status===(expiry?"aborted":"active"),"eventual outcome "+phase);
    check(final.version===version+(expiry?0:1),"no duplicate generation");
    if (expiry) check(final.active?.revision===before?.revision,"expired commit did not alter previous revision");
    check(isDeepStrictEqual(confirmed,await admin(id+"/commit","POST",key)),"idempotent recovery");
    await request(id+"/commit",{...key,idempotency_key:randomUUID()},409);
    mark("interrupted "+phase,{state:confirmed.status,version:final.version});
  }
}

async function main() {
  check(process.env.LUCY_API_UAT_GOVERNANCE==="1" && ownerHeaders().origin===web &&
    ["ordinary","split","off","restored","interruption","expiry","role"].includes(mode),"use the separate lucy0207gov stack");
  if (mode==="role") {
    stage="UAT-API-13";
    await pauseSender("role","apiuitest",async()=>mark("armed for next apiuitest commit"));
    mark("split sender resumed",{stall_ms:6500});
    return;
  }
  await login();
  if (mode==="interruption" || mode==="expiry") return interruption(mode==="expiry");
  await qa({reset:true});
  const initial=await admin(assets);
  if (mode==="off") {
    check(initial.enabled===false && !initial.assets.length && !initial.targets.length,"shutdown discovery");
    await request(assets+"/drafts",{contract:c},404);
    await query(false);
    mark("feature disabled, stale grant denied",{requests:(await qa()).requests});
    return;
  }
  check(initial.enabled && initial.targets.includes("sales"),"approved target");
  let asset=initial.assets.find(a=>a.draft.connection_id===c.connection_id && a.draft.source===c.source);
  if (mode==="restored") {
    check(asset && !asset.active,"re-enable must not revive previous grants");
    await query(false);
    mark("re-enable stays quarantined",{requests:(await qa()).requests});
    return;
  }
  await importCases();
  const ops=await other("operator");
  const peer=await other("owner");
  asset ??= await admin(assets+"/drafts","POST",{contract:c});
  const id=assets+"/"+asset.asset_id;
  const readAsset=()=>admin(id);
  const action=async (kind,version)=>{
    const {preview_id}=await admin(id+"/preview","POST",{action:kind,version});
    return {preview_id,idempotency_key:randomUUID()};
  };
  const commit=async (key,expected)=>{
    let receipt=await admin(id+"/commit","POST",key);
    const op=assets+"/operations/"+receipt.operation_id;
    for (let i=0; i<15 && receipt.status==="pending"; i++) {
      await wait(250);
      receipt=await admin(op);
      if (receipt.status==="pending" && i%4===3) receipt=await admin(id+"/commit","POST",key);
    }
    check(receipt.status===expected,"confirmed "+expected+" vs "+receipt.status);
    const replay=await admin(id+"/commit","POST",key);
    check(isDeepStrictEqual(replay,receipt) && isDeepStrictEqual(receipt,await admin(op)),"stable replay");
    return {receipt,op};
  };
  if (asset.can_disable) {
    await commit(await action("disable",asset.version),"disabled");
    asset=await readAsset();
  }
  const stale=asset.version;
  const updated=await admin(id+"/draft","PUT",{version:stale,contract:c});
  check(!updated.active && updated.version>stale,"manual draft did not publish");
  const v=updated.version;
  const trial={mode:"trial",version:v};
  const validate=id+"/validate";
  stage="UAT-API-02";
  await request(validate,trial,403,ops);
  await request(validate,{version:v,mode:"offline"});
  await request(validate,{version:v},400);
  await request(validate,{version:v,mode:"invalid"},400);
  await request(validate,'{"version":'+v+',"mode":"trial","mode":"trial"}',400);
  await request(validate,{...trial,scope:"华东"},400);
  await request(id+"/preview",{version:v,action:"publish"},409);
  check((await qa()).requests===0,"invalid and offline checks performed no request");
  mark("operator, offline, mode, override, no proof",{outbound:0});

  const policy=read("targets.json");
  const switchTarget=async(overrides,fn)=>{
    const altered={sales:{...policy.sales,...overrides}};
    try {
      save("targets.json",altered);
      await fn();
    } finally { save("targets.json",policy); }
  };
  for (const override of [
    {operations:policy.sales.operations.map(o=>({...o,isolation_evidence:""}))},
    {operations:policy.sales.operations.map(o=>({...o,pre_filter:false}))},
    {allowed_cidrs:["192.0.2.0/24"]},
    {base_url:"http://api-source-origin:8443"},
    {ca_file:undefined}
  ]) {
    await wait(220);
    await switchTarget(override,()=>request(validate,trial,422));
    check((await qa()).requests===0,"invalid policy could not reach business HTTP");
  }
  mark("missing isolation, no prefilter, wrong CIDR, scheme and TLS",{outbound:0});
  for (const fault of ["missing_proof","wrong_proof","echo","foreign","401","redirect"]) {
    await qa({fault});
    await wait(225);
    const before=await qa();
    await request(validate,trial,422);
    await request(id+"/preview",{version:v,action:"publish"},409);
    const after=await qa();
    check(after.trial===before.trial+1 && after.requests===before.requests+1 &&
      after.business===0 && after.writes===0,"trial fault and no redirect follow: "+fault);
    mark(fault,{trial:after.trial,business:after.business,writes:after.writes});
  }
  await qa({fault:"none"});
  await wait(230);
  const proof=await request(validate,trial);
  check(proof.ok && proof.expires_at>Date.now() && Object.keys(proof).every(
    key=>["elapsed_ms","expires_at","ok"].includes(key)),"summary only");
  const rotated=await action("publish",v);
  await switchTarget({credential_version:"2"},()=>request(id+"/commit",rotated,409));
  check(!(await readAsset()).active,"stale proof not activated");
  mark("formal credential generation rechecked");
  stage="UAT-API-03";
  const prior=await readAsset();
  await wait(250);
  await request(validate,trial);
  const left=await action("publish",v),right=await action("publish",v);
  const {op}=await commit(left,"active");
  await request(id+"/commit",right,409);
  await request(id+"/commit",{...left,preview_id:right.preview_id},409);
  await request(op,undefined,404,peer);
  await request(op,undefined,403,ops);
  const first=await readAsset();
  check(first.version===prior.version+1 && first.active,"concurrent publication applied once");
  mark("single generation, stale preview, replay, actor-bound receipt",{revision:first.active.revision});
  stage="UAT-API-16";
  await provision(agent,[]);
  await query(false);
  await assign(agent,[grant(first.active)]);
  await query(true);
  const stop=await admin(id+"/preview","POST",{version:first.version,action:"disable"});
  check(stop.affected_roles.includes(agent) && stop.affected_subjects.includes(agent),"permission impact");
  await commit({preview_id:stop.preview_id,idempotency_key:randomUUID()},"disabled");
  await query(false);
  const disabled=await readAsset();
  check(disabled.previous && !disabled.active,"disable preserves previous contract");
  const version=disabled.version;
  await request(id+"/preview",{version,action:"rollback"},409);
  await wait(250);
  await request(validate,{mode:"trial",action:"rollback",version});
  await commit(await action("rollback",version),"active");
  const restored=await readAsset();
  check(restored.active.grant_epoch>first.active.grant_epoch,"rollback bumped grant generation");
  await query(false);
  await assign(agent,[grant(restored.active)]);
  await query(true);
  const current=await qa();
  check(!current.writes && current.business===2,"only two authorized business reads");
  mark("fresh role, explicit grant, disable, rollback, stale grant denied, explicit regrant",
    {revision:restored.active.revision,requests:current.requests,trial:current.trial,business:current.business,writes:current.writes});
}

try { await main(); }
catch (error) {
  const detail=String(error?.message??"");
  const reason=/^(Failed check: |GET |POST |PUT |PATCH |fixture control |activation |tools\/call |initialize |Isolated UAT )/.test(detail)
    ? detail.slice(0,180) : String(error?.name??"unexpected");
  mark("FAILED",{reason});
  process.exitCode=1;
} finally {
  if (process.env.LUCY_API_UAT_GOVERNANCE==="1" && /^[a-z]+$/.test(mode??"")) {
    if (mode==="ordinary" || mode==="split") await qa({fault:"none"}).catch(()=>{});
    save("governance-"+mode+"-"+started+".json",{mode,started,proof});
  }
}
