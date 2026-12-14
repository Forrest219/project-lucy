import {readFile,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
const base='http://127.0.0.1:55246', dir='/data/lucy/config/metrics';
const cookie=JSON.parse(await readFile('/private/tmp/lucy-metric-v042-uat-private/cookies.json','utf8')).admin;
const compose=['compose','--env-file','/dev/null','-p','lucy-metric-v042-uat','-f','deploy/compose/docker-compose.demo.yml','-f','deploy/compose/docker-compose.metric-catalog-uat.yml'];
const env={...process.env,LUCY_CONTENT_ROOT:'/data/lucy/config',LUCY_METRICS_MCP_ENABLED:'1'};
const records=[],checks=[];
function run(code){return JSON.parse(execFileSync('docker',[...compose,'exec','-T','--user','0','lucy','node','-e',code],{env,encoding:'utf8'}));}
function stat(names=[]){return run(`const fs=require('fs'),c=require('crypto'); const out={};for(const n of ${JSON.stringify(['',...names])}){const p=${JSON.stringify(dir)}+(n?'/'+n+'.yaml':'');const s=fs.statSync(p);out[n||'directory']={uid:s.uid,gid:s.gid,mode:s.mode&4095,sha256:s.isFile()?c.createHash('sha256').update(fs.readFileSync(p)).digest('hex'):null};}out.tempFiles=fs.readdirSync(${JSON.stringify(dir)}).filter(n=>n.includes('.tmp'));console.log(JSON.stringify(out));`);}
function permissions(mode,files=[]){run(`const fs=require('fs');fs.chownSync(${JSON.stringify(dir)},0,0);fs.chmodSync(${JSON.stringify(dir)},${mode});for(const n of ${JSON.stringify(files)})fs.chownSync(${JSON.stringify(dir)}+'/'+n+'.yaml',0,0);console.log('{}');`);}
function restore(meta){run(`const fs=require('fs'),m=${JSON.stringify(meta)};for(const [n,s] of Object.entries(m)){if(n==='tempFiles')continue;const p=${JSON.stringify(dir)}+(n==='directory'?'':'/'+n+'.yaml');fs.chownSync(p,s.uid,s.gid);fs.chmodSync(p,s.mode);}console.log('{}');`);}
async function req(method,path,body){const t=performance.now();const r=await fetch(base+path,{method,headers:{origin:base,cookie,...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});const v={method,path,status:r.status,ms:performance.now()-t,serverTiming:r.headers.get('server-timing'),body:await r.json()};records.push(v);return v;}
const metric=(name,domain,desc='真实Docker存储故障验证')=>({name,domain,display_name:'存储故障 '+name,description:desc,synonyms:[],governance:{status:'draft',owner:'指标UAT'},binding:{status:'unbound'}});
function check(id,pass,detail){checks.push({id,pass,detail});}
await req('POST','/api/metrics',metric('single','mcatio'));
for(const [name,domain] of [['moving','mcatmovea'],['existing','mcatmoveb'],['first','mcatbatcha'],['second','mcatbatchb']])await req('POST','/api/metrics',metric(name,domain));
const allNames=['mcatio','mcatmovea','mcatmoveb','mcatbatcha','mcatbatchb'];
const original=stat(allNames);
try {
 permissions(0o555);
 const createFail=await req('PUT','/api/metrics/mcatio.single',metric('single','mcatio','创建临时文件失败时不得改旧文件'));
 const after=stat(allNames);
 check('05-temp-create-failure',createFail.status>=400&&after.mcatio.sha256===original.mcatio.sha256&&!after.tempFiles.length,{status:createFail.status,before:original.mcatio.sha256,after:after.mcatio.sha256,temp:after.tempFiles});
}finally{restore(original);}
try {
 permissions(0o1777,['mcatio']);
 const renameFail=await req('PUT','/api/metrics/mcatio.single',metric('single','mcatio','rename失败时不得改旧文件'));
 const after=stat(allNames);
 check('05-rename-failure',renameFail.status>=400&&after.mcatio.sha256===original.mcatio.sha256&&!after.tempFiles.length,{status:renameFail.status,before:original.mcatio.sha256,after:after.mcatio.sha256,temp:after.tempFiles});
}finally{restore(original);}
const retry=await req('PUT','/api/metrics/mcatio.single',metric('single','mcatio','故障解除后的合法重试'));
check('05-restored-legitimate-save',retry.status===200,retry.body);
const moveBefore=stat(allNames);
try {
 permissions(0o1777,['mcatmovea']);
 const moveFail=await req('PUT','/api/metrics/mcatmovea.moving',metric('moving','mcatmoveb'));
 const list=await req('GET','/api/metrics');const ids=list.body.data.items.filter(i=>i.name==='moving').map(i=>i.id);
 const after=stat(allNames);
 check('06-second-rename-failure-atomicity',moveFail.status>=400&&JSON.stringify(ids)===JSON.stringify(['mcatmovea.moving'])&&after.mcatmovea.sha256===moveBefore.mcatmovea.sha256&&after.mcatmoveb.sha256===moveBefore.mcatmoveb.sha256,{status:moveFail.status,ids,before:moveBefore,after});
}finally{restore(moveBefore);}
await req('DELETE','/api/metrics/mcatmoveb.moving');
const moveRetry=await req('PUT','/api/metrics/mcatmovea.moving',metric('moving','mcatmoveb'));
check('06-restored-legitimate-move',moveRetry.status===200,moveRetry.body);
const rows=[{display_name:'首域真实写入',name:'first',domain:'mcatbatcha',description:'首域已写',owner:'指标UAT'},{display_name:'次域真实失败',name:'second',domain:'mcatbatchb',description:'次域应失败',owner:'指标UAT'}];
const p={rows,dryRun:true,conflictPolicy:'overwrite_draft_only',contextFingerprint:'storage-fault-cross-domain-v1'};
const preview=await req('POST','/api/metrics/import-csv',p); const batchBefore=stat(allNames);
try {
 permissions(0o1777,['mcatbatchb']);
 const partial=await req('POST','/api/metrics/import-csv',{...p,dryRun:false,previewToken:preview.body.data.previewToken});
 const after=stat(allNames);const receipts=partial.body.data?.rows||partial.body.data?.results||[];
 const report=partial.body.error?.detail?.report;
 check('15g-second-domain-failure-truthful-receipt',partial.status===500&&partial.body.error?.code==='METRIC_IMPORT_WRITE_FAILED'&&JSON.stringify(report?.receipt?.writtenIds)===JSON.stringify(['mcatbatcha.first'])&&JSON.stringify(report?.receipt?.failedIds)===JSON.stringify(['mcatbatchb.second'])&&after.mcatbatcha.sha256!==batchBefore.mcatbatcha.sha256&&after.mcatbatchb.sha256===batchBefore.mcatbatchb.sha256,{status:partial.status,body:partial.body,before:batchBefore,after,receipts});
}finally{restore(batchBefore);}
const redo=await req('POST','/api/metrics/import-csv',p);
const commit=await req('POST','/api/metrics/import-csv',{...p,dryRun:false,previewToken:redo.body.data.previewToken});
check('15g-restored-retry',commit.status===200,commit.body);
const result={at:new Date().toISOString(),kind:'real Docker API + actual POSIX permission failures; no mocks',faultMechanism:'directory0555 prevents temp creation; root-owned sticky1777 directory with root-owned target blocks final rename by actual non-root product user, while other domain rename succeeds',records,checks,summary:{passed:checks.filter(c=>c.pass).length,failed:checks.filter(c=>!c.pass).length},credentialsIncluded:false};
await writeFile(new URL('./evidence/storage-fault-uat.json',import.meta.url),JSON.stringify(result,null,2)+'\n'); console.log(JSON.stringify({summary:result.summary,checks:checks.map(({id,pass})=>({id,pass}))}));
