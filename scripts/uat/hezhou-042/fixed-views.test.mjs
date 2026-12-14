import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { assertCatalogBinding, assertHmsProperty, assertLocalApplyPreconditions, assertReviewedCode, buildFixedViewsPlan, buildFrozenConfig, parseHmsLocation, productProbeEntry } from './fixed-views.mjs';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const specifications=[
  ['hive-jd','hive_jd','app','app_user_tail_dau_new_i_d','dt',['2026-11-02','2026-11-03']],
  ['hive-jd','hive_jd','app','app_ad_feed_ad_word_cloud_i_d','dt',['2026-12-08','2026-12-09']],
  ['hive-jd','hive_jd','app','app_ad_inner_page_stock_i_d','dt',['2026-12-08','2026-12-09']],
  ['hive-1','hive','rpt','rpt_feed_ad_video_stock','stat_date',['2026-12-08','2026-12-09']]
];

function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'h42-fixed-views-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const assetsDirectory=path.join(root,'assets');fs.mkdirSync(assetsDirectory);
  for(const name of ['docker-compose.hezhou-042-site-v2.yml','docker-compose.hezhou-042-view-probe.yml']){
    const p=path.join(root,'deploy/compose',name);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,'services: {}\n');
  }
  for(const name of ['detail-fetch-frozen-view.ts','detail-fetch-source-config.ts','detail-fetch-webhdfs.ts']){
    const p=path.join(root,'webui/server/proxy',name);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,'// deterministic descriptor fixture only\n');
  }
  for(const name of ['fixed-views.mjs','materialize-local.mjs','protocol.mjs','materialize-plan.mjs','prepare.mjs']){
    const p=path.join(root,'scripts/uat/hezhou-042',name);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,'// deterministic reviewed-code descriptor\n');
  }
  const assets={owner:'hezhou-042-synthetic-v2',planSha256:'b'.repeat(64),sources:[]};
  const materialization={owner:'hezhou-042-site-v2',project:'lucy-h42-unit',hdfsRoot:'/fixtures/hezhou-042-site-v2',
    composeFile:'deploy/compose/docker-compose.hezhou-042-site-v2.yml',planFingerprint:'a'.repeat(64),fixturePlanSha256:assets.planSha256,
    composeSha256:hash(fs.readFileSync(path.join(root,'deploy/compose/docker-compose.hezhou-042-site-v2.yml'))),
    assetsDirectory,sourceDefaults:{'hive-1':'hive.dw','hive-jd':'hive_jd.app'},sources:[]};
  const materializationLedger={owner:materialization.owner,project:materialization.project,planFingerprint:materialization.planFingerprint,sources:{}};
  for(const [connectionId,catalog,schema,sourceName,partitionKey,dates] of specifications){
    const files=dates.map(value=>{
      const relative=`${connectionId}/${sourceName}/${partitionKey}=${value}/seed.orc`,bytes=Buffer.from(`plan-only fake bytes ${sourceName} ${value}`),p=path.join(assetsDirectory,relative);
      fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,bytes);
      return {path:relative,partitionValues:{[partitionKey]:value},rows:2,bytes:bytes.length,sha256:hash(bytes)};
    });
    const source={connectionId,sourceName,physicalTable:`${schema}.${sourceName}`,originalDefaultDatabase:connectionId==='hive-1'?'hive.dw':'hive_jd.app',
      structure:{format:'orc',partitionKeys:[partitionKey],columns:[{name:'id',type:'bigint',nullable:true,ordinal:1},{name:partitionKey,type:'string',nullable:true,ordinal:2}]},files,syntheticRows:4};
    assets.sources.push(structuredClone(source));materialization.sources.push({...source,catalog});
    materializationLedger.sources[`${connectionId}/${sourceName}`]={status:'VERIFIED',fileHashesVerified:true,multisetComparison:{verdict:'PASS'},rowsObserved:4,rowsExpected:4};
  }
  const state={root,assets,materialization,materializationLedger,snapshotName:'h42-unit-v1',repositoryRoot:root};
  state.saveAssets=()=>{const p=path.join(assetsDirectory,'assets.json');fs.writeFileSync(p,JSON.stringify(assets));materialization.assetsSha256=hash(fs.readFileSync(p));};
  state.saveAssets();return state;
}

