import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// Prepared only. Execution is reserved for root's exclusive performance window.
export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const META = new URL('./perf-fixture-metadata.json', import.meta.url);
export const COMPOSE = ['compose', '--env-file', '/dev/null', '-p', 'lucy-metric-v042-uat',
  '-f', 'deploy/compose/docker-compose.demo.yml', '-f', 'deploy/compose/docker-compose.metric-catalog-uat.yml'];
export const ENV = { ...process.env, LUCY_CONTENT_ROOT: '/data/lucy/config', LUCY_METRICS_MCP_ENABLED: '1' };

export async function command(args, input = '') {
  return await new Promise((resolve, reject) => {
    const p = spawn('docker', args, { cwd: ROOT, env: ENV, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { err += d; });
    p.on('error', reject);
    p.on('close', code => code === 0 ? resolve(out) : reject(new Error(`Docker command failed (${code}): ${err.slice(-1200)}`)));
    p.stdin.end(input);
  });
}

export async function runtimeIdentity() {
  const cid = (await command([...COMPOSE, 'ps', '-q', 'lucy'])).trim();
  if (!/^[a-f0-9]{12,64}$/.test(cid)) throw new Error('Expected exactly one running Lucy container');
  // Deliberately do not inspect Config.Env or any credentials.
  const fmt = '{{json .Id}}\n{{json .Image}}\n{{json .State.StartedAt}}\n{{json .HostConfig.NanoCpus}}\n{{json .HostConfig.Memory}}\n{{json (index .Config.Labels "com.docker.compose.project")}}\n{{json (index .Config.Labels "io.lucy.uat.source-head")}}';
  const [id, image, startedAt, nanoCpus, memory, project, sourceHead] = (await command(['inspect', '--format', fmt, cid])).trim().split('\n').map(JSON.parse);
  if (project !== 'lucy-metric-v042-uat') throw new Error('Refused a different Compose project');
  if (sourceHead !== '6318230a2123b7980befc323a9c529e3b21676bb') throw new Error('Refused a different candidate source head');
  if (!(nanoCpus > 0 && nanoCpus <= 2e9 && memory > 0 && memory <= 4294967296)) throw new Error('BLOCKED: actual resource limits must be nonzero and <=2 CPU /4GiB');
  return { id, image, startedAt, nanoCpus, memory, project, sourceHead };
}

// Runs in the real container, with the same YAML parser and actual filesystem.
// It never imports the server, reads access.yaml, or clears product caches.
export function containerMain() {
  return String.raw`
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire('/app/webui/package.json');
const yaml = require('yaml');
const OP = __OP__;
const ARG = __ARG__;
const root='/data/lucy/config', metrics=path.join(root,'metrics'), semantic=path.join(root,'semantic-layer');
const backup='/data/lucy/uat-mcat-perf-backup', manifest=path.join(backup,'fixture.json');
const digest = b => createHash('sha256').update(b).digest('hex');
const exists = async p => { try { await fs.lstat(p); return true; } catch(e) { if(e.code==='ENOENT') return false; throw e; } };
async function snapshot(dir) {
 const out={};
 async function walk(at,rel='') {
  for(const entry of (await fs.readdir(at,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))) {
   const p=path.join(at,entry.name), r=path.posix.join(rel,entry.name);
   if(entry.isSymbolicLink()) throw new Error('Refuse symlink in performance fixture: '+r);
   if(entry.isDirectory()) await walk(p,r);
   else if(entry.isFile()) { const b=await fs.readFile(p); out[r]={sha256:digest(b),bytes:b.length}; }
  }
 }
 if(await exists(dir)) await walk(dir);
 return out;
}
function same(a,b,label) { if(JSON.stringify(a)!==JSON.stringify(b)) throw new Error('Preservation check failed: '+label); }
async function inventory() {
 const sources=[];
 for(const c of (await fs.readdir(semantic,{withFileTypes:true})).filter(e=>e.isDirectory()&&!e.name.startsWith('.')).sort((a,b)=>a.name.localeCompare(b.name))) {
  const sd=path.join(semantic,c.name,'_schema');
  if(!await exists(sd)) continue;
  for(const f of (await fs.readdir(sd)).filter(f=>f.endsWith('.yaml')).sort()) {
   const parsed=yaml.parse(await fs.readFile(path.join(sd,f),'utf8'));
   if(!parsed||typeof parsed.tables!=='object'||Array.isArray(parsed.tables)) continue;
   for(const table of Object.keys(parsed.tables??{})) sources.push(c.name+'::'+f.slice(0,-5)+'.'+table);
  }
 }
 if(new Set(sources).size!==sources.length) throw new Error('Duplicate semantic source identity');
 return {count:sources.length,identitiesSha256:digest(sources.sort().join('\n'))};
}
async function save(m) { await fs.writeFile(manifest,JSON.stringify(m,null,2)); }
async function check(m) {
 const current=await snapshot(semantic), originals={...current};
 for(const f of Object.keys(m.added)) delete originals[f];
 same(m.originalSemantic,originals,'existing semantic source and overlay bytes');
 same(m.fixtureMetrics,await snapshot(metrics),'exclusive fixture metric directory');
 for(const [f,fact] of Object.entries(m.added)) {
  const actual=current[f];
  const allowed=f===m.togglePath?[fact.sha256,m.brokenToggleSha256]:[fact.sha256];
  if(!actual||!allowed.includes(actual.sha256)) throw new Error('Own fixture changed unexpectedly: '+f);
 }
 const inv=await inventory();
 if(inv.count!==2000) throw new Error('Expected real 2000 semantic sources, saw '+inv.count);
 return inv;
}
if(OP==='install') {
 if(await exists(backup)) throw new Error('Backup exists; inspect or restore before another install');
 if(!await exists(metrics)||!await exists(path.join(semantic,'demo-mysql','_schema'))) throw new Error('Expected existing metric directory and demo-mysql schema');
 const originalMetrics=await snapshot(metrics), originalSemantic=await snapshot(semantic), before=await inventory();
 const needed=2000-before.count;
 if(needed<500) throw new Error('BLOCKED: this dedicated shape requires >=500 additional sources; use existing scale view explicitly instead');
 await fs.mkdir(backup,{recursive:false});
 const m={schema:1,at:new Date().toISOString(),state:'installing',contentRoot:root,originalMetrics,originalSemantic,before,added:{},fixtureMetrics:{},metricsBackup:path.join(backup,'metrics'),scope:'UAT-MCAT-18 local metadata only; not global scale baseline',metricsSchema:'implemented numeric 1; canonical Spec01 compatibility remains a separate known FAIL'};
 await save(m);
 try {
  for(let i=0;i<needed;i+=100) {
   const shard=Math.floor(i/100).toString().padStart(2,'0'), schema='mcat_perf_'+shard, tables={};
   for(let j=i;j<Math.min(i+100,needed);j++) {
    const table='mcat_perf_'+String(j+1).padStart(4,'0');
    tables[table]={table:schema+'.'+table,columns:[{name:'id',type:'number',pk:true},{name:'occurred_at',type:'time'},{name:'amount',type:'number'},{name:'region',type:'string'}]};
    const overlay={name:table,grain:['id'],measures:[{name:'total_amount',expr:'sum(amount)',description:'Synthetic performance metadata; no physical table/query claim'}],segments:[{name:'active_records',expr:'id > 0'}]};
    const rel='demo-mysql/'+table+'.yaml', p=path.join(semantic,rel), text=yaml.stringify(overlay);
    if(await exists(p)) throw new Error('Refuse overwriting '+rel);
    await fs.writeFile(p,text,{flag:'wx'}); m.added[rel]={sha256:digest(text),bytes:Buffer.byteLength(text)};
    if(j===0) { m.togglePath=rel; m.toggleOriginal=text; m.toggleBroken=yaml.stringify({...overlay,measures:[{...overlay.measures[0],name:'missing_total_amount'}]}); m.brokenToggleSha256=digest(m.toggleBroken); }
   }
   const rel='demo-mysql/_schema/'+schema+'.yaml', p=path.join(semantic,rel), text=yaml.stringify({tables});
   if(await exists(p)) throw new Error('Refuse overwriting '+rel);
   await fs.writeFile(p,text,{flag:'wx'}); m.added[rel]={sha256:digest(text),bytes:Buffer.byteLength(text)};
   await save(m);
  }
  await fs.rename(metrics,m.metricsBackup); m.metricsMoved=true; await save(m); await fs.mkdir(metrics);
  for(let d=0;d<5;d++) {
   const domain='mcatperf'+d, items=[];
   for(let k=0;k<100;k++) {
    const n=d*100+k+1, table='mcat_perf_'+String(n).padStart(4,'0'), schema='mcat_perf_'+String(Math.floor((n-1)/100)).padStart(2,'0');
    items.push({id:domain+'.metric_'+String(n).padStart(4,'0'),domain,name:'metric_'+String(n).padStart(4,'0'),display_name:'巡检性能合成指标 '+n,description:'专属元数据性能夹具；禁止据此查询不存在的物理表。',synonyms:['perf_unique_'+n],governance:{status:'certified',owner:'Temporary UAT'},binding:{status:'bound',connection:'demo-mysql',source:schema+'.'+table,measure_ref:'total_amount',default_segments:['active_records'],default_time_dimension:'occurred_at',allowed_dimensions:['region']}});
   }
   const text=yaml.stringify({schema_version:1,domain,display_name:'巡检性能合成域 '+d,metrics:items});
   await fs.writeFile(path.join(metrics,domain+'.yaml'),text,{flag:'wx'});
   m.fixtureMetrics[domain+'.yaml']={sha256:digest(text),bytes:Buffer.byteLength(text)};
   await save(m);
  }
  m.fixtureMetrics=await snapshot(metrics); m.after=await inventory();
  if(m.after.count!==2000) throw new Error('Real source count differs from 2000');
  m.state='installed'; m.fixtureMetricCount=500; await save(m);
  await check(m);
  console.log(JSON.stringify(m));
 } catch(e) {
  // Recover a synchronous setup failure only after checking every touched byte.
  // An abrupt process kill retains the partial manifest for manual inspection.
  m.state='install-failed'; m.error=e.message; await save(m);
  try {
   const current=await snapshot(semantic), originals={...current};
   for(const [f,fact] of Object.entries(m.added)) {
    if(current[f]&&current[f].sha256!==fact.sha256) throw new Error('Refuse rollback over changed fixture '+f);
    delete originals[f];
   }
   same(m.originalSemantic,originals,'setup rollback original semantic bytes');
   if(m.metricsMoved) {
    const actual=await snapshot(metrics);
    for(const f of Object.keys(actual)) if(actual[f].sha256!==m.fixtureMetrics[f]?.sha256) throw new Error('Foreign metric write during setup failure');
    const failed=path.join(backup,'failed-fixture-metrics');
    if(await exists(metrics)) await fs.rename(metrics,failed);
    await fs.rename(m.metricsBackup,metrics);
   }
   for(const f of Object.keys(m.added)) if(await exists(path.join(semantic,f))) await fs.unlink(path.join(semantic,f));
   same(m.originalMetrics,await snapshot(metrics),'setup rollback metrics');
   same(m.originalSemantic,await snapshot(semantic),'setup rollback semantic');
   m.state='install-failed-restored'; m.restoredAt=new Date().toISOString(); await save(m);
  } catch(rollbackError) { m.rollbackError=rollbackError.message; await save(m); }
  throw e;
 }
} else {
 const m=JSON.parse(await fs.readFile(manifest,'utf8'));
 if(OP==='inspect') { const inv=await check(m); console.log(JSON.stringify({...m,verifiedInventory:inv})); }
 else if(OP==='toggle') {
  await check(m);
  if(typeof ARG.broken!=='boolean') throw new Error('toggle requires a boolean');
  const p=path.join(semantic,m.togglePath), st=await fs.stat(p);
  await fs.writeFile(p,ARG.broken?m.toggleBroken:m.toggleOriginal);
  const t=new Date(Math.max(Date.now(),st.mtimeMs+1000)); await fs.utimes(p,t,t);
  console.log(JSON.stringify({changed:m.togglePath,broken:ARG.broken,mtimeMs:(await fs.stat(p)).mtimeMs,sha256:digest(await fs.readFile(p))}));
 } else if(OP==='restore') {
  await check(m); same(m.originalMetrics,await snapshot(m.metricsBackup),'saved original metrics');
  const savedFixture=path.join(backup,'fixture-metrics');
  if(await exists(savedFixture)) throw new Error('Fixture recovery path exists');
  await fs.rename(metrics,savedFixture); await fs.rename(m.metricsBackup,metrics);
  for(const f of Object.keys(m.added)) await fs.unlink(path.join(semantic,f));
  same(m.originalMetrics,await snapshot(metrics),'restored original metrics');
  same(m.originalSemantic,await snapshot(semantic),'restored original semantic-layer');
  m.state='restored'; m.restoredAt=new Date().toISOString(); await save(m); console.log(JSON.stringify(m));
 } else throw new Error('Unknown operation');
}
`;
}

export async function fixture(op, arg = {}) {
  if (!['install', 'inspect', 'toggle', 'restore'].includes(op)) throw new Error('Invalid fixture operation');
  await runtimeIdentity();
  const source = containerMain().replace('__OP__', JSON.stringify(op)).replace('__ARG__', JSON.stringify(arg));
  const data = JSON.parse(await command([...COMPOSE, 'exec', '-T', 'lucy', 'node', '--input-type=module'], source));
  if (op !== 'toggle') await writeFile(META, JSON.stringify(data, null, 2));
  return data;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const op = process.argv[2];
  if (!op) throw new Error('Specify install, inspect or restore; preparation itself never executes Docker');
  const data = await fixture(op);
  console.log(JSON.stringify({operation: op, state: data.state, metrics: data.fixtureMetricCount, sources: data.after?.count, preservationVerified: ['installed', 'restored'].includes(data.state), metadata: fileURLToPath(META)}));
}
