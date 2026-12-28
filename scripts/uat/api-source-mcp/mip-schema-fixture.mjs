// REQ-0207 opt-in extension of an already seeded, isolated, warm MIP stack.
// Run from the stack's checkout. The normal compat seed, roster, questions,
// MCP controls and their digest do not depend on this module.
import {execFileSync} from "node:child_process";
import {createHash,randomBytes,randomUUID} from "node:crypto";
import {lstatSync,readFileSync,renameSync,writeFileSync} from "node:fs";
import {isAbsolute} from "node:path";
import {fileURLToPath} from "node:url";
import {isDeepStrictEqual as same} from "node:util";
import {setTimeout as sleep} from "node:timers/promises";
import {parse,stringify} from "yaml";

const digest=value=>"sha256:"+createHash("sha256").update(value).digest("hex");
const check=(ok,reason)=>{if(!ok)throw Error(reason);};
const project="lucy0207-mip";
const control={
  identityId:"uat_compat_demo_readonly",role:"uat_compat_readonly_mysql",tokenRef:"env:COMPAT_TOKEN_READONLY",
  connections:["demo-mysql"],
  tableSelectors:[{connection:"demo-mysql",schema:"dataforai",names:["superstore_orders","superstore_returns","superstore_people"]}],
  tools:["lucy_catalog","connection_list","lucy_query","lucy_begin_question","lucy_continue_question"]
};
export const schemaFixture={
  ...control,identityId:"uat_compat_schema_mysql",role:"uat_compat_schema_mysql",
  tokenRef:"env:COMPAT_TOKEN_SCHEMA_MYSQL",tools:[...control.tools,"lucy_read_source"]
};
// Token references identify the bindings. Secret material, run ID and revision
// are deliberately absent so independently provisioned pairs are comparable.
export const schemaFixtureFingerprint=digest(JSON.stringify({version:1,project,control,positive:schemaFixture}));
const allow=({connections,tableSelectors,tools})=>({connections,tableSelectors,tools});
const role={description:"UAT REQ-0207 isolated PR schema reader",allow:allow(schemaFixture)};
const key=schemaFixture.tokenRef.slice(4);
const user=secret=>({
  id:schemaFixture.identityId,name:"UAT Compat schema mysql",enabled:true,
  tokens:[{hash:digest(secret),label:"uat0207schema",created:"2026-12-27"}],role:schemaFixture.role
});

function validateControl(config,tokens){
  const users=config.users.filter(u=>u.id===control.identityId);
  const secret=tokens.COMPAT_TOKEN_READONLY;
  check(typeof secret==="string"&&secret.length>0&&users.length===1&&users[0].enabled===true&&
    users[0].role===control.role&&users[0].tokens?.length===1&&users[0].tokens[0].hash===digest(secret),
    "control_identity_mismatch");
  const existing=config.roles[control.role];
  check(same(existing?.allow,allow(control))&&Object.keys(existing).every(k=>["description","allow"].includes(k)),
    "control_scope_mismatch");
  check(!config.users.some(u=>u.id!==schemaFixture.identityId&&u.role===schemaFixture.role),"role_in_use");
}

// Preserve the original YAML text including comments, token hashes and grants.
// Validate the entire parsed object after insertion. Never silently replace a
// colliding role or user, or rotate a previous positive identity.
export function extendFixture(original,credentials){
  const before=parse(original),tokens=credentials.tokens??credentials;
  validateControl(before,tokens);
  const existing=before.users.filter(u=>u.id===schemaFixture.identityId);
  const secret=tokens[key]??randomBytes(32).toString("hex");
  check(typeof secret==="string"&&/^[a-f0-9]{64}$/.test(secret)&&
    !Object.entries(tokens).some(([k,v])=>k!==key&&v===secret)&&
    !before.users.some(u=>u.id!==schemaFixture.identityId&&u.tokens?.some(t=>t.hash===digest(secret))),"distinct_token_required");
  if(existing.length||before.roles[schemaFixture.role]){
    check(tokens[key]&&same(existing,[user(secret)])&&same(before.roles[schemaFixture.role],role),
      "existing_schema_binding_mismatch");
    return {changed:false,access:original,credentials};
  }
  const indent=s=>s.trimEnd().split("\n").map(line=>"  "+line).join("\n");
  const access=original
    .replace(/^roles: *$/m,line=>line+"\n"+indent(stringify({[schemaFixture.role]:role})))
    .replace(/^users: *$/m,line=>line+"\n"+indent(stringify([user(secret)])));
  const next=parse(access);
  const expected=structuredClone(before);
  expected.roles[schemaFixture.role]=role;
  expected.users.unshift(user(secret));
  check(same(next,expected),"unexpected_access_change");
  const updated=structuredClone(credentials);
  (updated.tokens??updated)[key]=secret;
  return {changed:true,access,credentials:updated};
}

