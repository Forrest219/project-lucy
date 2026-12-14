import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { REPO } from './prepare.mjs';
import { parseSerdeDefinition,parseSyntheticText,makeTextReviewPlan,assessTextReadback,applyTextQualification,verifyOwnedHdfsLocation,runtimeFingerprint,makeCodeOnlyTextReboundLedger } from './materialize-text.mjs';

const sha=v=>createHash('sha256').update(v).digest('hex');
const canonical=v=>JSON.stringify(v,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x);
const save=(p,v)=>fs.writeFileSync(p,JSON.stringify(v,null,2)+'\n');
const fingerprint=plan=>{const{planFingerprint,...rest}=plan;plan.planFingerprint=sha(canonical(rest));};
const supplementFile=path.join(REPO,'docs/reviews/evidence/2026-12-12-h42-round2-physical/physical-supplement-v3.json');
const currentSource=JSON.parse(fs.readFileSync(supplementFile)).sources.find(s=>s.connectionId==='hive-1'&&s.sourceName==='ods_ad_contract_daily_income');
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'h42-text-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const assetsDir=path.join(root,'assets'),conf=path.join(root,'config');fs.mkdirSync(assetsDir);fs.mkdirSync(conf);fs.writeFileSync(path.join(conf,'reviewed.xml'),'synthetic test configuration');
  const columns=currentSource.columns,lines=[];
  for(let i=0;i<6;i++){const index=i===1?0:i;lines.push(columns.filter(c=>c.name!=='stat_date').map(c=>c.name==='id'&&i===2?'\\N':c.type==='string'?'synthetic-'+index:c.type==='double'?String(index+.25):String(index+1)).join('\x01'));}
  const bytes=Buffer.from(lines.join('\n')+'\n');assert.equal(bytes.length,943);assert.equal(sha(bytes),'4a0817c242d904bc7c748d298d6d6b06c1b63fc2ee94eb969021e16ec66a3ca1');
  const relative='hive-1/ods_ad_contract_daily_income/stat_date=2026-11-03/seed.txt';fs.mkdirSync(path.dirname(path.join(assetsDir,relative)),{recursive:true});fs.writeFileSync(path.join(assetsDir,relative),bytes);
  const original={connectionId:'hive-1',sourceName:'ods_ad_contract_daily_income',physicalTable:'ods.ods_ad_contract_daily_income',originalDefaultDatabase:'hive.dw',columns,partitionKeys:['stat_date'],ddlSha256:currentSource.ddlSha256,status:'verified'};
  const fixturePlanFile=path.join(root,'fixture.json');save(fixturePlanFile,{sources:[original]});const fixturePlanSha=sha(fs.readFileSync(fixturePlanFile));
  const source={connectionId:'hive-1',sourceName:original.sourceName,physicalTable:original.physicalTable,originalDefaultDatabase:'hive.dw',syntheticRows:6,structure:original,files:[{path:relative,sha256:sha(bytes),bytes:943,rows:6,partitionValues:{stat_date:'2026-11-03'}}]};
  const assets={owner:'hezhou-042-synthetic-v2',planSha256:fixturePlanSha,sources:[source]};save(path.join(assetsDir,'assets.json'),assets);save(path.join(assetsDir,'.hezhou-042-fixture-owner.json'),{owner:assets.owner,planSha256:fixturePlanSha});
  const base={schemaVersion:1,owner:'hezhou-042-site-v2',project:'lucy-h42-text-test',composeFile:'deploy/compose/docker-compose.hezhou-042-site-v2.yml',composeSha256:sha(fs.readFileSync(path.join(REPO,'deploy/compose/docker-compose.hezhou-042-site-v2.yml'))),
    sourceDefaults:{'hive-1':'hive.dw'},fixtureConfig:{directory:conf,files:[{name:'reviewed.xml',sha256:sha(fs.readFileSync(path.join(conf,'reviewed.xml')))}]},fixturePlanSha256:fixturePlanSha,assetsSha256:sha(fs.readFileSync(path.join(assetsDir,'assets.json')))};
  fingerprint(base);const baseReviewFile=path.join(root,'base-review.json');save(baseReviewFile,base);
  const localSupplement=path.join(root,'supplement.json'),supplement={sources:[structuredClone(currentSource)]};save(localSupplement,supplement);
  return {root,assetsDir,source,assets,base,baseReviewFile,fixturePlanFile,supplement,localSupplement,bytes,
    make:()=>makeTextReviewPlan({assetsDir,fixturePlanFile,supplementFile:localSupplement,baseReviewFile}),
    syncAssets:()=>{save(path.join(assetsDir,'assets.json'),assets);base.assetsSha256=sha(fs.readFileSync(path.join(assetsDir,'assets.json')));fingerprint(base);save(baseReviewFile,base);}};
}