test('review preserves four exact identities, eight original partitions and strict canonical candidate shape',t=>{
  const state=fixture(t),plan=buildFixedViewsPlan(state),config=buildFrozenConfig(plan);
  assert.equal(plan.sources.length,4);assert.equal(plan.sources.reduce((n,s)=>n+s.partitions.length,0),8);
  assert.equal(plan.sources[3].originalDefaultDatabase,'hive.dw');assert.equal(plan.sources[0].originalDefaultDatabase,'hive_jd.app');
  assert.match(plan.planFingerprint,/^[a-f0-9]{64}$/);assert.equal(plan.runtimePublication,'NOT_RUN');assert.equal(plan.fullDetailRetrieval,'NOT_RUN');
  for(const source of config.sources){
    assert.equal(source.format,'orc');assert.equal(source.pagingMode,'frozen_ordinal');assert.equal(source.reader,'fixture_reader');assert.equal(source.hs2ConnectionId,'h42-hs2');
    assert.deepEqual(Object.keys(source.partitions[0]).sort(),['files','location','snapshotLocation','value']);
    assert.ok(source.partitions.every(p=>p.snapshotLocation.includes('/live/.snapshot/h42-unit-v1/') && !p.location.includes('/.snapshot/')));
  }
});

test('review refuses source aliases, duplicate sources and changed default schemas',t=>{
  for(const mutate of [s=>{s.materialization.sources[0].sourceName='alias';},s=>{s.materialization.sources.push(s.materialization.sources[0]);},s=>{s.materialization.sourceDefaults['hive-1']='hive.rpt';}]){
    const state=fixture(t);mutate(state);assert.throws(()=>buildFixedViewsPlan(state),/identity|default|contract/i);
  }
});

test('review refuses unverified, mismatched-row and nonpassing materialization proof',t=>{
  for(const mutate of [r=>{r.status='STARTED';},r=>{r.rowsObserved=3;},r=>{r.fileHashesVerified=false;},r=>{r.multisetComparison.verdict='FAIL';}]){
    const state=fixture(t);mutate(Object.values(state.materializationLedger.sources)[0]);assert.throws(()=>buildFixedViewsPlan(state),/proof/);
  }
});

test('review refuses arbitrary or missing original date partitions',t=>{
  for(const mutate of [s=>{s.materialization.sources[0].files[0].partitionValues.dt='2026-01-01';s.assets.sources[0].files[0].partitionValues.dt='2026-01-01';},s=>{s.materialization.sources[0].files.pop();s.assets.sources[0].files.pop();}]){
    const state=fixture(t);mutate(state);state.saveAssets();assert.throws(()=>buildFixedViewsPlan(state),/partition/);
  }
});

test('review refuses changed asset bytes and asset-manifest bytes',t=>{
  const a=fixture(t);fs.appendFileSync(path.join(a.materialization.assetsDirectory,a.assets.sources[0].files[0].path),'changed');assert.throws(()=>buildFixedViewsPlan(a),/bytes/);
  const b=fixture(t);fs.appendFileSync(path.join(b.materialization.assetsDirectory,'assets.json'),'\n');assert.throws(()=>buildFixedViewsPlan(b),/manifest/);
});

test('review refuses asset traversal and symlinks',t=>{
  const a=fixture(t);a.materialization.sources[0].files[0].path='../seed.orc';a.assets.sources[0].files[0].path='../seed.orc';a.saveAssets();assert.throws(()=>buildFixedViewsPlan(a),/path/);
  const b=fixture(t),p=path.join(b.materialization.assetsDirectory,b.assets.sources[0].files[0].path),outside=path.join(b.root,'outside.orc');fs.copyFileSync(p,outside);fs.unlinkSync(p);fs.symlinkSync(outside,p);assert.throws(()=>buildFixedViewsPlan(b),/symlink/);
});

