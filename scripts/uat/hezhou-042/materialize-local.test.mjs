import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { makeLocalMaterializationPlan, buildHiveDdl, assertOwnedRuntime, applyLocalMaterialization, makeTopologyReboundLedger } from './materialize-local.mjs';
import { REPO } from './prepare.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const OWNER = 'hezhou-042-site-v2';
const composeFile = 'deploy/compose/docker-compose.hezhou-042-site-v2.yml';
const selected = JSON.parse(fs.readFileSync(path.join(REPO,'docs/qa/uat/suites/hive-partition-upgrade/runs/2026-12-12-v042-three-batch/evidence/final-config-binding.json'))).importReceipt.selectedSources;
const unknown = new Set(['admin_vip-1','finance','marketingapi']);
const save = (p, value) => fs.writeFileSync(p, JSON.stringify(value,null,2)+'\n');
const canonical = value => JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
const fingerprint = plan => {const {planFingerprint,...rest}=plan;plan.planFingerprint=sha(canonical(rest));return plan;};

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'h42-materialize-')); t.after(() => fs.rmSync(root,{recursive:true,force:true}));
  const assetsDir = path.join(root,'assets'), fixtureRoot = path.join(root,'fixture'); fs.mkdirSync(assetsDir); fs.mkdirSync(path.join(fixtureRoot,'config'),{recursive:true});
  for (const name of ['core-site.xml','hdfs-site.xml','hive-site.xml','hdfs-entrypoint.sh','hs2-entrypoint.sh','swapon','log4j.properties']) fs.writeFileSync(path.join(fixtureRoot,'config',name),'synthetic test config');
  const sources = selected.map(s => {
    const hive = ['hive-1','hive-jd'].includes(s.connection), known = !unknown.has(s.connection);
    return { connectionId:s.connection,sourceName:s.name,physicalTable:`${s.schema}.${s.name}`,status:known?'verified':'unknown',ddlSha256:known?'a'.repeat(64):null,
      format:hive?(s.name==='ods_ad_contract_daily_income'?'text':'orc'):null, originalDefaultDatabase:s.connection==='hive-1'?'hive.dw':s.connection==='hive-jd'?'hive_jd.app':s.schema,
      columns:known?[{name:'id',type:'bigint',nullable:true,ordinal:1},...(hive?[{name:'dt',type:'string',nullable:true,ordinal:2}]:[])]:[],partitionKeys:hive?['dt']:[] };
  });
  const fixturePlan=path.join(root,'plan.json');save(fixturePlan,{profile:'site-v2-nonempty',sources});
  const planSha256=sha(fs.readFileSync(fixturePlan)), marker={owner:'hezhou-042-synthetic-v2',planSha256,generatorSha256:'b'.repeat(64)};
  save(path.join(assetsDir,'.hezhou-042-fixture-owner.json'),marker);
  const assets={...marker,profile:'site-v2-nonempty',syntheticRows:14,sources:[],blocked:[]};
  for(const source of sources){
    const key=source.connectionId+'/'+source.sourceName;
    if(source.status!=='verified'){assets.blocked.push({source:key,reason:'exact_source_ddl_required'});continue;}
    const hive=source.partitionKeys.length>0, file=key+(hive?'/dt=2026-11-03/seed.'+(source.format==='text'?'txt':'orc'):'/synthetic-insert.sql');
    const content=Buffer.from('synthetic file, not a claimed valid ORC');fs.mkdirSync(path.dirname(path.join(assetsDir,file)),{recursive:true});fs.writeFileSync(path.join(assetsDir,file),content);
    assets.sources.push({connectionId:source.connectionId,sourceName:source.sourceName,physicalTable:source.physicalTable,originalDefaultDatabase:source.originalDefaultDatabase,structure:source,
      serializationQualification:source.format==='text'?'NOT_VERIFIED':hive?'LOCAL_COLUMNAR_READBACK_ONLY':'DDL_KEY_REVIEW_REQUIRED',syntheticRows:1,
      files:[{path:file,partitionValues:hive?{dt:'2026-11-03'}:{},rows:1,bytes:content.length,sha256:sha(content)}]});
  }
  save(path.join(assetsDir,'assets.json'),assets);
  return {root,assetsDir,fixtureRoot,fixturePlan,assets,make:()=>makeLocalMaterializationPlan({assetsDir,fixtureRoot,fixturePlan,project:'lucy-h42-test',composeFile})};
}

