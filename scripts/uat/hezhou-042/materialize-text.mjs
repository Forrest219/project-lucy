#!/usr/bin/env node
// Local qualification of one already bound synthetic text asset. Not customer-file qualification.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { REPO } from './prepare.mjs';
import { canonicalCell, compareRows } from './protocol.mjs';
import { assertOwnedRuntime } from './materialize-local.mjs';
import { parseCreateTableStructure, compareSourceStructure } from './local-structure.mjs';

const OWNER='hezhou-042-site-v2', TARGET='ods_ad_contract_daily_income', FILE_SHA='4a0817c242d904bc7c748d298d6d6b06c1b63fc2ee94eb969021e16ec66a3ca1';
const sha=v=>createHash('sha256').update(v).digest('hex');
const canonical=v=>JSON.stringify(v,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x);
const load=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const q=s=>{if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(s))throw new Error('Unsafe identifier');return '`'+s+'`';};
const hiveString=s=>"'"+s.replace(/\\/g,'\\\\').replace(/'/g,"\\'").replace(/\x01/g,'\\001').replace(/\n/g,'\\n')+"'";
const expectedSerde={class:'org.apache.hadoop.hive.serde2.lazy.LazySimpleSerDe',properties:{'field.delim':'\x01','line.delim':'\n','serialization.format':'\x01'},inputFormat:'org.apache.hadoop.mapred.TextInputFormat',outputFormat:'org.apache.hadoop.hive.ql.io.HiveIgnoreKeyTextOutputFormat'};
const fingerprint=plan=>{const{planFingerprint,...rest}=plan;return sha(canonical(rest));};
function check(pass,reason){if(!pass)throw new Error(reason);}
export function verifyOwnedHdfsLocation(uri,expectedPath,container){
  const url=new URL(uri),hosts=new Set([container.Config?.Hostname,container.Name?.replace(/^\//,'')].filter(Boolean));
  for(const[network,endpoint]of Object.entries(container.NetworkSettings?.Networks??{})){
    const aliases=[container.Name?.replace(/^\//,''),...(endpoint.Aliases??[]),...(endpoint.DNSNames??[])].filter(Boolean);
    aliases.forEach(alias=>{hosts.add(alias);hosts.add(alias+'.'+network);});if(endpoint.IPAddress)hosts.add(endpoint.IPAddress);
  }
  check(url.protocol==='hdfs:'&&url.port==='8020'&&hosts.has(url.hostname)&&!url.username&&!url.password&&!url.search&&!url.hash
    &&url.pathname.replace(/\/$/,'')===expectedPath,'HMS location does not bind the actual owned HDFS/path');
  return {uriSha256:sha(uri),path:expectedPath,ownedHdfsContainerId:container.Id};
}
function safeFile(root,relative){
  const base=fs.realpathSync(root),file=path.resolve(base,relative);check(file.startsWith(base+path.sep),'Asset path escape');let walk=base;
  for(const part of path.relative(base,file).split(path.sep)){walk=path.join(walk,part);check(!fs.lstatSync(walk).isSymbolicLink(),'Asset symlink');}
  check(fs.lstatSync(file).isFile(),'Asset must be a regular file');return file;
}
function decodeString(value){return value.replace(/\\(u[0-9a-fA-F]{4}|[0-3][0-7]{2}|n|r|t|\\|')/g,(_,v)=>v[0]==='u'?String.fromCharCode(parseInt(v.slice(1),16)):/^[0-3]/.test(v)?String.fromCharCode(parseInt(v,8)):({n:'\n',r:'\r',t:'\t',"'":"'",'\\':'\\'})[v]);}
export function parseSerdeDefinition(ddl){
  check(typeof ddl==='string'&&ddl.length<1024*1024,'Bounded local DDL required');
  check(!/serialization[.]null[.]format/i.test(ddl),'Unexpected explicit NULL property');
  const one=pattern=>{const match=pattern.exec(ddl);check(match,'Missing text Serde metadata');return decodeString(match[1]);};
  const cls=one(/ROW\s+FORMAT\s+SERDE\s*'((?:\\.|[^'\\])*)'/i);
  const block=/WITH\s+SERDEPROPERTIES\s*\(([\s\S]*?)\)\s*STORED\s+AS/i.exec(ddl);check(block,'Missing Serde properties');
  const properties={},pattern=/'([^']+)'\s*=\s*'((?:\\.|[^'\\])*)'/g;let match;
  while((match=pattern.exec(block[1]))){check(!Object.hasOwn(properties,match[1]),'Duplicate Serde property');properties[match[1]]=decodeString(match[2]);}
  check(block[1].replace(pattern,'').replace(/[\s,]/g,'')==='','Unparsed Serde property');
  return {class:cls,properties,inputFormat:one(/STORED\s+AS\s+INPUTFORMAT\s*'((?:\\.|[^'\\])*)'/i),outputFormat:one(/OUTPUTFORMAT\s*'((?:\\.|[^'\\])*)'/i)};
}

export function parseSyntheticText(bytes,columns,partitionValues){
  const text=Buffer.from(bytes).toString('utf8');check(Buffer.from(text).equals(Buffer.from(bytes))&&!text.includes('\r')&&text.endsWith('\n'),'Only exact UTF8/LF text is supported');
  const data=columns.filter(c=>!Object.hasOwn(partitionValues,c.name)),lines=text.slice(0,-1).split('\n');
  check(lines.length>0&&lines.length<=1000,'Bounded nonempty text expected');
  const coverage={nullSentinelCells:0,emptyCells:0,literalNullCells:0,nonnullStringCells:0};
  const rows=lines.map(line=>{
    const cells=line.split('\x01');check(cells.length===data.length,'Text column width differs');const record={...partitionValues};
    cells.forEach((cell,index)=>{const column=data[index];if(cell==='\\N'){record[column.name]=null;coverage.nullSentinelCells++;return;}
      if(cell==='')coverage.emptyCells++;if(cell==='NULL')coverage.literalNullCells++;
      if(/^(?:string|(?:var)?char\()/i.test(column.type))coverage.nonnullStringCells++;
      canonicalCell(cell,column.type);record[column.name]=cell;});
    return columns.map(c=>record[c.name]);
  });
  const names=columns.map(c=>c.name),types=Object.fromEntries(columns.map(c=>[c.name,c.type]));
  const encoded=rows.map(row=>JSON.stringify(row.map((v,i)=>canonicalCell(v,columns[i].type))));
  return {rows,names,types,coverage,duplicateRows:rows.length-new Set(encoded).size,multisetSha256:sha(encoded.sort().join('\n'))};
}
function textDdl(columns,table,location,serde,contractSha,fixturePlanSha){
  const data=columns.filter(c=>c.name!=='stat_date');
  check(data.every(c=>/^(?:string|tinyint|smallint|int|bigint|float|double)$/.test(c.type)&&c.nullable===true),'Unsupported text column contract');
  return `CREATE EXTERNAL TABLE ${table.split('.').map(q).join('.')} (${data.map(c=>q(c.name)+' '+c.type).join(', ')}) PARTITIONED BY (${q('stat_date')} string) ROW FORMAT SERDE ${hiveString(serde.class)} WITH SERDEPROPERTIES (`
    +Object.entries(serde.properties).map(([k,v])=>hiveString(k)+'='+hiveString(v)).join(', ')+`) STORED AS INPUTFORMAT ${hiveString(serde.inputFormat)} OUTPUTFORMAT ${hiveString(serde.outputFormat)} LOCATION ${hiveString('hdfs://hdfs:8020'+location)} TBLPROPERTIES (`
    +`'lucy.fixture.owner'='${OWNER}', 'lucy.fixture.plan'='${fixturePlanSha}', 'lucy.fixture.text_contract'='${contractSha}');`;
}

export function makeTextReviewPlan({assetsDir,fixturePlanFile,supplementFile,baseReviewFile}){
  const baseBytes=fs.readFileSync(baseReviewFile),base=JSON.parse(baseBytes);check(base.planFingerprint===fingerprint(base)&&base.owner===OWNER&&/^lucy-h42-[a-z0-9-]+$/.test(base.project),'Invalid base review');
  check(base.sourceDefaults?.['hive-1']==='hive.dw'&&base.fixtureConfig?.directory,'Original default/config proof missing');
  check(sha(fs.readFileSync(path.join(REPO,base.composeFile)))===base.composeSha256,'Main Compose changed');
  for(const f of base.fixtureConfig.files)check(sha(fs.readFileSync(safeFile(base.fixtureConfig.directory,f.name)))===f.sha256,'Readonly fixture configuration changed');
  const root=fs.realpathSync(assetsDir),assetsBytes=fs.readFileSync(safeFile(root,'assets.json')),assets=JSON.parse(assetsBytes),marker=load(safeFile(root,'.hezhou-042-fixture-owner.json'));
  const fixtureBytes=fs.readFileSync(fixturePlanFile),fixture=JSON.parse(fixtureBytes),supplementBytes=fs.readFileSync(supplementFile),supplement=JSON.parse(supplementBytes);
  const fixturePlanSha=sha(fixtureBytes);check(marker.owner==='hezhou-042-synthetic-v2'&&assets.owner===marker.owner&&marker.planSha256===fixturePlanSha&&assets.planSha256===fixturePlanSha&&base.fixturePlanSha256===fixturePlanSha&&base.assetsSha256===sha(assetsBytes),'Asset/base-plan ownership differs');
  const source=assets.sources.find(s=>s.connectionId==='hive-1'&&s.sourceName===TARGET),original=fixture.sources.find(s=>s.connectionId==='hive-1'&&s.sourceName===TARGET);
  const current=supplement.sources.find(s=>s.connectionId==='hive-1'&&s.schema==='ods'&&s.sourceName===TARGET);
  check(source&&original&&current&&canonical(source.structure)===canonical(original),'Missing or changed original source');
  check(source.physicalTable==='ods.'+TARGET&&source.originalDefaultDatabase==='hive.dw'&&source.syntheticRows===6&&source.files.length===1,'Exact original text target required');
  check(current.status==='verified'&&current.currentSourceVerified===true&&current.format==='text'&&current.ddlSha256===original.ddlSha256,'Current text DDL proof required');
  check(canonical(current.columns.map(c=>[c.name,c.type,c.nullable,c.ordinal]))===canonical(original.columns.map(c=>[c.name,c.type,c.nullable,c.ordinal]))&&original.columns.length===35&&canonical(original.partitionKeys)===canonical(['stat_date']),'Current column/partition scope differs');
  const serde={class:current.serde.class,properties:Object.fromEntries(Object.entries(current.serde.properties).map(([k,v])=>[k,v.literal])),inputFormat:current.serde.inputFormat,outputFormat:current.serde.outputFormat};
  check(canonical(serde)===canonical(expectedSerde),'Current exact SOH/LF Serde properties differ');
  check(current.serde.nullEncoding?.status==='unknown-not-explicit-in-ddl'&&current.serde.effectiveDefaultVerified===false,'Unexpected customer NULL-default assertion');
  const file=source.files[0];check(file.path==='hive-1/'+TARGET+'/stat_date=2026-11-03/seed.txt'&&file.sha256===FILE_SHA&&file.rows===6&&file.bytes===943&&canonical(file.partitionValues)===canonical({stat_date:'2026-11-03'}),'Only the already bound six-row text asset is allowed');
  const bytes=fs.readFileSync(safeFile(root,file.path));check(sha(bytes)===FILE_SHA&&bytes.length===file.bytes,'Synthetic text bytes changed');
  const oracle=parseSyntheticText(bytes,original.columns,file.partitionValues);check(oracle.rows.length===6&&oracle.duplicateRows===1&&oracle.coverage.nullSentinelCells===1,'Required NULL/duplicate witnesses missing');
  const contractSha=sha(canonical({fixturePlanSha,assetsSha256:sha(assetsBytes),supplementSha256:sha(supplementBytes),serde,fileSha256:FILE_SHA,columns:original.columns}));
  const location='/fixtures/hezhou-042-site-v2/live/hive-1/'+TARGET,probeColumns=original.columns.map(c=>({...c,type:c.name==='id'?'string':c.type}));
  const tables=[{kind:'original',physicalTable:'ods.'+TARGET,qualifiedPhysicalTable:'hive.ods.'+TARGET,columns:original.columns},
    {kind:'diagnostic',physicalTable:'lucy_h42_text_probe.'+TARGET+'_id_string',qualifiedPhysicalTable:'hive.lucy_h42_text_probe.'+TARGET+'_id_string',columns:probeColumns,notEnabledInLucyConfig:true,typeDifference:{field:'id',original:'bigint',probe:'string'}}]
    .map(t=>({...t,ddl:textDdl(t.columns,t.physicalTable,location,serde,contractSha,fixturePlanSha),partitionStatement:`ALTER TABLE ${t.physicalTable.split('.').map(q).join('.')} ADD IF NOT EXISTS PARTITION (${q('stat_date')}='2026-11-03') LOCATION 'hdfs://hdfs:8020${location}/stat_date=2026-11-03';`}));
  const plan={schemaVersion:1,owner:OWNER,project:base.project,baseReviewSha256:sha(baseBytes),baseReview:base,assetsDirectory:root,assetsSha256:sha(assetsBytes),fixturePlanSha256:fixturePlanSha,supplementSha256:sha(supplementBytes),sourceDdlSha256:current.ddlSha256,contractSha256:contractSha,
    codeFingerprints:['materialize-text.mjs','materialize-local.mjs','protocol.mjs','local-structure.mjs'].map(name=>({name,sha256:sha(fs.readFileSync(new URL(name,import.meta.url)))})),
    source:{connectionId:'hive-1',sourceName:TARGET,physicalTable:source.physicalTable,originalDefaultDatabase:'hive.dw',columns:original.columns,partitionKeys:['stat_date'],file,location},serde,tables,
    oracleSummary:{rows:6,duplicateRows:oracle.duplicateRows,coverage:oracle.coverage,multisetSha256:oracle.multisetSha256},customerEffectiveDefaultVerified:false,customerFileHomomorphismVerified:false,runtimeUat:'NOT RUN'};
  plan.planFingerprint=fingerprint(plan);return plan;
}

export function assessTextReadback(plan,sourceRows,probeRows,bytes){
  const sourceOracle=parseSyntheticText(bytes,plan.tables[0].columns,plan.source.file.partitionValues),probeOracle=parseSyntheticText(bytes,plan.tables[1].columns,plan.source.file.partitionValues);
  const source=compareRows(sourceRows,sourceOracle.names,sourceOracle.rows,sourceOracle.names,sourceOracle.types,true),probe=compareRows(probeRows,probeOracle.names,probeOracle.rows,probeOracle.names,probeOracle.types,true);
  const index=sourceOracle.names.indexOf('id'),sourceIdNulls=sourceRows.filter(row=>row[index]===null).length,probeStringIdNulls=probeRows.filter(row=>row[index]===null).length;
  return {qualification:source.verdict==='PASS'&&probe.verdict==='PASS'&&sourceIdNulls===1&&probeStringIdNulls===1?'LOCAL_READER_QUALIFIED':'NOT_QUALIFIED',source,probe,
    localNullSentinelProof:{rawTokenHex:'5c4e',sourceIdNulls,probeStringIdNulls,sameFileSha256:sha(bytes),numericInvalidConversionAmbiguityRemoved:probe.verdict==='PASS'&&probeStringIdNulls===1},
    runtimeEncodingCoverage:sourceOracle.coverage,uncoveredRuntimeEncodingCases:[...(sourceOracle.coverage.emptyCells?[]:['empty-string']),...(sourceOracle.coverage.literalNullCells?[]:['literal-NULL'])],customerEffectiveDefaultVerified:false,customerFileHomomorphismVerified:false};
}

function run(args,{input,allowed=[0],timeout=120000}={}){const r=spawnSync(args[0],args.slice(1),{input,timeout,maxBuffer:8*1024*1024});check(!r.error&&allowed.includes(r.status),'Owned local text command failed: '+args[0]);return r;}
function writeLedger(file,ledger){check(!fs.lstatSync(file,{throwIfNoEntry:false})?.isSymbolicLink(),'Ledger symlink');const temp=file+'.new';fs.writeFileSync(temp,JSON.stringify(ledger,null,2)+'\n',{flag:'wx',mode:0o600});fs.renameSync(temp,file);}
export function runtimeFingerprint(containers){return sha(canonical(containers.map(c=>({id:c.Id,image:c.Image,startedAt:c.State.StartedAt,mounts:c.Mounts.map(m=>({type:m.Type,name:m.Name,destination:m.Destination,source:m.Source,rw:m.RW})).sort((a,b)=>canonical(a).localeCompare(canonical(b)))})).sort((a,b)=>a.id.localeCompare(b.id))));}

export function makeCodeOnlyTextReboundLedger({priorLedgerBytes,priorReviewBytes,nextPlan,reason,now=new Date().toISOString()}){
  check(typeof reason==='string'&&reason.trim().length>0&&reason.length<=1000,'Explicit bounded code-only recovery reason required');
  const prior=JSON.parse(priorLedgerBytes.toString()),previousPlan=JSON.parse(priorReviewBytes.toString());
  check(previousPlan.planFingerprint===fingerprint(previousPlan)&&nextPlan.planFingerprint===fingerprint(nextPlan),'Invalid recovery review fingerprint');
  check(prior.owner===OWNER&&nextPlan.owner===OWNER&&prior.project===nextPlan.project&&previousPlan.project===nextPlan.project&&prior.planFingerprint===previousPlan.planFingerprint,'Prior text ledger/review identity differs');
  const oldCode=previousPlan.codeFingerprints,newCode=nextPlan.codeFingerprints;
  check(oldCode.length===newCode.length&&oldCode.every((f,i)=>f.name===newCode[i]?.name&&(f.name==='materialize-text.mjs'||f.sha256===newCode[i]?.sha256)),'Only text recovery code may change');
  const invariants=p=>{const{planFingerprint,codeFingerprints,...rest}=p;return rest;};
  check(canonical(invariants(previousPlan))===canonical(invariants(nextPlan)),'Text data/Serde/DDL/base/contract invariants changed');
  const expected=new Map(nextPlan.tables.map(t=>[t.physicalTable,t]));check(prior.tables&&typeof prior.tables==='object'&&!Array.isArray(prior.tables)&&Object.keys(prior.tables).every(k=>expected.has(k)),'Unexpected prior text table');
  const tables={};for(const[key,table]of expected){const old=prior.tables[key],record={status:'RECHECK_REQUIRED',creationIntent:false};if(old){check(old.creationIntent!==true||old.ddlSha256===sha(table.ddl),'Creation DDL proof differs');if(old.creationIntent===true){record.creationIntent=true;record.ddlSha256=old.ddlSha256;}record.priorRecordSha256=sha(canonical(old));}tables[key]=record;}
  return {schemaVersion:1,owner:OWNER,project:nextPlan.project,planFingerprint:nextPlan.planFingerprint,status:'CODE_REBIND_RECHECK_REQUIRED',tables,
    migration:{kind:'TEXT_CODE_ONLY_REBIND',reason:reason.trim(),createdAt:now,priorLedgerSha256:sha(priorLedgerBytes),priorReviewSha256:sha(priorReviewBytes),priorPlanFingerprint:previousPlan.planFingerprint,inheritedRuntimeQualification:false},
    customerEffectiveDefaultVerified:false,customerFileHomomorphismVerified:false,runtimeUat:'NOT RUN'};
}

export async function applyTextQualification(plan,{reviewedPlan,confirmProject,ledgerFile,dorisPort,passwordFile}){
  check(confirmProject===plan.project&&reviewedPlan.planFingerprint===plan.planFingerprint,'Explicit unchanged text review/project required');check(!fs.lstatSync(ledgerFile,{throwIfNoEntry:false})?.isSymbolicLink(),'Ledger symlink');
  const compose=['docker','compose','-p',plan.project,'-f',path.join(REPO,plan.baseReview.composeFile)];
  const inspect=()=>{const ids=run(compose.concat(['ps','-q'])).stdout.toString().trim().split(/\s+/).filter(Boolean);check(ids.length>0,'Owned stack is not running');return JSON.parse(run(['docker','inspect',...ids]).stdout.toString());};
  const containers=inspect(),volumes=JSON.parse(run(['docker','volume','inspect',...['hdfs-data','metastore','fe-meta','be-data'].map(n=>plan.project+'_'+n)]).stdout.toString());assertOwnedRuntime(plan.baseReview,containers,volumes);
  const fe=containers.find(c=>c.Config.Labels['com.docker.compose.service']==='fe'),port=Number(dorisPort);check(Number.isInteger(port)&&(fe.NetworkSettings.Ports['9030/tcp']??[]).some(p=>p.HostIp==='127.0.0.1'&&+p.HostPort===port),'FE loopback endpoint mismatch');
  for(const[service,destination]of[['hdfs','/hdfs'],['hms','/metastore'],['fe','/opt/apache-doris/fe/doris-meta'],['be','/opt/apache-doris/be/storage']])check(run(compose.concat(['exec','-T',service,'cat',destination+'/.lucy-h42-owner'])).stdout.toString()===OWNER+':'+plan.project,'Volume owner mismatch');
  const hdfsContainer=containers.find(c=>c.Config.Labels['com.docker.compose.service']==='hdfs');
  const before=runtimeFingerprint(containers),hdfs=(...args)=>compose.concat(['exec','-T','-e','HADOOP_CONF_DIR=/fixture-conf','-e','HADOOP_HEAPSIZE_MAX=128','-e','HADOOP_USER_NAME=root','hdfs','/opt/hadoop/bin/hdfs',...args]);
  const exists=p=>run(hdfs('dfs','-test','-e',p),{allowed:[0,1]}).status===0;
  const hive=sql=>run(compose.concat(['exec','-T','-e','HADOOP_CLIENT_OPTS=-Xmx192m -XX:ActiveProcessorCount=2','hs2','/opt/hive/bin/beeline','--silent=true','--showHeader=false','--outputformat=tsv2','-u','jdbc:hive2://localhost:10000/default','-n','hive','-e',sql])).stdout.toString();
  const property=(table,name,value)=>hive(`SHOW TBLPROPERTIES ${table.split('.').map(q).join('.')} ('${name}');`).split(/\r?\n/).some(line=>line.trim().split('\t').at(-1)===value);
  check(run(hdfs('dfs','-cat','/fixtures/hezhou-042-site-v2/.owner')).stdout.toString()===OWNER+':'+plan.project+':'+plan.fixturePlanSha256,'HDFS namespace/plan owner mismatch');
  check(hive("SHOW DATABASES LIKE 'dw';").split(/\r?\n/).some(s=>s.trim()==='dw'),'Original default hive.dw must already exist');
  let ledger=fs.existsSync(ledgerFile)?load(ledgerFile):{schemaVersion:1,owner:OWNER,project:plan.project,planFingerprint:plan.planFingerprint,tables:{}};
  check(ledger.owner===OWNER&&ledger.project===plan.project&&ledger.planFingerprint===plan.planFingerprint,'Unrelated text ledger');ledger.status='IN_PROGRESS';ledger.startedAt??=new Date().toISOString();writeLedger(ledgerFile,ledger);
  const require=createRequire(path.join(REPO,'webui/package.json')),mysql=require('mysql2/promise');let connection;
  try{
    connection=await mysql.createConnection({host:'127.0.0.1',port,user:'root',password:passwordFile?fs.readFileSync(passwordFile,'utf8'):'',connectTimeout:8000,dateStrings:true,supportBigNumbers:true,bigNumberStrings:true,decimalNumbers:false});
    const sql=async text=>(await connection.query({sql:text,timeout:30000}))[0];await sql('SET query_timeout=30');
    for(const table of plan.tables){
      const[schema,name]=table.physicalTable.split('.');if(table.kind==='diagnostic')hive(`CREATE DATABASE IF NOT EXISTS ${q(schema)};`);
      const present=hive(`SHOW TABLES IN ${q(schema)} LIKE '${name}';`).split(/\r?\n/).some(s=>s.trim()===name),old=ledger.tables[table.physicalTable];
      if(present)check(old?.creationIntent===true&&old.ddlSha256===sha(table.ddl)&&property(table.physicalTable,'lucy.fixture.owner',OWNER)&&property(table.physicalTable,'lucy.fixture.plan',plan.fixturePlanSha256)&&property(table.physicalTable,'lucy.fixture.text_contract',plan.contractSha256),'Refuse existing text/probe table without exact owned creation proof');
    }
    const bytes=fs.readFileSync(safeFile(plan.assetsDirectory,plan.source.file.path));check(sha(bytes)===FILE_SHA,'Bound text asset changed');const destination='/fixtures/hezhou-042-site-v2/live/'+plan.source.file.path;
    if(!exists(destination)){run(hdfs('dfs','-mkdir','-p',path.posix.dirname(destination)));run(hdfs('dfs','-put','-',destination),{input:bytes});}check(sha(run(hdfs('dfs','-cat',destination)).stdout)===FILE_SHA,'Refuse changed HDFS text bytes');
    const listing=run(hdfs('dfs','-ls',path.posix.dirname(destination))).stdout.toString(),listed=listing.split(/\r?\n/).filter(line=>/^[d-]/.test(line));
    check(listed.length===1&&listed[0].startsWith('-')&&listed[0].trim().split(/\s+/).at(-1)===destination,'Text partition directory contains unbound entries');
    for(const table of plan.tables){const[schema,name]=table.physicalTable.split('.');const present=hive(`SHOW TABLES IN ${q(schema)} LIKE '${name}';`).split(/\r?\n/).some(s=>s.trim()===name);if(!present){ledger.tables[table.physicalTable]={creationIntent:true,ddlSha256:sha(table.ddl),status:'CREATING'};writeLedger(ledgerFile,ledger);hive(table.ddl);}hive(table.partitionStatement);}
    await sql('REFRESH CATALOG `hive`');const reads=[],metadata=[];
    for(const table of plan.tables){
      const qualified=table.qualifiedPhysicalTable.split('.').map(q).join('.'),ddlRows=await sql('SHOW CREATE TABLE '+qualified),ddl=Object.values(ddlRows[0]??{}).find(v=>typeof v==='string'&&/^\s*CREATE/i.test(v));
      check(canonical(parseSerdeDefinition(ddl))===canonical(plan.serde),'Actual local Serde properties differ');
      const tableUri=/\bLOCATION\s*'((?:\\.|[^'\\])*)'/i.exec(ddl);check(tableUri,'Missing actual table location');const tableLocation=verifyOwnedHdfsLocation(decodeString(tableUri[1]),plan.source.location,hdfsContainer);
      const formatted=hive(`DESCRIBE FORMATTED ${table.physicalTable.split('.').map(q).join('.')} PARTITION (${q('stat_date')}='2026-11-03');`),partitionUri=/\bLocation:\s*(hdfs:\/\/[^\s]+)/i.exec(formatted);check(partitionUri,'Missing actual partition location');
      const partitionLocation=verifyOwnedHdfsLocation(partitionUri[1],path.posix.dirname(destination),hdfsContainer);
      const observed=parseCreateTableStructure(ddl,table),describe=await sql('DESCRIBE '+qualified);
      check(describe.length===observed.columns.length,'Describe shape differs');observed.columns=observed.columns.map((c,i)=>{const row=Object.fromEntries(Object.entries(describe[i]).map(([k,v])=>[k.toLowerCase(),v]));check(row.field===c.name&&['YES','NO'].includes(String(row.null).toUpperCase()),'Describe nullable/order not proven');return{...c,nullable:String(row.null).toUpperCase()==='YES'};});
      const structure=compareSourceStructure({status:'verified',columns:table.columns,partitionKeys:['stat_date']},observed);check(structure.verdict==='PASS','Actual current/probe column contract differs');
      const names=table.columns.map(c=>c.name),rows=await sql(`SELECT ${names.map(q).join(',')} FROM ${qualified} LIMIT 7`);reads.push(rows.map(row=>names.map(n=>row[n])));
      metadata.push({kind:table.kind,physicalTable:table.physicalTable,qualifiedPhysicalTable:table.qualifiedPhysicalTable,ddlSha256:sha(ddl),structure,tableLocation,partitionLocation,serdePropertiesSha256:sha(canonical(plan.serde)),...(table.typeDifference?{typeDifference:table.typeDifference,notEnabledInLucyConfig:true}:{})});
      ledger.tables[table.physicalTable].status='READ_BACK';
    }
    const assessment=assessTextReadback(plan,reads[0],reads[1],bytes);check(assessment.qualification==='LOCAL_READER_QUALIFIED','Bound source/probe text readback did not qualify');
    check(sha(run(hdfs('dfs','-cat',destination)).stdout)===FILE_SHA,'Text file changed during reader qualification');const afterContainers=inspect();assertOwnedRuntime(plan.baseReview,afterContainers,volumes);check(runtimeFingerprint(afterContainers)===before,'Runtime identity/mounts changed during qualification');
    Object.assign(ledger,{status:'LOCAL_READER_QUALIFIED',completedAt:new Date().toISOString(),assessment,metadata,baseReviewSha256:plan.baseReviewSha256,sourceDdlSha256:plan.sourceDdlSha256,fileSha256:FILE_SHA,physicalReader:{containerId:fe.Id,imageId:fe.Image,startedAt:fe.State.StartedAt,runtimeFingerprint:before},customerEffectiveDefaultVerified:false,customerFileHomomorphismVerified:false,runtimeUat:'NOT RUN',fixedReadQualification:'NOT_VERIFIED'});writeLedger(ledgerFile,ledger);return ledger;
  }catch(error){ledger.status='FAILED';ledger.reason=error.message;ledger.errorType=error.name;writeLedger(ledgerFile,ledger);throw error;}finally{await connection?.end();}
}

async function main(){const opts={},args=process.argv.slice(2);for(let i=0;i<args.length;i++){check(args[i].startsWith('--'),'Expected named option');opts[args[i]]=['--apply','--rebind'].includes(args[i])?true:args[++i];}
  for(const key of['--assets','--plan','--supplement','--base-review'])check(opts[key],'Required: '+key);
  const plan=makeTextReviewPlan({assetsDir:opts['--assets'],fixturePlanFile:opts['--plan'],supplementFile:opts['--supplement'],baseReviewFile:opts['--base-review']});
  if(opts['--rebind']){
    check(!opts['--apply'],'Rebind and apply are separate explicit operations');for(const key of['--ledger','--confirm-project','--review-plan','--prior-ledger','--prior-review-plan','--reason'])check(opts[key],'Rebind required: '+key);
    check(opts['--confirm-project']===plan.project&&load(opts['--review-plan']).planFingerprint===plan.planFingerprint,'Current text recovery review/project differs');
    for(const key of['--prior-ledger','--prior-review-plan'])check(fs.lstatSync(opts[key]).isFile()&&!fs.lstatSync(opts[key]).isSymbolicLink(),'Preserved regular recovery inputs required');
    const priorBytes=fs.readFileSync(opts['--prior-ledger']),ledger=makeCodeOnlyTextReboundLedger({priorLedgerBytes:priorBytes,priorReviewBytes:fs.readFileSync(opts['--prior-review-plan']),nextPlan:plan,reason:opts['--reason']});
    check(sha(fs.readFileSync(opts['--prior-ledger']))===ledger.migration.priorLedgerSha256,'Prior text ledger changed during rebind');ledger.migration.priorLedgerPath=path.resolve(opts['--prior-ledger']);ledger.migration.priorReviewPath=path.resolve(opts['--prior-review-plan']);
    fs.writeFileSync(opts['--ledger'],JSON.stringify(ledger,null,2)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify({action:ledger.status,inheritedQualifiedTables:0,priorLedgerSha256:ledger.migration.priorLedgerSha256,databaseStateModified:false}));return;
  }
  if(!opts['--apply']){check(opts['--out'],'Review requires --out');fs.writeFileSync(opts['--out'],JSON.stringify(plan,null,2)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify({action:'TEXT_REVIEW_PLAN',rows:6,diagnosticProbe:true,planFingerprint:plan.planFingerprint,databaseStateModified:false}));return;}
  for(const key of['--ledger','--confirm-project','--review-plan','--doris-port'])check(opts[key],'Apply required: '+key);
  const ledger=await applyTextQualification(plan,{reviewedPlan:load(opts['--review-plan']),confirmProject:opts['--confirm-project'],ledgerFile:opts['--ledger'],dorisPort:opts['--doris-port'],passwordFile:opts['--doris-password-file']});console.log(JSON.stringify({status:ledger.status,rows:6,customerEffectiveDefaultVerified:false,runtimeUat:'NOT RUN'}));}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{console.error(error.message);process.exitCode=1;});