test('review refuses unsupported format, extra partition key and changed live plan binding',t=>{
  for(const mutate of [s=>{s.materialization.sources[0].structure.format='parquet';},s=>{s.materialization.sources[0].structure.partitionKeys.push('other');},s=>{s.materializationLedger.planFingerprint='c'.repeat(64);}]){
    const state=fixture(t);mutate(state);assert.throws(()=>buildFixedViewsPlan(state),/contract|ledger/);
  }
});

test('review refuses unowned projects, namespace changes, snapshot traversal and changed Compose',t=>{
  for(const mutate of [s=>{s.materialization.project='lucy-demo';},s=>{s.materialization.hdfsRoot='/fixtures/original';},s=>{s.snapshotName='../escape';},s=>{fs.appendFileSync(path.join(s.root,s.materialization.composeFile),'# changed');}]){
    const state=fixture(t);mutate(state);assert.throws(()=>buildFixedViewsPlan(state),/Unowned|Unsafe|Compose/);
  }
});

test('HMS Location extraction accepts a single observed tsv value and rejects ambiguity or foreign paths',()=>{
  const target='hdfs://hdfs:8020/fixtures/hezhou-042-site-v2/live/hive-jd/detail/dt=2026-11-03';
  assert.equal(parseHmsLocation(`Location:\t${target}\t\n`),target);
  for(const value of [`no location`,`Location:\t${target}\nLocation:\t${target}`,`Location:\thdfs://other:8020/fixtures/hezhou-042-site-v2/x`,`Location:\thdfs://hdfs:8020/old/x`,`Location:\thdfs://hdfs:8020/fixtures/hezhou-042-site-v2/x?x=y`])assert.throws(()=>parseHmsLocation(value));
});

test('HMS creation properties must be exact values rather than substring matches',()=>{
  assert.equal(assertHmsProperty('lucy.fixture.owner\thezhou-042-site-v2\n','lucy.fixture.owner','hezhou-042-site-v2'),true);
  assert.equal(assertHmsProperty('hezhou-042-site-v2\n','lucy.fixture.owner','hezhou-042-site-v2'),true);
  for(const text of ['lucy.fixture.owner\thezhou-042-site-v2-foreign\n','hezhou-042-site-v2\nhezhou-042-site-v2\n','missing'])assert.throws(()=>assertHmsProperty(text,'lucy.fixture.owner','hezhou-042-site-v2'));
});

test('catalog binding requires exact HMS, authority, reader and zero metadata TTL',()=>{
  const source={metastoreUri:'thrift://hms:9083',hdfsAuthority:'hdfs:8020',reader:'fixture_reader'};
  const properties={type:'hms','hive.metastore.uris':source.metastoreUri,'fs.defaultFS':'hdfs://hdfs:8020','hadoop.username':'fixture_reader','file.meta.cache.ttl-second':'0'};
  const ddl=p=>'CREATE CATALOG hive PROPERTIES ('+Object.entries(p).map(([k,v])=>`"${k}"="${v}"`).join(',')+')';
  assert.equal(assertCatalogBinding(ddl(properties),source),true);
  for(const [name,value] of [['hive.metastore.uris','thrift://old:9083'],['fs.defaultFS','hdfs://old:8020'],['hadoop.username','root'],['file.meta.cache.ttl-second','60'],['type','jdbc']])assert.throws(()=>assertCatalogBinding(ddl({...properties,[name]:value}),source));
  assert.throws(()=>assertCatalogBinding(ddl(properties)+',"hadoop.username"="root"',source));
});

test('candidate DataNode allowlist rejects arbitrary HTTP origins and paths',t=>{
  const plan=buildFixedViewsPlan(fixture(t));assert.equal(buildFrozenConfig(plan,['http://hdfs:9864','http://172.30.82.2:9864']).sources[0].dataNodes.length,2);
  for(const nodes of [[],['https://example.com'],['http://hdfs:9870'],['http://hdfs:9864/path'],['http://user:pass@hdfs:9864']])assert.throws(()=>buildFrozenConfig(plan,nodes),/DataNode/);
});