function ownedRuntime(plan) {
  const storage={hdfs:['hdfs-data','/hdfs'],hms:['metastore','/metastore'],fe:['fe-meta','/opt/apache-doris/fe/doris-meta'],be:['be-data','/opt/apache-doris/be/storage'],hs2:null};
  const containers=Object.entries(storage).map(([service,entry])=>({State:{Running:true},Config:{Labels:{'com.docker.compose.service':service,'com.docker.compose.project':plan.project,'io.lucy.fixture.owner':OWNER}},Mounts:[
    ...(entry?[{Type:'volume',Name:`${plan.project}_${entry[0]}`,Destination:entry[1],RW:true}]:[]),
    ...(['hdfs','hms','hs2'].includes(service)?[{Type:'bind',Source:plan.fixtureConfig.directory,Destination:'/fixture-conf',RW:false}]:[])]}));
  const volumes=Object.values(storage).filter(Boolean).map(entry=>({Name:`${plan.project}_${entry[0]}`,Labels:{'com.docker.compose.project':plan.project,'io.lucy.fixture.owner':OWNER}}));
  return {containers,volumes};
}

test('plans eleven known ORC sources without lowering six independent qualifications',t=>{
  const f=fixture(t),plan=f.make();assert.equal(plan.sources.length,11);assert.equal(plan.blocked.length,6);assert.equal(plan.syntheticRows,11);
  assert.equal(plan.sourceDefaults['hive-1'],'hive.dw');assert.equal(plan.sourceDefaults['hive-jd'],'hive_jd.app');
  assert.deepEqual(plan.defaultSchemas.map(s=>[s.connectionId,s.catalog,s.schema]),[['hive-1','hive','dw'],['hive-jd','hive_jd','app']]);
  assert.equal(plan.defaultSchemas[0].statement,'CREATE DATABASE IF NOT EXISTS `dw`;');
  assert.deepEqual(new Set(plan.sources.map(s=>s.catalog)),new Set(['hive','hive_jd']));
  assert.match(plan.sources[0].ddl.create,/STORED AS ORC/);assert.equal(f.make().planFingerprint,plan.planFingerprint);
  assert.equal(fs.readdirSync(f.root).length,3); // plan generation never materializes databases or writes a ledger.
});

test('a coherently rehashed plan cannot replace the original cross-schema default',t=>{
  const f=fixture(t),plan=JSON.parse(fs.readFileSync(f.fixturePlan));
  for(const s of plan.sources)if(s.connectionId==='hive-1')s.originalDefaultDatabase='hive.dm';
  save(f.fixturePlan,plan);const newSha=sha(fs.readFileSync(f.fixturePlan));
  const markerFile=path.join(f.assetsDir,'.hezhou-042-fixture-owner.json'),marker=JSON.parse(fs.readFileSync(markerFile));marker.planSha256=newSha;save(markerFile,marker);
  f.assets.planSha256=newSha;
  for(const s of f.assets.sources)if(s.connectionId==='hive-1'){s.originalDefaultDatabase='hive.dm';s.structure.originalDefaultDatabase='hive.dm';}
  save(path.join(f.assetsDir,'assets.json'),f.assets);assert.throws(f.make,/Frozen connection default database/);
});

test('changed bytes and path traversal fail before an apply can be planned',t=>{
  const f=fixture(t),first=f.assets.sources[0].files[0];fs.appendFileSync(path.join(f.assetsDir,first.path),'changed');
  assert.throws(f.make,/bytes\/count changed/);
  first.path='../../outside.orc';save(path.join(f.assetsDir,'assets.json'),f.assets);assert.throws(f.make,/escapes owned/);
});

test('source identity omission, duplicates and changed physical contracts cannot be promoted',t=>{
  const f=fixture(t);f.assets.blocked[0].source='hive-1/forged';save(path.join(f.assetsDir,'assets.json'),f.assets);assert.throws(f.make,/inventory/);
  f.assets.blocked[0].source='admin_vip-1/tj_app_vip_ac';f.assets.sources[0].structure.columns[0].type='double';save(path.join(f.assetsDir,'assets.json'),f.assets);assert.throws(f.make,/physical contract/);
});

