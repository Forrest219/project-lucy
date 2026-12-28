import test from "node:test";
import {runInNewContext} from "node:vm";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {existsSync,mkdtempSync,readFileSync,rmSync,statSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {parse,stringify} from "yaml";
import {prepareDetailIndex,deploySchemaFixture,deploymentOptions,extendFixture,schemaFixture,schemaFixtureFingerprint} from "./mip-schema-fixture.mjs";
import {EXTRA_ROLE_YAML} from "../lib/p154-readonly.mjs";

const seed=readFileSync(new URL("../seed-scale-compat-identities.mjs",import.meta.url),"utf8");
const baseRole=EXTRA_ROLE_YAML;
const dummy="d".repeat(64);
const hash=v=>"sha256:"+createHash("sha256").update(v).digest("hex");
const access=[
  "# preserve unrelated configuration","roles:",baseRole,
  "  unrelated: {allow: {tools: []}}","users:",
  "  - id: uat_compat_demo_readonly","    role: uat_compat_readonly_mysql","    enabled: true",
  "    tokens:","      - hash: "+hash(dummy),"        label: compat1","        created: 2026-11-26",
  "  - id: unrelated","    role: unrelated","defaults: {}",""
].join("\n");
const credentials={COMPAT_TOKEN_READONLY:dummy,COMPAT_TOKEN_NO_QUERY:"existing-deny-token"};
const env={LUCY_0207_SCHEMA_FIXTURE:"1",LUCY_DEMO_WEBUI_HOST_PORT:"55217",UAT_EXPECTED_CANDIDATE:"b".repeat(40),
  LUCY_0207_MIP_OVERLAY:"/isolated/c7.yml",UAT_COMPAT_TOKEN_FILE:"/isolated/compat.json"};

test("normal fixture has no extension and missing opt-in or isolated target cannot deploy",()=>{
  assert.ok(!seed.includes(schemaFixture.identityId));
  for(const [name,value] of [["LUCY_0207_SCHEMA_FIXTURE",undefined],["LUCY_0207_SCHEMA_FIXTURE","0"],
    ["LUCY_DEMO_WEBUI_HOST_PORT","55176"],["UAT_EXPECTED_CANDIDATE","latest"],
    ["LUCY_0207_MIP_OVERLAY","c7.yml"],["UAT_COMPAT_TOKEN_FILE",undefined]])
    assert.throws(()=>deploymentOptions({...env,[name]:value}));
  assert.deepEqual(deploymentOptions(env),["compose","-p","lucy0207-mip","-f","deploy/compose/docker-compose.demo.yml",
    "-f","scripts/uat/lib/mcp-inquiry-performance-capacity-override.yml","-f","/isolated/c7.yml"]);
});

for(const wrapped of [false,true]){
  test("add one schema reader without changing control, other grants, credentials or comments, wrapped="+wrapped,()=>{
    const input=wrapped?{tokens:credentials,metadata:"preserved"}:credentials;
    const a=extendFixture(access,input);
    assert.equal(a.changed,true);
    assert.ok(a.access.startsWith("# preserve unrelated configuration"));
    const parsed=parse(a.access),prior=parse(access);
    const [reader]=parsed.users.splice(0,1);
    assert.equal(reader.id,schemaFixture.identityId);
    const added=parsed.roles[reader.role].allow;
    delete parsed.roles[reader.role];
    assert.deepEqual(parsed,prior);
    const low=prior.roles.uat_compat_readonly_mysql.allow;
    assert.deepEqual(added,{...low,tools:[...low.tools,"lucy_read_source"]});
    assert.deepEqual(added.tableSelectors,[{connection:"demo-mysql",schema:"dataforai",
      names:["superstore_orders","superstore_returns","superstore_people"]}]);
    const bag=structuredClone(a.credentials),tokens=bag.tokens??bag;
    const positive=tokens.COMPAT_TOKEN_SCHEMA_MYSQL;
    delete tokens.COMPAT_TOKEN_SCHEMA_MYSQL;
    assert.deepEqual(bag,input);
    assert.ok(positive!==dummy&&reader.tokens[0].hash===hash(positive));
    assert.equal(a.access.includes(positive),false);
    const b=extendFixture(a.access,a.credentials);
    assert.deepEqual(b,{...a,changed:false});
    assert.equal(schemaFixtureFingerprint,"sha256:ed9c95a66361dca011cbf6bfc5d6dbfac3b039c94271877596309e6532dd37d1");
  });
}

test("reject scope drift, mismatched credentials, reused tokens and previous conflicting grants",()=>{
  for(const mutate of [
    a=>a.roles.uat_compat_readonly_mysql.allow.tools.push("lucy_read_source"),
    a=>a.roles.uat_compat_readonly_mysql.allow.tableSelectors[0].names.push("other"),
    a=>a.users[0].enabled=false,
    a=>a.users[1].role=schemaFixture.role,
    a=>a.roles[schemaFixture.role]={allow:{tools:["*"]}}
  ]){
    const copy=parse(access);
    mutate(copy);
    assert.throws(()=>extendFixture(stringify(copy),credentials));
  }
  assert.throws(()=>extendFixture(access,{COMPAT_TOKEN_READONLY:"other"}));
  assert.throws(()=>extendFixture(access,{...credentials,COMPAT_TOKEN_SCHEMA_MYSQL:dummy}));
  const a=extendFixture(access,credentials);
  assert.throws(()=>extendFixture(a.access,credentials));
  assert.throws(()=>extendFixture(a.access.replace("lucy_read_source","lucy_ops"),a.credentials));
});

test("offline deployment requires matching candidate, restarts only lucy once, rechecks ACL, prints no credentials",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"0207-schema-test-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,"dummy.json"),options={...env,UAT_COMPAT_TOKEN_FILE:file};
  writeFileSync(file,JSON.stringify(credentials),{mode:0o600});
  let state=access,restarts=0,writes=0,failOwner=true,cleaned=0;
  const calls=[];
  const fake={
    pause:async()=>{},
    fetchHealth:async()=>({ok:true,json:async()=>({data:{gitSha:env.UAT_EXPECTED_CANDIDATE,ktxRuntime:{ready:true}}})}),
    executeFile:(bin,args,opts)=>{
      calls.push(args);
      assert.equal(bin,"docker");
      const prefix=deploymentOptions(options);
      assert.deepEqual(args.slice(0,prefix.length),prefix);
      const cmd=args.slice(prefix.length);
      if(cmd[0]==="ps")return "a".repeat(64);
      if(cmd[0]==="port")return "127.0.0.1:55217\n";
      if(cmd[0]==="restart"){assert.deepEqual(cmd,["restart","lucy"]);restarts++;return "";}
      assert.deepEqual(cmd.slice(0,-1),["exec","-T",...(opts.input?["--user","0"]:[]),"lucy","node","-e"]);
      if(!opts.input)return state;
      assert.ok(cmd.at(-1).includes(hash(state)));
      assert.ok(!opts.input.includes(dummy));
      const path="/data/lucy/webui/config/access.yaml",tmp=path+".test";
      let closed=false,pending;
      const fs={
        readFileSync:p=>p===0?opts.input:state,
        lstatSync:()=>({isFile:()=>true,mode:0o100644,uid:501,gid:20}),
        openSync:(p,flags,mode)=>{assert.deepEqual([p,flags,mode],[tmp,"wx",0o600]);return 9;},
        writeFileSync:(fd,text)=>{assert.equal(fd,9);pending=text;},
        fchownSync:(fd,uid,gid)=>{
          assert.deepEqual([fd,uid,gid],[9,501,20]);
          if(failOwner)throw Error("owner_failure");
        },
        fchmodSync:(fd,mode)=>assert.deepEqual([fd,mode],[9,0o644]),
        fsyncSync:fd=>assert.equal(fd,9),
        closeSync:fd=>{assert.equal(fd,9);closed=true;},
        rmSync:p=>{assert.ok(closed);assert.equal(p,tmp);cleaned++;},
        renameSync:(p,dest)=>{
          assert.ok(closed);
          assert.deepEqual([p,dest],[tmp,path]);
          state=pending;
          writes++;
        }
      };
      runInNewContext(cmd.at(-1),{require:id=>id==="node:fs"?fs:{createHash,randomUUID:()=>"test"}});
      return "";
    }
  };
  await assert.rejects(deploySchemaFixture({...options,UAT_EXPECTED_CANDIDATE:"a".repeat(40)},fake),/candidate_mismatch/);
  assert.equal(writes,0);
  await assert.rejects(deploySchemaFixture(options,fake),/owner_failure/);
  assert.equal(state,access);
  assert.equal(cleaned,1);
  assert.equal(restarts,0);
  const generated=JSON.parse(readFileSync(file,"utf8")).COMPAT_TOKEN_SCHEMA_MYSQL;
  assert.ok(generated);
  failOwner=false;
  const a=await deploySchemaFixture(options,fake),b=await deploySchemaFixture(options,fake);
  assert.equal(a.changed,true);
  assert.deepEqual(b,{...a,at:b.at,changed:false});
  assert.equal(a.fixtureDigest,schemaFixtureFingerprint);
  assert.equal(restarts,1);
  assert.equal(writes,1);
  assert.ok(existsSync(file));
  assert.equal(statSync(file).mode&0o777,0o600);
  const tokens=JSON.parse(readFileSync(file,"utf8"));
  assert.equal(tokens.COMPAT_TOKEN_READONLY,dummy);
  assert.ok(tokens.COMPAT_TOKEN_SCHEMA_MYSQL===generated);
  for(const secret of Object.values(tokens)){
    assert.ok(!JSON.stringify([a,b,calls]).includes(secret));
    assert.ok(!JSON.stringify([a,b,calls]).includes(hash(secret)));
  }
});

