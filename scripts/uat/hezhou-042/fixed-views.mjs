#!/usr/bin/env node
// Local owned-fixture preparation only. Candidate config is never published here.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { REPO } from './prepare.mjs';
import { assertOwnedRuntime } from './materialize-local.mjs';
import { compareRows } from './protocol.mjs';

const OWNER = 'hezhou-042-site-v2';
const ROOT = '/fixtures/hezhou-042-site-v2';
const AUTHORITY = 'hdfs:8020';
const READER = 'fixture_reader';
const IMAGE = 'project-lucy@sha256:6e33382768b8a0cbe10668b1838e95e01ed2695ce881106de2f2b8c610078b87';
const IMAGE_ID = 'sha256:6e33382768b8a0cbe10668b1838e95e01ed2695ce881106de2f2b8c610078b87';
const PROBE_COMPOSE = 'deploy/compose/docker-compose.hezhou-042-view-probe.yml';
const MAIN_COMPOSE = 'deploy/compose/docker-compose.hezhou-042-site-v2.yml';
const PRODUCT_FILES = ['detail-fetch-frozen-view.ts','detail-fetch-source-config.ts','detail-fetch-webhdfs.ts'];
const TOOL_FILES = ['fixed-views.mjs','materialize-local.mjs','protocol.mjs','materialize-plan.mjs','prepare.mjs'];
const FIXED = [
  { connectionId:'hive-jd', catalog:'hive_jd', schema:'app', sourceName:'app_user_tail_dau_new_i_d', partitionKey:'dt', dates:['2026-11-02','2026-11-03'] },
  { connectionId:'hive-jd', catalog:'hive_jd', schema:'app', sourceName:'app_ad_feed_ad_word_cloud_i_d', partitionKey:'dt', dates:['2026-12-08','2026-12-09'] },
  { connectionId:'hive-jd', catalog:'hive_jd', schema:'app', sourceName:'app_ad_inner_page_stock_i_d', partitionKey:'dt', dates:['2026-12-08','2026-12-09'] },
  { connectionId:'hive-1', catalog:'hive', schema:'rpt', sourceName:'rpt_feed_ad_video_stock', partitionKey:'stat_date', dates:['2026-12-08','2026-12-09'] }
];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const canonical = value => JSON.stringify(value, (_,v) => v && typeof v==='object' && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))) : v);
const load = file => { try { return JSON.parse(fs.readFileSync(file,'utf8')); } catch { throw new Error('Invalid local JSON input; raw content was not echoed'); } };
const q = value => { if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value)) throw new Error('Unsafe metadata identifier'); return '`'+value+'`'; };
const token = value => typeof value==='string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(value) && !value.includes('..');
const key = source => `${source.connectionId}/${source.sourceName}`;
const uri = value => `hdfs://${AUTHORITY}${value}`;

function rejectSymlink(file,label) {
  const entry=fs.lstatSync(file,{throwIfNoEntry:false});
  if (entry?.isSymbolicLink()) throw new Error(label+' symlink is not allowed');
  return entry;
}
function assertWritableParent(file) {
  let parent=path.dirname(path.resolve(file)),entry;
  while (!(entry=fs.lstatSync(parent,{throwIfNoEntry:false}))) {
    const next=path.dirname(parent);if(next===parent)throw new Error('No existing output parent');parent=next;
  }
  if (entry.isSymbolicLink() || !entry.isDirectory()) throw new Error('Output parent must be a real directory');
  fs.accessSync(parent,fs.constants.W_OK|fs.constants.X_OK);
}
export function assertLocalApplyPreconditions({ledgerFile,probeRuntime,python,passwordFile}) {
  const ledger=rejectSymlink(ledgerFile,'Ledger');
  if (ledger && !ledger.isFile()) throw new Error('Ledger must be a regular file');
  if (rejectSymlink(probeRuntime,'Probe runtime')) throw new Error('Use a fresh nonexisting readonly probe runtime directory');
  assertWritableParent(ledgerFile);assertWritableParent(probeRuntime);
  // Existing virtual-environment entrypoints may be symlinks; invocation path
  // must be preserved for pyvenv.cfg discovery rather than realpath-rewritten.
  if (!python || !path.isAbsolute(python) || !fs.statSync(python).isFile()) throw new Error('An explicit existing PyArrow Python is required');
  if (passwordFile) {
    const password=rejectSymlink(passwordFile,'Local fixture password');
    if (!password?.isFile()) throw new Error('Local fixture password file unavailable');
  }
  return true;
}
function codeFingerprints(repositoryRoot) {
  return TOOL_FILES.map(name=>({path:`scripts/uat/hezhou-042/${name}`,sha256:sha(fs.readFileSync(path.join(repositoryRoot,'scripts/uat/hezhou-042',name)))}));
}
export function assertReviewedCode(plan,repositoryRoot=REPO) {
  if (canonical(plan.codeFingerprints)!==canonical(codeFingerprints(repositoryRoot))) throw new Error('Reviewed fixed-view or called tool code changed');
  if (sha(fs.readFileSync(path.join(repositoryRoot,MAIN_COMPOSE)))!==plan.composeSha256
    || sha(fs.readFileSync(path.join(repositoryRoot,PROBE_COMPOSE)))!==plan.probeComposeSha256) throw new Error('Reviewed fixed-view Compose changed');
  const helpers=PRODUCT_FILES.map(name=>({path:`webui/server/proxy/${name}`,sha256:sha(fs.readFileSync(path.join(repositoryRoot,'webui/server/proxy',name)))}));
  if (canonical(helpers)!==canonical(plan.productHelperSources)) throw new Error('Reviewed product helper code changed');
  return true;
}