export function deploymentOptions(env){
  check(env.LUCY_0207_SCHEMA_FIXTURE==="1","explicit_opt_in_required");
  check(env.LUCY_DEMO_WEBUI_HOST_PORT==="55217"&&/^[a-f0-9]{40}$/.test(env.UAT_EXPECTED_CANDIDATE),
    "isolated_revision_required");
  check(isAbsolute(env.LUCY_0207_MIP_OVERLAY??"")&&isAbsolute(env.UAT_COMPAT_TOKEN_FILE??""),
    "absolute_fixture_paths_required");
  return ["compose","-p",project,"-f","deploy/compose/docker-compose.demo.yml",
    "-f","scripts/uat/lib/mcp-inquiry-performance-capacity-override.yml","-f",env.LUCY_0207_MIP_OVERLAY];
}

export async function deploySchemaFixture(env,{executeFile=execFileSync,fetchHealth=fetch,pause=sleep}={}){
  const args=deploymentOptions(env),file=env.UAT_COMPAT_TOKEN_FILE,candidate=env.UAT_EXPECTED_CANDIDATE;
  const compose=(cmd,input)=>executeFile("docker",[...args,...cmd],{
    input,encoding:"utf8",stdio:["pipe","pipe","pipe"],maxBuffer:32*1024*1024
  });
  const service=compose(["ps","-q","lucy"]).trim();
  check(/^[0-9a-f]{12,64}$/.test(service)&&compose(["port","lucy","5174"]).trim().endsWith(":55217"),
    "isolated_service_required");
  if(env.UAT_LUCY_CONTAINER){
    const expected=executeFile("docker",["inspect","--format","{{.Id}}",env.UAT_LUCY_CONTAINER],
      {encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
    check(expected.startsWith(service),"container_mismatch");
  }
  async function ready(){
    const res=await fetchHealth("http://127.0.0.1:55217/api/health",{redirect:"error",signal:AbortSignal.timeout(5000)});
    const h=(await res.json()).data;
    return res.ok&&h?.gitSha===candidate&&h.ktxRuntime?.ready===true;
  }
  check(await ready(),"candidate_mismatch");
  const readCredentials=()=>{
    const stat=lstatSync(file);
    check(stat.isFile()&&(stat.mode&0o777)===0o600&&stat.nlink===1,"private_compat_file_required");
    return JSON.parse(readFileSync(file,"utf8"));
  };
  const accessPath="/data/lucy/webui/config/access.yaml";
  const execute=(body,input)=>compose(["exec","-T",...(input===undefined?[]:["--user","0"]),"lucy","node","-e",
    'const fs=require("node:fs"),p='+JSON.stringify(accessPath)+';'+body],input);
  const read=()=>execute('process.stdout.write(fs.readFileSync(p));');
  const original=read(),credentials=readCredentials();
  const result=extendFixture(original,credentials);
  if(result.changed){
    // Write the private credential first so an interrupted deployment can
    // resume with the same secret. The service only receives the credential
    // hash via stdin, never a credential in argv or logs.
    const tmp=file+"."+randomUUID();
    check(same(credentials,readCredentials()),"concurrent_credential_change");
    writeFileSync(tmp,JSON.stringify(result.credentials,null,2)+"\n",{mode:0o600,flag:"wx"});
    renameSync(tmp,file);
    execute(`
      const {createHash,randomUUID}=require("node:crypto");
      const previous=fs.readFileSync(p),stat=fs.lstatSync(p),tmp=p+"."+randomUUID();
      if(!stat.isFile())process.exit(2);
      if("sha256:"+createHash("sha256").update(previous).digest("hex")!==${JSON.stringify(digest(original))})process.exit(2);
      const fd=fs.openSync(tmp,"wx",0o600);
      try{
        try{
          fs.writeFileSync(fd,fs.readFileSync(0));
          fs.fchownSync(fd,stat.uid,stat.gid);
          fs.fchmodSync(fd,stat.mode&0o777);
          fs.fsyncSync(fd);
        }finally{fs.closeSync(fd);}
        fs.renameSync(tmp,p);
      }catch(e){
        fs.rmSync(tmp,{force:true});
        throw e;
      }
    `,result.access);
    compose(["restart","lucy"]);
    let ok=false;
    for(let i=0;i<90&&!ok;i++){
      await pause(2000);
      ok=await ready().catch(()=>false);
    }
    check(ok,"restart_health_failed");
  }
  const persisted=read();
  check(same(parse(persisted),parse(result.access))&&!extendFixture(persisted,readCredentials()).changed,
    "persisted_binding_mismatch");
  const view=({identityId,role,...rest})=>({identityId,role,...allow(rest)});
  return {at:new Date().toISOString(),candidate,project,fixtureDigest:schemaFixtureFingerprint,
    changed:result.changed,control:view(control),positive:view(schemaFixture),verified:true};
}

// Called only after deploySchemaFixture has verified this isolated Compose service,
// candidate and ACL. Never publish arbitrary changes discovered on a shared stack.
export async function prepareDetailIndex(env, request=fetch){
  deploymentOptions(env);
  const file=env.LUCY_0207_MIP_ADMIN_FILE;
  check(isAbsolute(file??"")&&lstatSync(file).isFile()&&(lstatSync(file).mode&0o777)===0o600,
    "private_mip_admin_required");
  const {adminId,password}=JSON.parse(readFileSync(file,"utf8"));
  check(adminId==="mip_uat_admin"&&typeof password==="string"&&password,"mip_admin_required");
  const origin="http://127.0.0.1:55217";
  let cookie="";
  async function api(path,body){
    const res=await request(origin+"/api/"+path,{
      method:body?"POST":"GET",redirect:"error",signal:AbortSignal.timeout(90000),
      headers:{"content-type":"application/json",origin,...(cookie?{cookie}:{})},
      body:body?JSON.stringify(body):undefined
    });
    check(res.ok,"mip_admin_http");
    if(path==="auth/login"){
      cookie=res.headers.getSetCookie().map(s=>s.split(";")[0]).join("; ");
      check(cookie,"mip_admin_session");
      return;
    }
    return (await res.json()).data;
  }
  await api("auth/login",{adminId,password});
  const authority=()=>api("semantic-assets/publish-authority");
  const before=await authority();
  let after=before, changed=false;
  if(before.detailStatus==="index_not_synced"&&before.reason==="baseline_missing"){
    const diff=await api("diff");
    check(diff.baselineState==="uninitialized"&&diff.baselineGeneration===0&&diff.files?.length>0&&
      before.totalPendingCount===diff.files.length&&before.globalPendingDigest===diff.pendingDigest&&
      /^[a-f0-9]{64}$/.test(diff.pendingDigest)&&diff.pendingDigest===env.LUCY_0207_SEED_DIGEST,
      "unexpected_pending_seed");
    const applied=await api("semantic-assets/reindex",{pendingDigest:diff.pendingDigest,force:true});
    check(applied.reindex?.ok===true&&applied.baselineState==="ready"&&applied.previousGeneration===0&&
      applied.newGeneration>0,"reindex_failed");
    after=await authority();
    check(after.generation===applied.newGeneration,"generation_mismatch");
    changed=true;
  }
  check(after.state==="proven"&&after.detailStatus==="no_pending_change"&&after.detailBlocked===false&&
    after.totalPendingCount===0&&Number.isInteger(after.generation)&&after.generation>0,"detail_not_ready");
  return {ready:true,changed,generation:after.generation};
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  try{
    const receipt=await deploySchemaFixture(process.env);
    receipt.detailIndex=await prepareDetailIndex(process.env);
    console.log(JSON.stringify(receipt));
  }
  catch(e){
    console.error(JSON.stringify({verified:false,reason:/^[a-z_]+$/.test(e.message)?e.message:"fixture_deployment_failed"}));
    process.exitCode=1;
  }
}