test('one-shot entry uses the actual three product helpers and actual captured HMS observations',()=>{
  const entry=productProbeEntry('/repo');
  for(const filename of ['detail-fetch-source-config.ts','detail-fetch-frozen-view.ts','detail-fetch-webhdfs.ts'])assert.ok(entry.includes('/repo/webui/server/proxy/'+filename));
  assert.ok(entry.includes('createFrozenWebHdfs(source)'));assert.ok(entry.includes('verifyFrozenPartitionView('));assert.ok(entry.includes('expected.actualLocations[value]'));
  assert.ok(!entry.includes('globalThis.fetch='));assert.ok(entry.includes("fullDetailRetrieval:'NOT_RUN'"));
});

test('review binds this script and called tool code and apply rechecks all source bindings',t=>{
  for(const relative of ['scripts/uat/hezhou-042/fixed-views.mjs','scripts/uat/hezhou-042/materialize-local.mjs','scripts/uat/hezhou-042/protocol.mjs','webui/server/proxy/detail-fetch-webhdfs.ts','deploy/compose/docker-compose.hezhou-042-view-probe.yml']){
    const state=fixture(t),plan=buildFixedViewsPlan(state);assert.equal(assertReviewedCode(plan,state.root),true);
    fs.appendFileSync(path.join(state.root,relative),'// changed\n');assert.throws(()=>assertReviewedCode(plan,state.root),/changed/);
  }
});

test('local preflight rejects existing and dangling ledger links and stale runtime before any commands',t=>{
  const state=fixture(t),options={ledgerFile:path.join(state.root,'ledger.json'),probeRuntime:path.join(state.root,'new-probe'),python:process.execPath};
  assert.equal(assertLocalApplyPreconditions(options),true);
  for(const target of [path.join(state.root,'missing.json'),path.join(state.root,'real.json')]){
    if(target.endsWith('real.json'))fs.writeFileSync(target,'{}');
    fs.symlinkSync(target,options.ledgerFile);assert.throws(()=>assertLocalApplyPreconditions(options),/Ledger symlink/);fs.unlinkSync(options.ledgerFile);
  }
  fs.mkdirSync(options.probeRuntime);assert.throws(()=>assertLocalApplyPreconditions(options),/nonexisting/);fs.rmdirSync(options.probeRuntime);
  fs.symlinkSync(path.join(state.root,'missing-runtime'),options.probeRuntime);assert.throws(()=>assertLocalApplyPreconditions(options),/Probe runtime symlink/);
});

test('CLI rejects bad local outputs before loading malformed metadata or invoking Docker',t=>{
  const state=fixture(t),plan=path.join(state.root,'bad-plan.json'),inputLedger=path.join(state.root,'bad-input-ledger.json'),review=path.join(state.root,'review.json');
  for(const p of [plan,inputLedger,review])fs.writeFileSync(p,'not valid JSON');
  const ledger=path.join(state.root,'ledger.json'),runtime=path.join(state.root,'runtime');
  const command=['scripts/uat/hezhou-042/fixed-views.mjs','--apply','--materialization-plan',plan,'--materialization-ledger',inputLedger,'--snapshot-name','h42-unit','--review-plan',review,'--confirm-project','lucy-h42-unit','--ledger',ledger,'--probe-runtime',runtime,'--python',process.execPath,'--doris-port','19230'];
  fs.symlinkSync(path.join(state.root,'missing.json'),ledger);
  let r=spawnSync(process.execPath,command,{encoding:'utf8'});assert.notEqual(r.status,0);assert.match(r.stderr,/Ledger symlink/);assert.doesNotMatch(r.stderr,/Invalid local JSON/);
  fs.unlinkSync(ledger);fs.mkdirSync(runtime);
  r=spawnSync(process.execPath,command,{encoding:'utf8'});assert.notEqual(r.status,0);assert.match(r.stderr,/nonexisting/);assert.doesNotMatch(r.stderr,/Invalid local JSON/);
});