function ownedFile(directory, relative) {
  if (typeof relative!=='string' || path.isAbsolute(relative)) throw new Error('Expected a relative asset path');
  const root=fs.realpathSync(directory), file=path.resolve(root,relative);
  if (!file.startsWith(root+path.sep)) throw new Error('Asset path escaped owned directory');
  let walk=root;
  for (const part of path.relative(root,file).split(path.sep)) {
    walk=path.join(walk,part);
    if (fs.lstatSync(walk).isSymbolicLink()) throw new Error('Asset symlink is not allowed');
  }
  if (!fs.lstatSync(file).isFile() || !fs.realpathSync(file).startsWith(root+path.sep)) throw new Error('Expected an owned regular asset');
  return file;
}

export function parseHmsLocation(text) {
  const rows=String(text).split(/\r?\n/).map(line=>line.split('\t').map(v=>v.trim()));
  const values=rows.filter(row=>row[0]?.replace(/:$/,'')==='Location').map(row=>row[1]);
  if (values.length!==1 || !values[0]) throw new Error('HMS must return exactly one actual partition Location');
  const value=values[0], parsed=new URL(value);
  if (parsed.protocol!=='hdfs:' || parsed.host!==AUTHORITY || parsed.username || parsed.password || parsed.search || parsed.hash
    || !/^\/fixtures\/hezhou-042-site-v2\/[A-Za-z0-9_.=/-]+$/.test(parsed.pathname) || parsed.pathname.includes('..')) throw new Error('HMS Location is outside the owned HDFS namespace');
  return value;
}

export function assertHmsProperty(text,name,expected) {
  const values=String(text).split(/\r?\n/).map(line=>line.split('\t').map(v=>v.trim())).flatMap(row=>
    row[0]===name && row.length===2?[row[1]]:row.length===1 && row[0]===expected?[row[0]]:[]);
  if (values.length!==1 || values[0]!==expected) throw new Error('Actual HMS table property does not match the exact creation identity');
  return true;
}

export function assertCatalogBinding(ddl, source) {
  const properties=new Map();
  for (const match of String(ddl).matchAll(/"([^"]+)"\s*=\s*"([^"]*)"/g)) {
    if (properties.has(match[1])) throw new Error('Ambiguous catalog property');
    properties.set(match[1],match[2]);
  }
  const expected={ type:'hms', 'hive.metastore.uris':source.metastoreUri, 'fs.defaultFS':`hdfs://${source.hdfsAuthority}`,
    'hadoop.username':source.reader, 'file.meta.cache.ttl-second':'0' };
  if (Object.entries(expected).some(([name,value])=>properties.get(name)!==value)) throw new Error('Catalog is not bound to the exact readonly HMS/HDFS reader');
  return true;
}

