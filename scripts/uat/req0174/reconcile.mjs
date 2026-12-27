// IR-02/03/04/08. Injected into the existing synthetic jobs. All row values,
// identifiers, private bytes and intermediate digests stay in the container.
// Only the negative tests invoke product code. The oracle uses raw files/SQL.
export function reconciliation(require) {
  const fs=require("node:fs"), path=require("node:path"), DB=require("better-sqlite3");
  const root="/data/lucy", bundle="/backup/recovery", ui=".ktx-ui/";
  const instance=ui+"semantic-instance-id", serving=ui+"field-exposure/serving-generation.json";
  const baseline=ui+"publish-workbench/baseline.json", sample="config/semantic-layer/sqlite-demo/ir_sales.yaml";
  const material=".ktx/secrets/ir-material-password", stateFile=ui+"recovery-admission/state.json";
  const security=ui+"security.sqlite", audit=ui+"audit.sqlite", access=".lucy-access/access.sqlite";
  const evalDb=ui+"eval/runs.sqlite", admins="webui/config/admins.yaml", legacy="webui/config/access.yaml";
  const digest=x=>require("node:crypto").createHash("sha256").update(x).digest("hex");
  const need=(ok,why)=>{if(!ok)throw Error("ir_"+why);};
  const stable=x=>Array.isArray(x)?"["+x.map(stable).join(",")+"]":x&&typeof x==="object"
    ?"{"+Object.keys(x).sort().map(k=>JSON.stringify(k)+":"+stable(x[k])).join(",")+"}":JSON.stringify(x);
  const same=(a,b,why)=>need(stable(a)===stable(b),why);
  const bytes=(dir,file)=>fs.readFileSync(path.join(dir,file));
  const json=(dir,file)=>JSON.parse(bytes(dir,file));
  const exists=(dir,file)=>fs.existsSync(path.join(dir,file));
  const file=(dir,name)=>{
    const info=fs.lstatSync(path.join(dir,name));
    need(info.isFile()&&info.nlink===1,"file_type");
    if(dir===bundle)need((info.mode&0o777)===0o600,"file_mode");
    return digest(bytes(dir,name));
  };
  function database(dir,rel,scan){
    const db=new DB(path.join(dir,rel),{readonly:true,fileMustExist:true});
    try {
      need(db.pragma("quick_check",{simple:true})==="ok","database");
      return db.transaction(()=>scan(db))();
    } finally {db.close();}
  }
  function publication(dir){
    const b=json(dir,baseline), g=json(dir,serving);
    need(b.generation>0&&b.releaseId&&/^[a-zA-Z0-9_-]+$/.test(b.attemptId),"publication");
    const a=json(dir,ui+"publish-workbench/attempts/"+b.attemptId+".json");
    need(a.consumedDigest&&g.generationId==="gen-"+b.releaseId&&g.admissionMode==="OPEN"&&
      g.upstreamExecutionGenerationId===g.generationId,"generation");
    return {generation:b.generation,execution:g.generationId,digest:a.consumedDigest};
  }
  function inventory(dir){
    const out={};
    function add(name){
      if(!exists(dir,name))return;
      const info=fs.lstatSync(path.join(dir,name));
      if(info.isDirectory()){
        if(dir===bundle)need((info.mode&0o777)===0o700,"dir_mode");
        for(const child of fs.readdirSync(path.join(dir,name)))add(name+"/"+child);
      }else out[name]=file(dir,name);
    }
    for(const name of [admins,legacy,"ktx.yaml","webui/config/branding.yaml","webui/config/branding",
      ".ktx/secrets",".lucy/hive-secrets",instance,
      ...["wiki","skills","evals","caliber-bindings","semantic-layer","metrics","semantic-tasks"].map(x=>"config/"+x),
      ...["publish-workbench","semantic-release-snapshots","field-exposure","semantic-recovery-journals",
        "access-recovery.json","access-write-recovery.json","semantic-idempotency.json","semantic-execution-stale.json",
        "semantic-asset-releases.json","semantic-release-snapshot-leases.json","audit-cold/query-artifacts",
        "eval/monitor-config.json","eval/runs"].map(x=>ui+x)])add(name);
    for(const name of [admins,"ktx.yaml",sample,material,baseline,serving])need(out[name],"required_file");
    return out;
  }
  function snapshot(dir,wal,limits){
    const files=inventory(dir);
    const tables={},counts={},marks={};
    const scan=(rel,names)=>database(dir,rel,db=>{
      for(const name of names){
        const quoted='"'+name.replaceAll('"','""')+'"';
        const key=rel+":"+name;
        const serial={security_events:"seq",config_change_log:"id",access_log:"id"}[name];
        if(serial)marks[name]=limits?.[name]??db.prepare("SELECT coalesce(max("+serial+"),0) FROM "+quoted).pluck().get();
        const q="SELECT * FROM "+quoted+(serial?" WHERE "+serial+"<=?":"");
        const rows=db.prepare(q).all(...(serial?[marks[name]]:[]));
        tables[key]=digest(rows.map(row=>digest(stable(row))).sort().join(","));
        counts[name]=rows.length;
      }
      if(rel===security){
        need(db.prepare("SELECT state FROM bootstrap_state WHERE id=1").pluck().get()==="consumed","bootstrap");
        return db.prepare("SELECT session_epoch FROM admin_account_state ORDER BY account_uid").pluck().all();
      }
      if(rel===audit){
        const budget=db.prepare("SELECT calls,generation,busy_ms FROM question_budget_state WHERE scope_key='ir-budget'").get();
        same(budget,{calls:4,generation:7,busy_ms:37},"budget_sentinel");
        need(db.prepare("SELECT 1 FROM question_budget_idempotency WHERE scope_key='ir-budget' AND idempotency_key='ir-once'").get(),"budget_key");
      }
      if(rel===access)return db.prepare("SELECT policy_rev FROM authority_metadata WHERE singleton=1").pluck().get();
    });
    const epochs=scan(security,["security_events","role_id_tombstones"]);
    scan(audit,["access_log","config_change_log","question_budget_state","question_budget_idempotency"]);
    const evalTables=database(dir,evalDb,db=>db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").pluck().all());
    scan(evalDb,evalTables);
    need(wal===exists(dir,access)&&!!(wal||files[legacy]),"access_mode");
    const policy=wal?scan(access,["authority_metadata","agents","roles","tokens","row_policy_templates","revocation_guards"]):0;
    const duty=require("yaml").parse(bytes(dir,admins).toString()).duty_policy?.generation??0;
    return {files,epochs,counts,marks,tables,policy,duty,publication:publication(dir)};
  }
  function verifyCapture(before,wal,receipt){
    const {integrity_digest,...m}=json(bundle,"manifest.json");
    need(m.complete&&m.schema_version===1&&receipt.point===m.recovery_point_id&&receipt.task===m.task_id&&
      receipt.digest===integrity_digest&&digest(stable(m))===integrity_digest,"manifest");
    const dbs=[security,audit,evalDb,...(wal?[access]:[])].sort();
    same(m.databases.map(d=>d.path).sort(),dbs,"database_inventory");
    const excluded=[ui+"webui-session-secret",ui+"detail-fetch.sqlite",".ktx/db.sqlite","runtime/**",
      ui+"recovery-task-ledger.jsonl",ui+"recovery-coordinator.sqlite",ui+"recovery-admission/**",
      ui+"ktx-internal-token",ui+"rejection-fingerprint.key"];
    for(const excludedName of excluded)need(m.excluded.includes(excludedName)&&!exists(bundle,excludedName.replace("/**","")),"excluded");
    need((fs.statSync(bundle).mode&0o777)===0o700,"bundle_mode");
    file(bundle,"manifest.json");
    for(const item of m.files){
      need(!item.path.startsWith("/")&&!item.path.split("/").includes(".."),"path");
      need(file(bundle,item.path)===item.sha256&&bytes(bundle,item.path).length===item.size,"file_digest");
    }
    const after=snapshot(bundle,wal,before.marks);
    // First capture may establish the logical id. Bind that file independently.
    before.files[instance]??=file(root,instance);
    same(before,after,"before_capture");
    same(m.files.map(x=>x.path).sort(),[...Object.keys(before.files),...dbs].sort(),"file_inventory");
    need(bytes(bundle,instance).toString().trim()===m.logical_instance_id&&m.authority.policy_revision===after.policy&&
      m.authority.duty_generation===after.duty&&m.authority.mode===(wal?"wal":"legacy"),"authority");
    need(after.counts.access_log>0&&after.counts.security_events>0,"audit_history");
    return {files:m.files.length,databases:dbs.length,excluded:excluded.length,privateMaterial:true,
      tables:Object.keys(after.tables).length,budgetRows:after.counts.question_budget_state,
      auditRows:after.counts.access_log,securityRows:after.counts.security_events,configRows:after.counts.config_change_log,
      publicationGeneration:after.publication.generation,policyRevision:after.policy,dutyGeneration:after.duty,
      manifestVerified:true,beforeMatches:true,externalReferences:Object.keys(m.external_references).length};
  }
  function restored(){
    const m=json(bundle,"manifest.json"),wal=m.authority.mode==="wal";
    const original=snapshot(bundle,wal),target=snapshot(root,wal);
    const epoch=original.epochs.map(n=>n+1);
    need(epoch.length>0&&target.epochs.every((n,i)=>n>=epoch[i])&&target.epochs.length===epoch.length,"session_epoch");
    same({...original,epochs:target.epochs},target,"restored_history");
    const s=json(root,stateFile);
    need(s.point===m.recovery_point_id&&s.task===m.task_id&&s.instance===m.logical_instance_id,"restore_binding");
    need(file(root,ui+"webui-session-secret")!==file("/current",ui+"webui-session-secret"),"rotation");
    const revoked=database(root,security,db=>db.prepare("SELECT COUNT(*) FROM admin_sessions WHERE revoked_at IS NOT NULL").pluck().get());
    need(revoked>0&&revoked===database(bundle,security,db=>db.prepare("SELECT COUNT(*) FROM admin_sessions").pluck().get()),"session_denial");
    const archived=database(root,audit,db=>{
      const row=db.prepare("SELECT * FROM recovery_epochs ORDER BY restore_epoch DESC LIMIT 1").get();
      need(row.restore_epoch===s.restoreEpoch&&row.point===s.point&&row.instance_binding===[s.instance,s.restoreEpoch,s.point].join(":"),"restore_epoch");
      let n=0;
      for(const name of ["ops_operations","ops_targets","ops_plans","shared_operations"]){
        if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE name=?").get(name))continue;
        need(db.prepare("SELECT COUNT(*) FROM "+name).pluck().get()===0,"operations_reset");
        const history="restored_"+row.restore_epoch+"_"+name;
        const hash=(conn,table)=>digest(conn.prepare("SELECT * FROM "+table).all().map(x=>stable(x)).sort().join("\n"));
        same(database(bundle,audit,src=>hash(src,name)),hash(db,history),"operations_archive");n++;
      }
      return n;
    });
    for(const item of m.files){
      const info=fs.lstatSync(path.join(root,item.path));
      need(info.nlink===1&&info.isFile()&&(info.mode&0o777)===0o600,"target_private");
    }
    return {verifiedFiles:m.files.length,verifiedTables:Object.keys(target.tables).length,
      restoreEpoch:s.restoreEpoch,archived,revokedSessions:revoked,secretRotated:true,bootstrapConsumed:true};
  }
  function execution(){
    const p=publication(root),s=json(root,stateFile);
    need(s.phase==="verified"&&s.generation===p.execution&&s.executionDigest===p.digest,"adopted");
    const mirror=sample.replace("config/","runtime/");
    need(bytes(root,sample).equals(bytes(root,mirror)),"mirror");
    return {adopted:true,generation:p.generation,mirror:true};
  }
  return {before:wal=>snapshot(root,wal),verifyCapture,restored,execution};
}

// Scratch destinations are never booted. The candidate archive, checkpoint
// and source are read-only mounts of the existing restore job.
export async function negativeControls(require,stale) {
  const fs=require("node:fs"),path=require("node:path"),DB=require("better-sqlite3");
  const {restoreToIndependentVolume}=await import("./server/recovery/consistent-recovery.ts");
  const tmp=fs.mkdtempSync("/tmp/ir-check-");
  const original="/backup/recovery",checkpoint="/checkpoint/old.json",current="/current";
  const target=path.join(tmp,"target");
  const restore=(bundleDir,currentAuthorityRoot,baselinePath)=>restoreToIndependentVolume({
    bundleDir,currentAuthorityRoot,targetProjectRoot:target,baselinePath
  });
  try {
    if(stale){
      const result=await restore(original,current,checkpoint);
      if(result.status!=="isolated")throw Error("ir_stale_release");
      const read=(dir,rel)=>{
        const db=new DB(path.join(dir,rel),{readonly:true,fileMustExist:true});
        try {
          const hashes=db.prepare("SELECT token_hash FROM revoked_tokens ORDER BY token_hash").pluck().all();
          if(rel.startsWith(".lucy-access")){
            if(dir===current&&db.prepare("SELECT enabled FROM agents WHERE agent_id='ir_departed'").pluck().get()!==0)throw Error("ir_disable");
            if(dir===current&&db.prepare("SELECT policy_rev FROM authority_metadata").pluck().get()<=
                JSON.parse(fs.readFileSync(checkpoint)).authority.policy_revision)throw Error("ir_revision");
          }
          return hashes;
        } finally {db.close();}
      };
      const wal=fs.existsSync(path.join(current,".lucy-access/access.sqlite"));
      if(!wal){
        const users=require("yaml").parse(fs.readFileSync(current+"/webui/config/access.yaml","utf8")).users;
        if(users.find(u=>u.id==="ir_departed")?.enabled!==false)throw Error("ir_disable");
      }
      let added=0;
      for(const rel of [".ktx-ui/audit.sqlite",...(wal?[".lucy-access/access.sqlite"]:[])]){
        const old=read(original,rel),live=read(current,rel),restored=read(target,rel);
        if(!live.every(hash=>restored.includes(hash)))throw Error("ir_denials");
        added+=live.filter(hash=>!old.includes(hash)).length;
      }
      if(!added)throw Error("ir_missing_revocation");
      return {stalePairIsolated:true,disabled:true,newDenialsRetained:added,revisionAdvanced:wal||undefined};
    }
    const wrong=tmp+"/wrong";
    fs.mkdirSync(wrong+"/.ktx-ui",{recursive:true,mode:0o700});
    fs.writeFileSync(wrong+"/.ktx-ui/semantic-instance-id","not-the-source",{mode:0o600});
    const rejected={};
    for(const [label,name] of [["corrupted","ktx.yaml"],["missing","webui/config/admins.yaml"],
      ["privateMissing",".ktx/secrets/ir-material-password"],["wrongInstance",null]]){
      const copy=tmp+"/copy";
      if(name){
        fs.cpSync(original,copy,{recursive:true});
        if(label==="corrupted")fs.appendFileSync(copy+"/"+name,"\n# changed");
        else fs.unlinkSync(copy+"/"+name);
      }
      try {await restore(name?copy:original,name?current:wrong,checkpoint);}
      catch(error) {rejected[label]=error.code;}
      const expected=name?"RECOVERY_BUNDLE_INTEGRITY_FAILED":"RECOVERY_RESTORE_FAILED";
      if(rejected[label]!==expected||fs.existsSync(target))throw Error("ir_negative_"+label);
      if(name)fs.rmSync(copy,{recursive:true});
    }
    return {...rejected,noTargetCreated:true};
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}

// Only the synthetic pending target is changed, and the original record is
// restored before any legal business probe. No source or archive write access.
export function rejectStaleExecution(require) {
  const fs=require("node:fs"),cp=require("node:child_process");
  const ui="/data/lucy/.ktx-ui/",file=ui+"field-exposure/serving-generation.json";
  const state=()=>JSON.parse(fs.readFileSync(ui+"recovery-admission/state.json"));
  if(state().phase!=="pending_execution")throw Error("ir_phase");
  const original=fs.readFileSync(file);
  try{
    fs.writeFileSync(file,JSON.stringify({...JSON.parse(original),upstreamExecutionGenerationId:"gen-old-ir"}));
    const probe=cp.spawnSync(process.execPath,["--import","tsx","server/recovery/cli.ts","verify",
      "--target","/data/lucy","--current","/current"],{encoding:"utf8",timeout:30000});
    if(probe.status!==1||!probe.stderr.includes("RECOVERY_NOT_CONFIRMED")||state().phase!=="pending_execution"){
      throw Error("ir_stale_execution");
    }
  } finally {fs.writeFileSync(file,original);}
  return {priorGenerationRejected:true,phase:state().phase};
}