test('asset and configuration symlinks are rejected',t=>{
  const f=fixture(t),file=path.join(f.assetsDir,f.assets.sources[0].files[0].path);fs.renameSync(file,file+'.original');fs.symlinkSync(file+'.original',file);
  assert.throws(f.make,/symlinks/);fs.unlinkSync(file);fs.renameSync(file+'.original',file);
  const conf=path.join(f.fixtureRoot,'config/core-site.xml');fs.renameSync(conf,conf+'.original');fs.symlinkSync(conf+'.original',conf);assert.throws(f.make,/symlinks/);
});

test('Hive DDL quotes reserved fields and preserves exact partition order and types',()=>{
  const s={physicalTable:'ods.example',structure:{columns:[{name:'update',type:'string',nullable:true},{name:'amount',type:'decimal(18,4)',nullable:true},{name:'dt',type:'date',nullable:true}],partitionKeys:['dt']},files:[{partitionValues:{dt:'2026-11-03'}}]};
  const ddl=buildHiveDdl(s,'/fixtures/hezhou-042-site-v2/live/hive-1/example','a'.repeat(64));assert.match(ddl.create,/`update` string/);assert.match(ddl.create,/`amount` decimal\(18,4\)/);assert.match(ddl.create,/PARTITIONED BY \(`dt` date\)/);assert.match(ddl.partitions[0],/`dt`='2026-11-03'/);
  const destination='/fixtures/hezhou-042-site-v2/live/hive-1/example';
  s.structure.columns[0].type='string); DROP DATABASE x;';assert.throws(()=>buildHiveDdl(s,destination,'a'.repeat(64)),/physical type/);
  s.structure.columns[0].type='string';s.structure.columns[0].nullable=false;assert.throws(()=>buildHiveDdl(s,destination,'a'.repeat(64)),/nullable/);
  s.structure.columns[0].nullable=true;assert.throws(()=>buildHiveDdl(s,destination+"'; DROP DATABASE x;",'a'.repeat(64)),/Unsafe owned/);
});

test('ownership gate accepts only actual project storage and readonly reviewed configuration',t=>{
  const plan=fixture(t).make(),r=ownedRuntime(plan);assert.equal(assertOwnedRuntime(plan,r.containers,r.volumes),true);
  r.containers[0].Mounts[0].Name='hdfs-data';assert.throws(()=>assertOwnedRuntime(plan,r.containers,r.volumes),/baseline/);
  r.containers[0].Mounts[0].Name=`${plan.project}_hdfs-data`;r.containers[0].Mounts[1].RW=true;assert.throws(()=>assertOwnedRuntime(plan,r.containers,r.volumes),/writable/);
  r.containers[0].Mounts[1].RW=false;r.containers[0].Mounts.push({Type:'volume',Name:'doris-fe-meta',Destination:'/unexpected',RW:true});assert.throws(()=>assertOwnedRuntime(plan,r.containers,r.volumes),/unexpected/);
});

test('wrong project and changed reviewed plan refuse before Docker or host ledger writes',async t=>{
  const f=fixture(t),plan=f.make(),ledgerFile=path.join(f.root,'ledger.json');
  await assert.rejects(applyLocalMaterialization(plan,{ledgerFile,confirmProject:'lucy-orc-uat',reviewedPlan:plan}),/unchanged reviewed plan/);
  await assert.rejects(applyLocalMaterialization(plan,{ledgerFile,confirmProject:plan.project,reviewedPlan:{planFingerprint:'changed'}}),/unchanged reviewed plan/);
  assert.equal(fs.existsSync(ledgerFile),false);
});

test('ledger symlinks are refused before reading their target or consulting Docker',async t=>{
  const f=fixture(t),plan=f.make(),ledgerFile=path.join(f.root,'ledger.json');
  const python=path.join(f.root,'venv-python');fs.symlinkSync(process.execPath,python);
  fs.symlinkSync(path.join(f.root,'missing-foreign-file'),ledgerFile);
  await assert.rejects(applyLocalMaterialization(plan,{ledgerFile,confirmProject:plan.project,reviewedPlan:plan,python}),/Ledger symlink/);
  assert.equal(fs.existsSync(path.join(f.root,'missing-foreign-file')),false);
});