export function buildFixedViewsPlan({ materialization, materializationLedger, snapshotName, hs2ConnectionId='h42-hs2', repositoryRoot=REPO, probeImage=IMAGE, probeImageId=IMAGE_ID }) {
  if (!/^lucy-h42-[a-z0-9-]+$/.test(materialization.project) || materialization.owner!==OWNER || materialization.hdfsRoot!==ROOT
    || materialization.composeFile!==MAIN_COMPOSE || !/^[a-f0-9]{64}$/.test(materialization.planFingerprint ?? '')
    || !/^[a-f0-9]{64}$/.test(materialization.fixturePlanSha256 ?? '')) throw new Error('Unowned or unsupported materialization plan');
  if (!token(snapshotName) || !/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/.test(hs2ConnectionId)) throw new Error('Unsafe snapshot or metadata connection identity');
  if (materializationLedger.owner!==OWNER || materializationLedger.project!==materialization.project
    || materializationLedger.planFingerprint!==materialization.planFingerprint) throw new Error('Materialization ledger does not match the owned plan');
  if (fs.lstatSync(materialization.assetsDirectory).isSymbolicLink()) throw new Error('Asset root symlink is not allowed');
  const assets=load(ownedFile(materialization.assetsDirectory,'assets.json'));
  if (assets.owner!=='hezhou-042-synthetic-v2' || assets.planSha256!==materialization.fixturePlanSha256
    || sha(fs.readFileSync(ownedFile(materialization.assetsDirectory,'assets.json')))!==materialization.assetsSha256) throw new Error('Asset manifest identity or bytes changed');
  const compose=path.join(repositoryRoot,MAIN_COMPOSE);
  if (fs.lstatSync(compose).isSymbolicLink() || sha(fs.readFileSync(compose))!==materialization.composeSha256) throw new Error('Reviewed data Compose changed');
  const plan={ schemaVersion:1, owner:OWNER, project:materialization.project, composeFile:MAIN_COMPOSE,
    composeSha256:materialization.composeSha256, materializationFingerprint:materialization.planFingerprint,
    fixturePlanSha256:materialization.fixturePlanSha256, assetsDirectory:fs.realpathSync(materialization.assetsDirectory),
    assetsSha256:materialization.assetsSha256, snapshotName, liveRoot:`${ROOT}/live`, snapshotRoot:`${ROOT}/live/.snapshot/${snapshotName}`,
    exportRoot:`${ROOT}/exports/${snapshotName}`, reader:READER, hs2ConnectionId, sources:[],
    metadataConnectionCandidate:{ id:hs2ConnectionId, host:'hs2', port:10000, metastoreUri:'thrift://hms:9083', enabledTables:FIXED.map(s=>`${s.schema}.${s.sourceName}`), applied:false },
    productHelperSources:PRODUCT_FILES.map(name=>({ path:`webui/server/proxy/${name}`, sha256:sha(fs.readFileSync(path.join(repositoryRoot,'webui/server/proxy',name))) })),
    codeFingerprints:codeFingerprints(repositoryRoot),
    probeComposeSha256:sha(fs.readFileSync(path.join(repositoryRoot,PROBE_COMPOSE))), probeImage, expectedProbeImageId:probeImageId,
    runtimePublication:'NOT_RUN', fullDetailRetrieval:'NOT_RUN' };
  for (const identity of FIXED) {
    const matches=materialization.sources.filter(s=>key(s)===key(identity));
    const originals=assets.sources.filter(s=>key(s)===key(identity));
    if (matches.length!==1 || originals.length!==1) throw new Error('Missing or duplicate frozen source identity');
    const source=matches[0], original=originals[0], record=materializationLedger.sources?.[key(identity)];
    const expectedDefault=identity.connectionId==='hive-1'?'hive.dw':'hive_jd.app';
    if (source.catalog!==identity.catalog || source.physicalTable!==`${identity.schema}.${identity.sourceName}` || source.originalDefaultDatabase!==expectedDefault
      || materialization.sourceDefaults[identity.connectionId]!==expectedDefault || source.structure?.format!=='orc'
      || canonical(source.structure.partitionKeys)!==canonical([identity.partitionKey])
      || canonical(source.files)!==canonical(original.files) || canonical(source.structure)!==canonical(original.structure)) throw new Error('Frozen source changed schema, default, format or partition contract');
    if (record?.status!=='VERIFIED' || record.fileHashesVerified!==true || record.multisetComparison?.verdict!=='PASS'
      || record.rowsObserved!==source.syntheticRows || record.rowsExpected!==source.syntheticRows) throw new Error('Frozen source lacks actual materialization and multiset proof');
    if (!Number.isSafeInteger(source.syntheticRows) || source.syntheticRows<1 || source.syntheticRows>100000) throw new Error('Invalid bounded source row count');
    const partitions=new Map(), seenFiles=new Set();
    for (const file of source.files) {
      const value=file.partitionValues?.[identity.partitionKey];
      if (Object.keys(file.partitionValues??{}).length!==1 || !identity.dates.includes(value)) throw new Error('Frozen source partition differs from original date set');
      const name=path.posix.basename(file.path), expected=`${key(identity)}/${identity.partitionKey}=${value}/${name}`;
      if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*\.orc$/.test(name) || file.path!==expected || seenFiles.has(file.path)) throw new Error('Invalid or duplicate fixed ORC asset path');
      seenFiles.add(file.path);
      const bytes=fs.readFileSync(ownedFile(materialization.assetsDirectory,file.path));
      if (!/^[a-f0-9]{64}$/.test(file.sha256) || bytes.length!==file.bytes || file.bytes>64*1024*1024 || sha(bytes)!==file.sha256) throw new Error('Fixed asset bytes changed');
      const partition=partitions.get(value)??{ value, location:uri(`${plan.exportRoot}/${key(identity)}/${identity.partitionKey}=${value}`),
        snapshotLocation:uri(`${plan.snapshotRoot}/${key(identity)}/${identity.partitionKey}=${value}`),
        liveLocation:uri(`${plan.liveRoot}/${key(identity)}/${identity.partitionKey}=${value}`), files:{} };
      partition.files[name]=file.sha256;partitions.set(value,partition);
    }
    if (canonical([...partitions.keys()].sort())!==canonical([...identity.dates].sort())) throw new Error('Frozen source omits an original partition');
    plan.sources.push({ ...identity, originalDefaultDatabase:expectedDefault, columns:source.structure.columns, syntheticRows:source.syntheticRows,
      files:source.files, partitions:[...partitions.values()].sort((a,b)=>a.value.localeCompare(b.value)) });
  }
  plan.syntheticRows=plan.sources.reduce((sum,s)=>sum+s.syntheticRows,0);
  plan.planFingerprint=sha(canonical(plan));
  return plan;
}

