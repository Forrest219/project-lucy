// Sequential, local-only IR-06 exercise. Faults terminate only this invocation
// of the CLI in a fresh synthetic fixture. There are no product fault flags.
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createRequire, syncBuiltinESMExports } from "node:module";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const require = createRequire(new URL("../../../webui/package.json",import.meta.url));
const Database = require("better-sqlite3");
const mode = process.argv[2];
const root = process.env.IR06_ROOT;
assert(root && path.dirname(root)===path.resolve(os.tmpdir()) && /^lucy-ir06-[a-zA-Z0-9]+$/.test(path.basename(root)));
assert((await fs.lstat(root)).isDirectory());
for (const name of Object.keys(process.env)) {
  if (/^(LUCY_|KTX_)/.test(name)) delete process.env[name];
}
const source = path.join(root,"source");
const partial = path.join(root,"partial"), bundle = path.join(root,"bundle");
const oldTarget = path.join(root,"interrupted"), target = path.join(root,"target");
const state = ".ktx-ui/recovery-admission/state.json";
const baseline = path.join(root,"trusted","baseline.json");
const task = "ir06";
const file = (...parts)=>path.join(source,...parts);
const audit = file(".ktx-ui/audit.sqlite");
const database = (filename,sql)=>{
  const db = new Database(filename);
  try { db.exec(sql); } finally { db.close(); }
};
if(mode==="prepare"){
  assert.equal((await fs.readdir(root)).length,0);
  for(const dir of [".ktx-ui/eval","config/wiki","webui/config"])
    await fs.mkdir(file(dir),{recursive:true,mode:0o700});
  const { openSecurityStore } = await import("../../../webui/server/security/store.ts");
  const opened = openSecurityStore(source);
  assert(opened.ok);
  try{
    opened.value.upsertAccount({accountUid:"ir06",displayId:"ir06"});
    assert(opened.value.consumeBootstrap("ir06").ok);
  }finally{opened.value.close();}
  database(audit,"CREATE TABLE revoked_tokens(token_hash TEXT PRIMARY KEY,revoked_at TEXT,reason TEXT)");
  database(file(".ktx-ui/eval/runs.sqlite"),"CREATE TABLE sample(id INTEGER)");
  await fs.writeFile(file("ktx.yaml"),"connections: {}\n");
  await fs.writeFile(file("webui/config/access.yaml"),"roles: {}\nusers: []\n");
  await fs.writeFile(file("webui/config/admins.yaml"),"admins: []\n");
  await fs.writeFile(file("config/wiki/sample.md"),"# Controlled fixture\n");
  await fs.writeFile(path.join(root,".prepared"),"ir06");
  process.exit(0);
}
assert.equal(await fs.readFile(path.join(root,".prepared"),"utf8"),"ir06");
if(mode==="revoke"){
  database(audit,"INSERT INTO revoked_tokens VALUES ('"+randomUUID()+"','now','fixture')");
  process.exit(0);
}
if(mode==="observe"){
  const events = (await fs.readFile(path.join(root,"events"),"utf8")).trim().split("\n").map(row=>JSON.parse(row));
  const [partialState,rejectPartial,point,duplicate,replayed,checkpoint,claimed,rejectTarget,
    pending,repeated,isolated,stale,verify] = events;
  assert.equal(events.length,13);
  assert.equal(partialState.phase,"capture_intent");
  assert.equal(rejectPartial.code,"RECOVERY_OUTPUT_NOT_EMPTY");
  assert.equal(point.phase,"capture_completed");
  assert.notEqual(point.point,partialState.point);
  assert.equal(duplicate.code,"RECOVERY_OUTPUT_NOT_EMPTY");
  assert.equal(point.digest,replayed.digest);
  assert.equal(checkpoint.checkpoint,"exported");
  assert.equal(claimed.phase,"restoring");
  assert.equal(claimed.ownerConfirmed,false);
  assert.equal(rejectTarget.code,"RECOVERY_TARGET_NOT_EMPTY");
  assert.equal(pending.phase,"pending_execution");
  assert.equal(repeated.security,"restored");
  assert.equal(isolated.phase,"isolated");
  assert.equal(stale.security,"isolated");
  assert.equal(stale.reason,"authority_changed");
  assert.equal(verify.code,"RECOVERY_NOT_CONFIRMED");
  for(const r of [point,replayed,claimed,pending,repeated,isolated,stale]){
    assert.equal(r.task,task);assert.equal(r.point,point.point);
  }
  for(const f of [path.join(partial,"manifest.json"),path.join(root,"alternate"),
    path.join(oldTarget,".ktx-ui/semantic-instance-id")]){
    await assert.rejects(fs.access(f),{code:"ENOENT"});
  }
  assert.equal(await fs.readFile(path.join(partial,"config/wiki/sample.md"),"utf8"),"# Controlled fixture\n");
  const readOne=(file,sql)=>{
    const db=new Database(file,{readonly:true,fileMustExist:true});
    try{return db.prepare(sql).pluck().get();}finally{db.close();}
  };
  assert.equal(readOne(path.join(target,".ktx-ui/audit.sqlite"),"SELECT COUNT(*) FROM recovery_epochs"),1);
  assert.equal(readOne(file(".ktx-ui/recovery-coordinator.sqlite"),"SELECT COUNT(*) FROM freeze"),0);
  const rows=(await fs.readFile(file(".ktx-ui/recovery-task-ledger.jsonl"),"utf8")).trim().split("\n").map(s=>JSON.parse(s));
  assert.deepEqual(rows.map(r=>r.action),["capture_intent","capture_intent","capture_completed"]);
  console.log(JSON.stringify({result:"PASS",task,point:point.point,crashCuts:4,capture:point.phase,alternate:duplicate.code,
    partial:partialState.phase,claimed:claimed.phase,overwrite:rejectTarget.code,first:pending.phase,
    afterRevocation:isolated.phase,replayed:stale.security,verify:verify.code,epochs:1,freezeRows:0}));
  process.exit(0);
}
if(mode==="cleanup"){
  await fs.rm(root,{recursive:true});
  process.exit(0);
}
const capture = dir=>["capture","--source",source,"--bundle",dir,"--task",task,"--offline","--timeout","2000"];
const restore = dir=>["restore","--bundle",bundle,"--target",dir,"--current",source,"--baseline",baseline];
const commands={
  "interrupt-copy":capture(partial),"retry-partial":capture(partial),
  status:["status","--source",source,"--task",task],"interrupt-publish":capture(bundle),
  duplicate:capture(path.join(root,"alternate")),replay:capture(bundle),
  checkpoint:["checkpoint","--source",source,"--baseline",baseline],
  "interrupt-install":restore(oldTarget),"retry-install":restore(oldTarget),
  claimed:["status","--target",oldTarget],"interrupt-reply":restore(target),lookup:["status","--target",target],
  repeated:restore(target),verify:["verify","--target",target,"--current",source]
};
assert(Object.hasOwn(commands,mode));
const copy=fs.copyFile,rename=fs.rename;
if(mode==="interrupt-copy")fs.copyFile=async(...args)=>{
  await copy(...args);
  if(args[1]===path.join(partial,"config/wiki/sample.md"))process.exit(74);
};
if(mode.startsWith("interrupt-"))fs.rename=async(...args)=>{
  await rename(...args);
  if(mode==="interrupt-publish"&&args[1]===path.join(bundle,"manifest.json"))process.exit(74);
  if(mode==="interrupt-install"&&args[1]===path.join(oldTarget,state))process.exit(74);
  if(mode==="interrupt-reply"&&args[1]===path.join(target,state)&&
      JSON.parse(await fs.readFile(args[1],"utf8")).phase==="pending_execution")process.exit(74);
};
syncBuiltinESMExports();
process.argv=[process.execPath,"cli.ts",...commands[mode]];
await import("../../../webui/server/recovery/cli.ts");
