import { readFile,writeFile,mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const base='http://127.0.0.1:55246';
const repo=fileURLToPath(new URL('../../',import.meta.url));
const cookies=JSON.parse(await readFile('/private/tmp/lucy-metric-v042-uat-private/cookies.json','utf8'));
const records=[]; const assertions=[];
const compose=['compose','--env-file','/dev/null','-p','lucy-metric-v042-uat','-f','deploy/compose/docker-compose.demo.yml','-f','deploy/compose/docker-compose.metric-catalog-uat.yml'];
function container(code){return execFileSync('docker',[...compose,'exec','-T','lucy','node','-e',code],{cwd:repo,env:{...process.env,LUCY_CONTENT_ROOT:'/data/lucy/config'},encoding:'utf8'});}
async function request(method,path,body,identity='admin'){
  const t=performance.now();
  const response=await fetch(base+path,{method,headers:{origin:base,...(identity?{cookie:cookies[identity]}:{}),...(body!==undefined?{'content-type':'application/json'}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})});
  const data=await response.json();
  const result={method,path,identity:identity||'anonymous',status:response.status,ms:+(performance.now()-t).toFixed(2),body:data};records.push(result);return result;
}
function check(id,expected,observed,ok){assertions.push({id,expected,observed,pass:Boolean(ok)});}
const metric=(name,extra={})=>({name,domain:'mcatqa',display_name:`隔离验证 ${name}`,description:'仅用于本轮真实Docker指标验证。',synonyms:[],governance:{owner:'指标UAT',status:'draft'},binding:{status:'unbound'},...extra});
const list=await request('GET','/api/metrics');
check('admin-readable',200,list.status,list.status===200);
const noSession=await request('GET','/api/metrics',undefined,null);
check('anonymous-denied',401,noSession.status,noSession.status===401);
const opsRead=await request('GET','/api/metrics',undefined,'ops');
check('ops-readable',200,opsRead.status,opsRead.status===200);
const ownerCreate=await request('POST','/api/metrics',metric('crud'));
check('admin-create',201,ownerCreate.status,ownerCreate.status===201);
for (const [method,path,body] of [
  ['POST','/api/metrics',metric('ops_forbidden')],
  ['PUT','/api/metrics/mcatqa.crud',metric('crud',{description:'Ops不得写入'})],
  ['DELETE','/api/metrics/mcatqa.crud',undefined],
  ['POST','/api/metrics/import-csv',{dryRun:true,rows:[{display_name:'Ops导入',domain:'mcatqa',description:'不允许写入',owner:'UAT'}]}]
]) {const r=await request(method,path,body,'ops');check(`ops-denied-${method}-${path}`,403,r.status,r.status===403);}
const duplicate=await request('POST','/api/metrics',metric('crud'));
check('duplicate-create',409,duplicate.status,duplicate.status===409);
const invalid=await request('POST','/api/metrics',metric('invalid_bound',{binding:{status:'bound'}}));
check('invalid-bound-rejected',400,invalid.status,invalid.status===400);
const full=metric('format_roundtrip',{metric_type:'ratio',datatype:'Decimal',format:{type:'percentage',decimal_places:2,unit:'%'}});
const format=await request('POST','/api/metrics',full);
const saved=format.body.data?.item;
check('SC01-canonical-fields-roundtrip','metric_type/datatype/format preserved',saved,saved?.metric_type==='ratio'&&saved?.datatype==='Decimal'&&saved?.format?.decimal_places===2);
const nullable=await request('POST','/api/metrics',metric('nullable',{governance:{status:'draft',owner:'UAT',deprecated_reason:null,replaced_by:null}}));
check('SC01-null-governance-accepted',201,nullable.status,nullable.status===201);

for(const [name,status] of [['protected_certified','certified'],['protected_deprecated','deprecated']]) await request('POST','/api/metrics',metric(name,{governance:{owner:'受保护原负责人',status}}));
const rows=[
  {display_name:'正常导入',name:'import_valid',domain:'mcatqa',description:'合法口径',owner:'UAT',source:{sheet:'合成UAT',row:2}},
  {display_name:'认证保护',name:'protected_certified',domain:'mcatqa',description:'不得覆盖',owner:'UAT',source:{sheet:'合成UAT',row:3}},
  {display_name:'弃用保护',name:'protected_deprecated',domain:'mcatqa',description:'不得覆盖',owner:'UAT',source:{sheet:'合成UAT',row:4}}
];
const contextFingerprint=createHash('sha256').update(JSON.stringify(rows)).digest('hex');
const payload={rows,conflictPolicy:'overwrite_draft_only',contextFingerprint,dryRun:true};
const before=await request('GET','/api/metrics');
const preview=await request('POST','/api/metrics/import-csv',payload);
const afterPreview=await request('GET','/api/metrics');
check('preflight-zero-write','same item ids',afterPreview.body.data?.items?.length,before.body.data?.items?.length===afterPreview.body.data?.items?.length);
check('preflight-protected','created=1 protected=2',preview.body.data?.summary,preview.body.data?.summary?.created===1&&preview.body.data?.summary?.protected===2);
const commit=await request('POST','/api/metrics/import-csv',{...payload,dryRun:false,previewToken:preview.body.data?.previewToken});
check('import-commit',1,commit.body.data?.summary?.created,commit.status===200&&commit.body.data?.summary?.created===1);
const protectedRead=await request('GET','/api/metrics/mcatqa.protected_certified');
check('certified-remains-protected','受保护原负责人',protectedRead.body.data?.item?.governance,protectedRead.body.data?.item?.governance?.owner==='受保护原负责人');

const staleRows=[{display_name:'并发认证保护',name:'stale_draft',domain:'mcatqa',description:'导入候选',owner:'UAT'}];
await request('POST','/api/metrics',metric('stale_draft'));
const stalePayload={rows:staleRows,dryRun:true,conflictPolicy:'overwrite_draft_only',contextFingerprint:'stale-candidate-uat'};
const stalePreview=await request('POST','/api/metrics/import-csv',stalePayload);
await request('PUT','/api/metrics/mcatqa.stale_draft',metric('stale_draft',{governance:{owner:'先前认证者',status:'certified'}}));
const staleCommit=await request('POST','/api/metrics/import-csv',{...stalePayload,dryRun:false,previewToken:stalePreview.body.data?.previewToken});
check('stale-preflight-rejected',409,staleCommit.status,staleCommit.status===409);

const spec=await readFile(new URL('../../docs/specs/lucy-20261211-metric-catalog-schema-spec.md',import.meta.url),'utf8');
const golden=spec.match(/```yaml\n([\s\S]*?)```/)[1].replace('domain: sales','domain: mcatgolden').replaceAll('sales.profit_margin','mcatgolden.profit_margin');
const goldenPath='/data/lucy/config/metrics/mcatgolden.yaml';
container(`const fs=require('node:fs');const p=${JSON.stringify(goldenPath)};if(fs.existsSync(p))throw new Error('fixture already exists');fs.writeFileSync(p,Buffer.from(${JSON.stringify(Buffer.from(golden).toString('base64'))},'base64'));`);
try{
  const loaded=await request('GET','/api/metrics');
  const relevant={items:loaded.body.data?.items?.filter(row=>row.id==='mcatgolden.profit_margin'),errors:loaded.body.data?.errors?.filter(row=>row.file?.includes('mcatgolden'))};
  check('SC01-golden-yaml-load','canonical Spec01 golden readable',relevant,relevant.items?.length===1&&!relevant.errors?.length);
}finally{container(`require('node:fs').unlinkSync(${JSON.stringify(goldenPath)})`);}
await mkdir(new URL('./evidence/',import.meta.url),{recursive:true});
const output={executedAt:new Date().toISOString(),base,project:'lucy-metric-v042-uat',kind:'real-compose-api-only',records,assertions,summary:{passed:assertions.filter(a=>a.pass).length,failed:assertions.filter(a=>!a.pass).length},credentialsIncluded:false};
await writeFile(new URL('./evidence/claude-api-uat.json',import.meta.url),JSON.stringify(output,null,2));
console.log(JSON.stringify({kind:output.kind,summary:output.summary,assertions,artifact:'inbox/metric-docker-uat/evidence/claude-api-uat.json',credentialsIncluded:false}));
process.exitCode=output.summary.failed?1:0;