export function buildFrozenConfig(plan, dataNodes=['http://hdfs:9864']) {
  if (!Array.isArray(dataNodes) || !dataNodes.length || dataNodes.some(value=>!/^http:\/\/(?:hdfs|\d{1,3}(?:\.\d{1,3}){3}):9864$/.test(value))) throw new Error('Unverified DataNode origins');
  return { sources:plan.sources.map(source=>({ connectionId:source.connectionId, sourceName:source.sourceName,
    hs2ConnectionId:plan.hs2ConnectionId, metastoreUri:'thrift://hms:9083', hdfsAuthority:AUTHORITY, reader:READER,
    nameNode:'http://hdfs:9870', dataNodes:[...new Set(dataNodes)], partitionKey:source.partitionKey,
    format:'orc', pagingMode:'frozen_ordinal', partitions:source.partitions.map(({ value,location,snapshotLocation,files })=>({ value,location,snapshotLocation,files })) })) };
}

export function productProbeEntry(repositoryRoot=REPO) {
  const target=name=>JSON.stringify(path.join(repositoryRoot,'webui/server/proxy',name));
  return `import { readFile } from 'node:fs/promises';\nimport { readFrozenDetailSources } from ${target('detail-fetch-source-config.ts')};\nimport { verifyFrozenPartitionView } from ${target('detail-fetch-frozen-view.ts')};\nimport { createFrozenWebHdfs } from ${target('detail-fetch-webhdfs.ts')};\nconst input=JSON.parse(await readFile('/probe/probe-input.json','utf8'));\nconst sources=await readFrozenDetailSources('/probe/frozen-config.json');\nconst proofs=[];\nfor(const source of sources){\n const id=source.connectionId+'/'+source.sourceName;\n const expected=input.sources.find(s=>s.key===id);\n if(!expected)throw new Error('Missing actual HMS observation');\n const transport=createFrozenWebHdfs(source);\n const digest=await verifyFrozenPartitionView({reader:source.reader,source:expected.physical,partitions:source.partitions,format:source.format,probe:{...transport,location:async value=>expected.actualLocations[value]??null}});\n if(!digest)throw new Error('Real product frozen-view proof failed');\n proofs.push({source:id,sourceProof:digest,partitions:source.partitions.length});\n}\nconsole.log(JSON.stringify({kind:'real product helpers against owned HDFS',proofs,published:false,fullDetailRetrieval:'NOT_RUN'}));\n`;
}

function run(argv,{input,allowed=[0],timeout=180000,maxBuffer=64*1024*1024,env}={}) {
  const result=spawnSync(argv[0],argv.slice(1),{input,timeout,maxBuffer,env:env??process.env});
  if (result.error || !allowed.includes(result.status)) throw new Error('Owned fixed-view command failed ('+path.basename(argv[0])+'); raw command output was not persisted');
  return result;
}
function writeLedger(file,ledger) {
  if (fs.existsSync(file) && fs.lstatSync(file).isSymbolicLink()) throw new Error('Ledger symlink is not allowed');
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  const temp=file+'.new';fs.writeFileSync(temp,JSON.stringify(ledger,null,2)+'\n',{flag:'wx',mode:0o600});fs.renameSync(temp,file);
}
function sourceOracle(plan,source,python) {
  const code="import json,sys\nimport pyarrow.orc as orc\nd=json.load(sys.stdin);rows=[]\nfor f in d['files']:\n for r in orc.ORCFile(d['root']+'/'+f['path']).read().to_pylist():\n  r.update(f['partitionValues']);rows.append([r[c['name']] for c in d['columns']])\nprint(json.dumps(rows,ensure_ascii=False,default=str,separators=(',',':')))\n";
  return JSON.parse(run([python,'-c',code],{input:JSON.stringify({root:plan.assetsDirectory,files:source.files,columns:source.columns})}).stdout.toString());
}