test('review binds the exact six-row file and current LF metadata without adding a NULL property',t=>{
  const f=fixture(t),plan=f.make();assert.equal(plan.oracleSummary.rows,6);assert.equal(plan.oracleSummary.duplicateRows,1);assert.equal(plan.oracleSummary.coverage.nullSentinelCells,1);
  assert.equal(plan.source.originalDefaultDatabase,'hive.dw');assert.equal(plan.tables[0].physicalTable,'ods.ods_ad_contract_daily_income');assert.equal(plan.tables[0].columns[0].type,'bigint');
  assert.equal(plan.tables[1].columns[0].type,'string');assert.equal(plan.tables[1].notEnabledInLucyConfig,true);assert.equal(plan.tables[1].columns.length,35);
  assert.ok(plan.tables.every(table=>!table.ddl.includes('serialization.null.format')));assert.equal(plan.serde.properties['line.delim'],'\n');
  assert.deepEqual(parseSerdeDefinition(plan.tables[0].ddl),plan.serde);assert.equal(plan.customerEffectiveDefaultVerified,false);assert.equal(plan.customerFileHomomorphismVerified,false);
});

test('text oracle preserves NULL sentinel, empty string, literal NULL and non-null strings distinctly',()=>{
  const parsed=parseSyntheticText(Buffer.from('\\N\x01NULL\n\x01x\nNULL\x01\n'),[{name:'a',type:'string'},{name:'b',type:'string'}],{});
  assert.deepEqual(parsed.rows,[[null,'NULL'],['','x'],['NULL','']]);assert.equal(parsed.coverage.nullSentinelCells,1);assert.equal(parsed.coverage.emptyCells,2);assert.equal(parsed.coverage.literalNullCells,2);
});

test('numeric lexical values are not rounded or coerced before typed comparison',()=>{
  const parsed=parseSyntheticText(Buffer.from('9007199254740993\x01123.0000000000000001\n'),[{name:'a',type:'bigint'},{name:'b',type:'decimal(38,16)'}],{});
  assert.deepEqual(parsed.rows,[['9007199254740993','123.0000000000000001']]);
  assert.throws(()=>parseSyntheticText(Buffer.from('1\r\n'),[{name:'a',type:'int'}],{}),/UTF8\/LF/);
  assert.throws(()=>parseSyntheticText(Buffer.from('1\x012\n'),[{name:'a',type:'int'}],{}),/width/);
});

test('historical empty line delimiter and invented explicit NULL configuration cannot qualify',t=>{
  const f=fixture(t);f.supplement.sources[0].serde.properties['line.delim'].literal='';save(f.localSupplement,f.supplement);assert.throws(f.make,/exact SOH\/LF/);
  f.supplement.sources[0].serde.properties['line.delim'].literal='\n';f.supplement.sources[0].serde.properties['serialization.null.format']={literal:'\\N'};save(f.localSupplement,f.supplement);assert.throws(f.make,/exact SOH\/LF/);
  const ddl="ROW FORMAT SERDE 'org.apache.hadoop.hive.serde2.lazy.LazySimpleSerDe' WITH SERDEPROPERTIES ('serialization.null.format'='x') STORED AS INPUTFORMAT 'a' OUTPUTFORMAT 'b'";
  assert.throws(()=>parseSerdeDefinition(ddl),/explicit NULL/);
});

test('changed bound bytes and forged paths are rejected before a review plan exists',t=>{
  const f=fixture(t),file=path.join(f.assetsDir,f.source.files[0].path);fs.appendFileSync(file,'x');assert.throws(f.make,/bytes changed/);
  f.source.files[0].path='../../foreign';f.syncAssets();assert.throws(f.make,/already bound/);
});

test('same-file STRING-id probe removes numeric-conversion ambiguity and retains duplicate multiplicity',t=>{
  const f=fixture(t),plan=f.make(),original=parseSyntheticText(f.bytes,plan.tables[0].columns,plan.source.file.partitionValues).rows,probe=parseSyntheticText(f.bytes,plan.tables[1].columns,plan.source.file.partitionValues).rows;
  const result=assessTextReadback(plan,original,probe,f.bytes);assert.equal(result.qualification,'LOCAL_READER_QUALIFIED');assert.equal(result.localNullSentinelProof.numericInvalidConversionAmbiguityRemoved,true);
  assert.deepEqual(result.uncoveredRuntimeEncodingCases,['empty-string','literal-NULL']);assert.equal(result.customerEffectiveDefaultVerified,false);
  assert.equal(assessTextReadback(plan,original.slice(1),probe,f.bytes).qualification,'NOT_QUALIFIED');
  const wrong=structuredClone(probe);wrong[2][0]='\\N';assert.equal(assessTextReadback(plan,original,wrong,f.bytes).qualification,'NOT_QUALIFIED');
});