function rebindFixture(t){
  const nextPlan=fixture(t).make(),nextComposeBytes=fs.readFileSync(path.join(REPO,composeFile));
  const priorComposeBytes=Buffer.from(nextComposeBytes.toString().replace('    name: ${COMPOSE_PROJECT_NAME}-lab\n',''));
  const previousPlan=structuredClone(nextPlan);previousPlan.composeSha256=sha(priorComposeBytes);previousPlan.codeFingerprints[0].sha256='c'.repeat(64);fingerprint(previousPlan);
  const source=previousPlan.sources[0],key=source.connectionId+'/'+source.sourceName;
  const prior={owner:OWNER,project:nextPlan.project,planFingerprint:previousPlan.planFingerprint,status:'IN_PROGRESS',
    routes:{stale:true},actualContainers:[{stale:true}],knownSourcesComplete:true,
    sources:{[key]:{status:'VERIFIED',rowsExpected:source.syntheticRows,rowsObserved:source.syntheticRows,createdByThisPlan:true,createSha256:sha(source.ddl.create),fileHashesVerified:true,verifiedAt:'historical'}}};
  return {previousPlan,prior,key,args:{priorLedgerBytes:Buffer.from(JSON.stringify(prior)),priorReviewBytes:Buffer.from(JSON.stringify(previousPlan)),priorComposeBytes,nextPlan,nextComposeBytes,reason:'UT Java HMS reverse hostname underscore recovery'}};
}

test('topology-only rebind preserves old bytes and creation intent while resetting every runtime verdict',t=>{
  const f=rebindFixture(t),oldSha=sha(f.args.priorLedgerBytes),rebound=makeTopologyReboundLedger(f.args);
  assert.equal(rebound.status,'REBIND_RECHECK_REQUIRED');assert.equal(rebound.migration.priorLedgerSha256,oldSha);assert.equal(sha(f.args.priorLedgerBytes),oldSha);
  assert.equal(rebound.migration.inheritedRuntimeVerdicts,false);assert.equal(Object.keys(rebound.sources).length,11);
  assert.equal(rebound.sources[f.key].createdByThisPlan,true);assert.equal(rebound.sources[f.key].createSha256,f.prior.sources[f.key].createSha256);
  assert.ok(Object.values(rebound.sources).every(s=>s.status==='RECHECK_REQUIRED'&&!Object.hasOwn(s,'rowsObserved')&&!Object.hasOwn(s,'verifiedAt')&&!Object.hasOwn(s,'fileHashesVerified')));
  assert.equal(rebound.routes,undefined);assert.equal(rebound.actualContainers,undefined);assert.equal(rebound.knownSourcesComplete,undefined);
});

test('rebind rejects changed assets/defaults, unrelated code/topology and unproved creation ownership',t=>{
  const f=rebindFixture(t),changed=structuredClone(f.args.nextPlan);changed.sourceDefaults['hive-1']='hive.dm';fingerprint(changed);
  assert.throws(()=>makeTopologyReboundLedger({...f.args,nextPlan:changed}),/invariants changed/);
  const code=structuredClone(f.args.nextPlan);code.codeFingerprints[1].sha256='d'.repeat(64);fingerprint(code);
  assert.throws(()=>makeTopologyReboundLedger({...f.args,nextPlan:code}),/recovery code/);
  const topology=structuredClone(f.args.nextPlan),nextBytes=Buffer.from(f.args.nextComposeBytes.toString()+'# unrelated change\n');topology.composeSha256=sha(nextBytes);fingerprint(topology);
  assert.throws(()=>makeTopologyReboundLedger({...f.args,nextPlan:topology,nextComposeBytes:nextBytes}),/network-name insertion/);
  const prior=structuredClone(f.prior);prior.sources[f.key].createSha256='e'.repeat(64);
  assert.throws(()=>makeTopologyReboundLedger({...f.args,priorLedgerBytes:Buffer.from(JSON.stringify(prior))}),/Creation intent/);
  const asset=structuredClone(f.args.nextPlan);asset.assetsSha256='f'.repeat(64);fingerprint(asset);
  assert.throws(()=>makeTopologyReboundLedger({...f.args,nextPlan:asset}),/invariants changed/);
});