export async function applyFixedViews(plan,materialization,{ledgerFile,reviewedPlan,confirmProject,probeRuntime,python,dorisPort,passwordFile,repositoryRoot=REPO,probeImage=IMAGE,probeImageId=IMAGE_ID}) {
  assertLocalApplyPreconditions({ledgerFile,probeRuntime,python,passwordFile});
  if (confirmProject!==plan.project || reviewedPlan.planFingerprint!==plan.planFingerprint) throw new Error('Explicit unchanged reviewed project/plan is required');
  assertReviewedCode(plan,repositoryRoot);
  let ledger=fs.existsSync(ledgerFile)?load(ledgerFile):{schemaVersion:1,owner:OWNER,project:plan.project,planFingerprint:plan.planFingerprint,originalLocations:{},sources:{},createdSnapshot:false};
  if (ledger.owner!==OWNER || ledger.project!==plan.project || ledger.planFingerprint!==plan.planFingerprint) throw new Error('Unrelated fixed-view ledger');
  const verifyAssets=()=>{
    if (sha(fs.readFileSync(ownedFile(plan.assetsDirectory,'assets.json')))!==plan.assetsSha256) throw new Error('Asset manifest changed after review');
    for(const source of plan.sources)for(const file of source.files)if(sha(fs.readFileSync(ownedFile(plan.assetsDirectory,file.path)))!==file.sha256)throw new Error('Reviewed local ORC bytes changed');
  };
  verifyAssets();
  // Validate the actual existing Python/PyArrow and original ORC oracle before
  // any Docker command or snapshot/metadata mutation, not after moving HMS.
  const oracles=new Map(plan.sources.map(source=>{
    const rows=sourceOracle(plan,source,python);
    if(rows.length!==source.syntheticRows || rows.some(row=>!Array.isArray(row)||row.length!==source.columns.length))throw new Error('Original ORC oracle count/width differs from reviewed source');
    return [key(source),rows];
  }));
  verifyAssets();
  const compose=['docker','compose','-p',plan.project,'-f',path.join(repositoryRoot,plan.composeFile)];
  const ids=run(compose.concat(['ps','-q'])).stdout.toString().trim().split(/\s+/).filter(Boolean);
  if (!ids.length) throw new Error('Selected owned stack is not running');
  const containers=JSON.parse(run(['docker','inspect',...ids]).stdout.toString());
  const volumes=JSON.parse(run(['docker','volume','inspect',...['hdfs-data','metastore','fe-meta','be-data'].map(n=>`${plan.project}_${n}`)]).stdout.toString());
  assertOwnedRuntime(materialization,containers,volumes);
  const networkName=`${plan.project}-lab`, network=JSON.parse(run(['docker','network','inspect',networkName]).stdout.toString())[0];
  if (network.Labels?.['com.docker.compose.project']!==plan.project || network.Labels?.['io.lucy.fixture.owner']!==OWNER) throw new Error('Probe network is not the selected owned data network');
  const hdfsContainer=containers.find(c=>c.Config.Labels['com.docker.compose.service']==='hdfs');
  const dataNodeIp=hdfsContainer.NetworkSettings?.Networks?.[networkName]?.IPAddress;
  if (!dataNodeIp || !network.Containers?.[hdfsContainer.Id]) throw new Error('Owned HDFS is not in the probe network');
  const fe=containers.find(c=>c.Config.Labels['com.docker.compose.service']==='fe'),port=Number(dorisPort);
  if (!Number.isInteger(port) || !(fe.NetworkSettings?.Ports?.['9030/tcp']??[]).some(p=>p.HostIp==='127.0.0.1' && +p.HostPort===port)) throw new Error('Doris port does not bind selected owned FE');
  const image=JSON.parse(run(['docker','image','inspect',probeImage]).stdout.toString())[0];
  if (image.Id!==probeImageId) throw new Error('Probe carrier image is not the approved actual image ID');
  const hdfs=(...args)=>compose.concat(['exec','-T','-e','HADOOP_CONF_DIR=/fixture-conf','-e','HADOOP_HEAPSIZE_MAX=128','-e','HADOOP_USER_NAME=root','hdfs','/opt/hadoop/bin/hdfs',...args]);
  const exists=target=>run(hdfs('dfs','-test','-e',target),{allowed:[0,1]}).status===0;
  const hdfsBytes=target=>run(hdfs('dfs','-cat',target)).stdout;
  const marker=hdfsBytes(`${ROOT}/.owner`).toString();
  if (marker!==`${OWNER}:${plan.project}:${plan.fixturePlanSha256}` || run(hdfs('getconf','-confKey','dfs.permissions.enabled')).stdout.toString().trim()!=='true') throw new Error('HDFS ownership or real permission enforcement missing');
  const hive=text=>run(compose.concat(['exec','-T','-e','HADOOP_CLIENT_OPTS=-Xmx192m -XX:ActiveProcessorCount=2','hs2','/opt/hive/bin/beeline','--silent=true','--showHeader=false','--outputformat=tsv2','-u','jdbc:hive2://localhost:10000/default','-n','hive','-e',text])).stdout.toString();
  if (!hive('SET hive.metastore.uris;').split(/\r?\n/).some(v=>v.trim()==='hive.metastore.uris=thrift://hms:9083')) throw new Error('Actual HS2 does not bind this HMS');
  const actualLocation=(source,partition)=>parseHmsLocation(hive(`DESCRIBE FORMATTED ${q(source.schema)}.${q(source.sourceName)} PARTITION (${q(source.partitionKey)}='${partition.value}');`));
  if (exists(plan.snapshotRoot) && !ledger.createdSnapshot) throw new Error('Existing snapshot has no matching creation ledger');
  const require=createRequire(path.join(repositoryRoot,'webui/package.json')),mysql=require('mysql2/promise');
  const password=passwordFile?fs.readFileSync(passwordFile,'utf8'):'';let connection;
  ledger.status='IN_PROGRESS';ledger.startedAt??=new Date().toISOString();ledger.publication='NOT_RUN';ledger.fullDetailRetrieval='NOT_RUN';
  writeLedger(ledgerFile,ledger);
  try {
    connection=await mysql.createConnection({host:'127.0.0.1',port,user:'root',password,connectTimeout:8000,supportBigNumbers:true,bigNumberStrings:true,decimalNumbers:false,dateStrings:true});
    const sql=async text=>(await connection.query({sql:text,timeout:30000}))[0];await sql('SET query_timeout=30');
    for (const source of plan.sources) {
      const config=buildFrozenConfig(plan).sources.find(s=>key(s)===key(source));
      const raw=await sql(`SHOW CREATE CATALOG ${q(source.catalog)}`);
      if (!Array.isArray(raw) || raw.length!==1) throw new Error('Catalog did not return a unique actual definition');
      const ddl=Object.values(raw[0]??{}).find(v=>typeof v==='string' && v.includes('PROPERTIES'));
      assertCatalogBinding(ddl,config);
      assertHmsProperty(hive(`SHOW TBLPROPERTIES ${q(source.schema)}.${q(source.sourceName)} ('lucy.fixture.owner');`),'lucy.fixture.owner',OWNER);
      assertHmsProperty(hive(`SHOW TBLPROPERTIES ${q(source.schema)}.${q(source.sourceName)} ('lucy.fixture.plan');`),'lucy.fixture.plan',plan.fixturePlanSha256);
      for (const partition of source.partitions) {
        const actual=actualLocation(source,partition),id=`${key(source)}/${partition.value}`;
        if (actual!==partition.liveLocation && !(ledger.originalLocations[id] && actual===partition.location)) throw new Error('Actual HMS partition location is not the reviewed live/export path');
        ledger.originalLocations[id]??=actual;
        for (const [name,hash] of Object.entries(partition.files)) if (sha(hdfsBytes(`${partition.liveLocation}/${name}`))!==hash) throw new Error('Live ORC changed before snapshot');
      }
    }
    writeLedger(ledgerFile,ledger);
    if (!ledger.createdSnapshot) {
      run(hdfs('dfsadmin','-allowSnapshot',plan.liveRoot));run(hdfs('dfs','-createSnapshot',plan.liveRoot,plan.snapshotName));
      ledger.createdSnapshot=true;ledger.snapshotCreatedAt=new Date().toISOString();writeLedger(ledgerFile,ledger);
    }
    const exportOwner=`${OWNER}:${plan.project}:${plan.planFingerprint}`;
    const exportMarker=`${plan.exportRoot}/.owner`;
    if (exists(plan.exportRoot) && !exists(exportMarker)) throw new Error('Refuse unowned existing export root');
    if (!exists(exportMarker)) {run(hdfs('dfs','-mkdir','-p',plan.exportRoot));run(hdfs('dfs','-put','-',exportMarker),{input:exportOwner});}
    if (hdfsBytes(exportMarker).toString()!==exportOwner) throw new Error('Export marker does not match this plan');
    for (const source of plan.sources) for (const partition of source.partitions) {
      run(hdfs('dfs','-mkdir','-p',partition.location));
      for (const [name,hash] of Object.entries(partition.files)) {
        const frozen=`${partition.snapshotLocation}/${name}`,target=`${partition.location}/${name}`;
        if (sha(hdfsBytes(frozen))!==hash) throw new Error('Snapshot ORC differs from original assets');
        if (!exists(target)) run(hdfs('dfs','-cp',frozen,target));
        if (sha(hdfsBytes(target))!==hash) throw new Error('Existing/exported ORC differs; refusing overwrite');
      }
    }
    // Only the new owned namespace is changed. /fixtures is observed by the real
    // reader probe; a writable parent fails rather than being silently widened.
    run(hdfs('dfs','-chmod','755',ROOT,`${ROOT}/exports`));run(hdfs('dfs','-chmod','-R','555',plan.exportRoot));
    for (const source of plan.sources) for (const partition of source.partitions) for (const name of Object.keys(partition.files)) run(hdfs('dfs','-chmod','444',`${partition.location}/${name}`));
    const locations={};
    for (const source of plan.sources) {
      locations[key(source)]={};
      for (const partition of source.partitions) {
        const before=actualLocation(source,partition);
        if (before!==partition.liveLocation && before!==partition.location) throw new Error('HMS location changed before ALTER');
        if (before!==partition.location) hive(`ALTER TABLE ${q(source.schema)}.${q(source.sourceName)} PARTITION (${q(source.partitionKey)}='${partition.value}') SET LOCATION '${partition.location}';`);
        const observed=actualLocation(source,partition);
        if (observed!==partition.location) throw new Error('Actual HMS did not retain reviewed export location');
        locations[key(source)][partition.value]=observed;
      }
      await sql(`REFRESH CATALOG ${q(source.catalog)}`);
    }
    ledger.actualHmsLocations=locations;writeLedger(ledgerFile,ledger);
    if (fs.existsSync(probeRuntime)) throw new Error('Use a fresh nonexisting readonly probe runtime directory');
    fs.mkdirSync(probeRuntime,{recursive:true,mode:0o755});
    const config=buildFrozenConfig(plan,['http://hdfs:9864',`http://${dataNodeIp}:9864`]);
    fs.writeFileSync(path.join(probeRuntime,'frozen-config.json'),JSON.stringify(config,null,2)+'\n',{mode:0o644,flag:'wx'});
    fs.writeFileSync(path.join(probeRuntime,'probe-input.json'),JSON.stringify({sources:plan.sources.map(s=>({key:key(s),physical:[s.catalog,s.schema,s.sourceName],actualLocations:locations[key(s)]}))},null,2)+'\n',{mode:0o644,flag:'wx'});
    fs.writeFileSync(path.join(probeRuntime,'probe-entry.mjs'),productProbeEntry(repositoryRoot),{mode:0o644,flag:'wx'});
    run([path.join(repositoryRoot,'webui/node_modules/.bin/esbuild'),path.join(probeRuntime,'probe-entry.mjs'),'--bundle','--platform=node','--format=esm','--target=node20',`--outfile=${path.join(probeRuntime,'probe.mjs')}`]);
    const sourceFingerprints=PRODUCT_FILES.map(name=>({path:`webui/server/proxy/${name}`,sha256:sha(fs.readFileSync(path.join(repositoryRoot,'webui/server/proxy',name)))}));
    if (canonical(sourceFingerprints)!==canonical(plan.productHelperSources)) throw new Error('Product helper source changed after plan review');
    const probeProject=plan.project+'-view-probe';
    const probe=['docker','compose','-p',probeProject,'-f',path.join(repositoryRoot,PROBE_COMPOSE)];
    const env={...process.env,LUCY_H42_VIEW_RUNTIME:path.resolve(probeRuntime),LUCY_H42_DATA_PROJECT:plan.project,LUCY_H42_PROBE_IMAGE:probeImage};let result;
    try {result=run(probe.concat(['run','--rm','--no-deps','-T','probe']),{env,timeout:180000,maxBuffer:16*1024*1024});}
    finally {run(probe.concat(['down','--remove-orphans']),{env,timeout:30000});}
    const proof=JSON.parse(result.stdout.toString().trim());
    if (proof.proofs?.length!==4 || new Set(proof.proofs.map(p=>p.source)).size!==4
      || plan.sources.some(s=>!proof.proofs.some(p=>p.source===key(s) && /^[a-f0-9]{64}$/.test(p.sourceProof) && p.partitions===2))) throw new Error('Real product helper proof omitted a fixed source');
    ledger.productProbe={...proof,imageId:image.Id,networkId:network.Id,bundleSha256:sha(fs.readFileSync(path.join(probeRuntime,'probe.mjs'))),sourceFingerprints,
      configSha256:sha(fs.readFileSync(path.join(probeRuntime,'frozen-config.json'))),hmsObservationSha256:sha(fs.readFileSync(path.join(probeRuntime,'probe-input.json')))};
    for (const source of plan.sources) {
      for (const partition of source.partitions) {
        if (actualLocation(source,partition)!==locations[key(source)][partition.value]) throw new Error('HMS changed during the product probe');
        for (const [name,hash] of Object.entries(partition.files)) if (sha(hdfsBytes(`${partition.location}/${name}`))!==hash || sha(hdfsBytes(`${partition.snapshotLocation}/${name}`))!==hash) throw new Error('Frozen bytes changed during probe');
      }
      const names=source.columns.map(c=>c.name),physical=[source.catalog,source.schema,source.sourceName].map(q).join('.');
      const rows=(await sql(`SELECT ${names.map(q).join(',')} FROM ${physical} LIMIT ${source.syntheticRows+1}`)).map(row=>names.map(name=>row[name]));
      const oracle=oracles.get(key(source)),comparison=compareRows(rows,names,oracle,names,Object.fromEntries(source.columns.map(c=>[c.name,c.type])),true);
      if (comparison.verdict!=='PASS') throw new Error('Fixed source independent original-asset multiset did not match');
      ledger.sources[key(source)]={status:'QUALIFIED_PHYSICAL_VIEW',comparison,fileHashesVerified:true,partitionCount:source.partitions.length,
        sourceProof:proof.proofs.find(p=>p.source===key(source)).sourceProof,publication:'NOT_RUN',fullDetailRetrieval:'NOT_RUN'};
      writeLedger(ledgerFile,ledger);
    }
    ledger.status='PHYSICAL_VIEWS_QUALIFIED';ledger.completedAt=new Date().toISOString();ledger.configCandidate={path:path.join(probeRuntime,'frozen-config.json'),sha256:ledger.productProbe.configSha256,published:false};
    ledger.metadataConnectionCandidate=plan.metadataConnectionCandidate;ledger.originalCustomerSnapshotClaimed=false;
    writeLedger(ledgerFile,ledger);return ledger;
  } catch (error) {ledger.status='FAILED';ledger.errorType=error.name;ledger.reason=error.message;writeLedger(ledgerFile,ledger);throw error;}
  finally {await connection?.end();}
}