test('wrong project or changed review refuses before Docker and before any ledger write',async t=>{
  const f=fixture(t),plan=f.make(),ledgerFile=path.join(f.root,'ledger.json');await assert.rejects(applyTextQualification(plan,{confirmProject:'lucy-orc-uat',reviewedPlan:plan,ledgerFile}),/unchanged text review/);assert.equal(fs.existsSync(ledgerFile),false);
  fs.symlinkSync(path.join(f.root,'absent'),ledgerFile);await assert.rejects(applyTextQualification(plan,{confirmProject:plan.project,reviewedPlan:plan,ledgerFile}),/Ledger symlink/);
});

test('actual HMS table/partition locations must bind the owned HDFS endpoint and unchanged path',()=>{
  const container={Id:'f'.repeat(64),Name:'/lucy-h42-test-hdfs-1',Config:{Hostname:'hdfs'},NetworkSettings:{Networks:{'lucy-h42-test-lab':{IPAddress:'172.30.82.2',Aliases:['hdfs']}}}},expected='/fixtures/hezhou-042-site-v2/live/hive-1/example';
  assert.equal(verifyOwnedHdfsLocation('hdfs://hdfs:8020'+expected,expected,container).ownedHdfsContainerId,container.Id);
  assert.equal(verifyOwnedHdfsLocation('hdfs://lucy-h42-test-hdfs-1.lucy-h42-test-lab:8020'+expected,expected,container).path,expected);
  assert.throws(()=>verifyOwnedHdfsLocation('hdfs://customer:8020'+expected,expected,container),/actual owned/);
  assert.throws(()=>verifyOwnedHdfsLocation('hdfs://hdfs:8020/other',expected,container),/actual owned/);
});

test('Docker mount enumeration order is canonical while actual identity and mount changes remain detectable',()=>{
  const input=[{Id:'a',Image:'image-a',State:{StartedAt:'one'},Mounts:[{Type:'bind',Destination:'/conf',Source:'/reviewed',RW:false},{Type:'volume',Name:'owned',Destination:'/data',Source:'/docker/owned',RW:true}]},{Id:'b',Image:'image-b',State:{StartedAt:'two'},Mounts:[]}];
  const reordered=structuredClone(input).reverse();reordered[1].Mounts.reverse();assert.equal(runtimeFingerprint(input),runtimeFingerprint(reordered));
  for(const mutate of[c=>{c.Id='changed';},c=>{c.State.StartedAt='changed';},c=>{c.Mounts[1].Name='foreign';},c=>{c.Mounts[1].RW=false;},c=>{c.Mounts[1].Source='/changed';}]){const changed=structuredClone(input);mutate(changed[0]);assert.notEqual(runtimeFingerprint(input),runtimeFingerprint(changed));}
});

test('text code-only rebind retains matched creation intent and no READ_BACK/qualified result',t=>{
  const f=fixture(t),next=f.make(),previous=structuredClone(next);previous.codeFingerprints[0].sha256='b'.repeat(64);fingerprint(previous);
  const prior={owner:next.owner,project:next.project,planFingerprint:previous.planFingerprint,status:'FAILED',assessment:{qualification:'LOCAL_READER_QUALIFIED'},metadata:[{historical:true}],physicalReader:{stale:true},tables:Object.fromEntries(previous.tables.map(table=>[table.physicalTable,{status:'READ_BACK',creationIntent:true,ddlSha256:sha(table.ddl)}]))};
  const bytes=Buffer.from(JSON.stringify(prior)),rebound=makeCodeOnlyTextReboundLedger({priorLedgerBytes:bytes,priorReviewBytes:Buffer.from(JSON.stringify(previous)),nextPlan:next,reason:'Docker Mounts enumeration order normalization'});
  assert.equal(rebound.migration.priorLedgerSha256,sha(bytes));assert.equal(rebound.migration.inheritedRuntimeQualification,false);assert.ok(Object.values(rebound.tables).every(table=>table.status==='RECHECK_REQUIRED'&&table.creationIntent===true));
  assert.equal(rebound.assessment,undefined);assert.equal(rebound.metadata,undefined);assert.equal(rebound.physicalReader,undefined);
  const changed=structuredClone(next);changed.serde.properties['line.delim']='';fingerprint(changed);assert.throws(()=>makeCodeOnlyTextReboundLedger({priorLedgerBytes:bytes,priorReviewBytes:Buffer.from(JSON.stringify(previous)),nextPlan:changed,reason:'bad'}),/invariants changed/);
  const differentCode=structuredClone(next);differentCode.codeFingerprints[1].sha256='c'.repeat(64);fingerprint(differentCode);assert.throws(()=>makeCodeOnlyTextReboundLedger({priorLedgerBytes:bytes,priorReviewBytes:Buffer.from(JSON.stringify(previous)),nextPlan:differentCode,reason:'bad'}),/Only text recovery code/);
});