test("only canonical demo seed is published once, verified by its active generation",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"api0207-admin-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,"admin.json");
  writeFileSync(file,JSON.stringify({adminId:"mip_uat_admin",password:"fixture-only"}),{mode:0o600});
  const opts={...env,LUCY_0207_MIP_ADMIN_FILE:file,LUCY_0207_SEED_DIGEST:dummy};
  let applied=0,generation=1;
  const request=async(url,init)=>{
    assert.equal(init.redirect,"error");
    if(url.endsWith("/auth/login"))return new Response(null,{headers:{"set-cookie":"test=1; HttpOnly"}});
    assert.equal(init.headers.cookie,"test=1");
    if(url.endsWith("/diff"))return Response.json({data:{pendingDigest:dummy,files:[{}],baselineState:"uninitialized",baselineGeneration:0}});
    if(url.endsWith("/reindex")){
      assert.deepEqual(JSON.parse(init.body),{pendingDigest:dummy,force:true});
      applied++;
      return Response.json({data:{reindex:{ok:true},baselineState:"ready",previousGeneration:0,newGeneration:1}});
    }
    assert.ok(url.endsWith("/publish-authority"));
    return Response.json({data:applied?
      {state:"proven",detailStatus:"no_pending_change",detailBlocked:false,generation,totalPendingCount:0}:
      {state:"unavailable",detailStatus:"index_not_synced",reason:"baseline_missing",globalPendingDigest:dummy,totalPendingCount:1}});
  };
  await assert.rejects(prepareDetailIndex({...opts,LUCY_0207_SEED_DIGEST:undefined},request),/unexpected_pending_seed/);
  assert.equal(applied,0);
  assert.deepEqual(await prepareDetailIndex(opts,request),{ready:true,changed:true,generation:1});
  assert.deepEqual(await prepareDetailIndex(opts,request),{ready:true,changed:false,generation:1});
  assert.equal(applied,1);
  applied=0;generation=2;
  await assert.rejects(prepareDetailIndex(opts,request),/generation_mismatch/);
});