async function main() {
  const opts={},args=process.argv.slice(2);
  for(let i=0;i<args.length;i++){const name=args[i];if(!name.startsWith('--'))throw new Error('Expected named options');opts[name]=name==='--apply'?true:args[++i];if(opts[name]===undefined)throw new Error('Missing named option value');}
  for(const name of ['--materialization-plan','--materialization-ledger','--snapshot-name'])if(!opts[name])throw new Error('Required: '+name);
  const probeImage=opts['--probe-image']??IMAGE, probeImageId=opts['--probe-image-id']??IMAGE_ID;
  for(const name of ['--materialization-plan','--materialization-ledger'])if(!rejectSymlink(opts[name],name)?.isFile())throw new Error('Input metadata must be a regular file');
  if(opts['--apply']) {
    for(const name of ['--review-plan','--confirm-project','--ledger','--probe-runtime','--python','--doris-port'])if(!opts[name])throw new Error('Apply required: '+name);
    assertLocalApplyPreconditions({ledgerFile:path.resolve(opts['--ledger']),probeRuntime:path.resolve(opts['--probe-runtime']),python:opts['--python'],passwordFile:opts['--doris-password-file']});
    if(!rejectSymlink(opts['--review-plan'],'Review plan')?.isFile())throw new Error('Review plan must be a regular file');
  }
  const materialization=load(opts['--materialization-plan']),materializationLedger=load(opts['--materialization-ledger']);
  const plan=buildFixedViewsPlan({materialization,materializationLedger,snapshotName:opts['--snapshot-name'],hs2ConnectionId:opts['--hs2-connection-id']??'h42-hs2',probeImage,probeImageId});
  if(!opts['--apply']) {if(!opts['--out'])throw new Error('Review requires a fresh --out');fs.writeFileSync(opts['--out'],JSON.stringify(plan,null,2)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify({action:'REVIEW_PLAN',sources:4,partitions:8,syntheticRows:plan.syntheticRows,planFingerprint:plan.planFingerprint,stateModified:false}));return;}
  const ledger=await applyFixedViews(plan,materialization,{ledgerFile:path.resolve(opts['--ledger']),reviewedPlan:load(opts['--review-plan']),confirmProject:opts['--confirm-project'],probeRuntime:path.resolve(opts['--probe-runtime']),python:opts['--python'],dorisPort:opts['--doris-port'],passwordFile:opts['--doris-password-file'],probeImage,probeImageId});
  console.log(JSON.stringify({status:ledger.status,qualifiedSources:Object.keys(ledger.sources).length,publication:'NOT_RUN',fullDetailRetrieval:'NOT_RUN'}));
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{console.error(error.message);process.exitCode=1;});
