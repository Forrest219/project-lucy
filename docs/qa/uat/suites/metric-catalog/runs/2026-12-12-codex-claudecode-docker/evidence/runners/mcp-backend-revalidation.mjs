import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const mode=process.argv[2]??'prepare';
if(!['prepare','execute'].includes(mode))throw new Error('Mode must be prepare or execute');
const WEB='http://127.0.0.1:55246';
const ROUTE='/api/metrics/import-csv';
const DOMAIN='mcatbackend';
const LIMIT=2*1024*1024;
const root=new URL('./',import.meta.url);
const privateDir='/private/tmp/lucy-metric-v042-uat-private';
const sha=value=>createHash('sha256').update(value).digest('hex');
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const row=(name,extra={})=>({display_name:`Backend 合法 ${name}`,name,domain:DOMAIN,synonyms:'',description:'仅本轮隔离后端重验的合法业务口径。',business_formula:'SUM(业务金额)',owner:'Backend UAT',...extra});
const payload=(rows,extra={})=>({rows,dryRun:true,conflictPolicy:'skip',allowPartial:false,contextFingerprint:'backend-uat-boundary-v1',...extra});

function boundary(target,extra={}){
  const rows=Array.from({length:400},(_,index)=>row(`bytes_${String(index).padStart(4,'0')}`,{description:'口'.repeat(1500),business_formula:'F'.repeat(400)}));
  const body=payload(rows,extra);
  let remaining=target-Buffer.byteLength(JSON.stringify(body),'utf8');
  if(remaining<0)throw new Error('Boundary base exceeds target');
  for(const item of rows){const add=Math.min(1000-item.business_formula.length,remaining);item.business_formula+='F'.repeat(add);remaining-=add;}
  if(remaining!==0)throw new Error('Insufficient legal field capacity');
  const raw=JSON.stringify(body);
  if(Buffer.byteLength(raw,'utf8')!==target)throw new Error('Boundary bytes differ');
  return raw;
}
const raw500=JSON.stringify(payload(Array.from({length:500},(_,index)=>row(`row_${String(index).padStart(4,'0')}`))));
const raw501=JSON.stringify(payload(Array.from({length:501},(_,index)=>row(`row_${String(index).padStart(4,'0')}`))));
const rawLimit=boundary(LIMIT);
const rawLimitPlus1=boundary(LIMIT+1);
const fixtureFiles=[['500',raw500],['501',raw501],['2mib',rawLimit],['2mib-plus1',rawLimitPlus1]];

// Local fixture admissibility only: transpile the exact frozen shared Schema,
// resolving its sole library import from the already installed local dependency.
// This never imports server code and cannot make a request or alter runtime state.
const req=createRequire(new URL('../../webui/package.json',import.meta.url));
const ts=req('typescript');
const schemaText=await readFile(new URL('./candidate/webui/shared/metric-schema.ts',import.meta.url),'utf8');
const transpiled=ts.transpileModule(schemaText,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText.replace('from "zod"',`from ${JSON.stringify(pathToFileURL(req.resolve('zod')).href)}`);
const {MetricItemSchema}=await import(`data:text/javascript;base64,${Buffer.from(transpiled).toString('base64')}`);
function validateRows(raw){
  const body=JSON.parse(raw);
  const failures=[];
  for(const [index,item] of body.rows.entries()){
    const input={name:item.name,display_name:item.display_name,domain:item.domain,synonyms:item.synonyms.split(/[、,，;；]/).map(part=>part.trim()).filter(Boolean),description:item.description,business_formula:item.business_formula,governance:{status:'draft',owner:item.owner},binding:{status:'unbound'}};
    const parsed=MetricItemSchema.safeParse(input);
    if(!parsed.success)failures.push({row:index+2,issues:parsed.error.issues});
  }
  return {rawJsonBytes:Buffer.byteLength(raw,'utf8'),sha256:sha(raw),rows:body.rows.length,eachRowSharedSchemaValid:failures.length===0,failures,maxDescriptionCharacters:Math.max(...body.rows.map(item=>item.description.length)),maxFormulaCharacters:Math.max(...body.rows.map(item=>item.business_formula.length)),normalizedReserializationBytes:Buffer.byteLength(JSON.stringify(body),'utf8')};
}
const staticReport={at:new Date().toISOString(),mode:'prepare',endpoint:WEB,networkExecuted:false,dockerExecuted:false,domain:DOMAIN,frozenSharedSchemaSha256:sha(schemaText),localZodPackageVersion:req('zod/package.json').version,fixtureAssertions:Object.fromEntries(fixtureFiles.map(([label,raw])=>[label,validateRows(raw)])),coverage:['500合法行预检','501行预检与预检后篡改提交','UTF-8原始JSON恰好2MiB/+1预检，字段均合法','非法顶层/行字段、超Schema长度、同批重复ID','缺失/格式篡改/内容篡改previewToken','预检后内容/上下文/策略改变复用旧摘要','Ops预检与提交拒绝','每请求后完整指标API集合SHA零写'],explicitlyNotRun:['撤销Admin写权限分支；不降权最后Admin、不创建身份。','Excel原始ZIP/公式/合并等前端准入；后端JSON不能重验这些事实。','合法导入commit；本轮只运行预检与必拒绝提交。'],expectationSource:'Frozen metric import contract / UAT-MCAT-14h. Shared Schema is used only to prove fixture fields are legal, never to turn a product failure into an expected success.'};
if(!Object.values(staticReport.fixtureAssertions).every(value=>value.eachRowSharedSchemaValid))throw new Error('Legal fixture failed frozen shared Schema');
if(staticReport.fixtureAssertions['2mib'].rawJsonBytes!==LIMIT||staticReport.fixtureAssertions['2mib-plus1'].rawJsonBytes!==LIMIT+1)throw new Error('Boundary preparation invalid');
if(mode==='prepare'){
  for(const [label,raw] of fixtureFiles)await writeFile(new URL(`./mcp-backend-fixture-${label}.json`,root),raw);
  await writeFile(new URL('./mcp-backend-preparation.json',root),JSON.stringify(staticReport,null,2));
  console.log(JSON.stringify({prepared:true,networkExecuted:false,dockerExecuted:false,fixtures:staticReport.fixtureAssertions,command:'node inbox/metric-docker-uat/mcp-backend-revalidation.mjs execute'}));
  process.exit(0);
}

const prepared=JSON.parse(await readFile(new URL('./mcp-backend-preparation.json',root),'utf8'));
for(const [label,raw] of fixtureFiles){const stored=await readFile(new URL(`./mcp-backend-fixture-${label}.json`,root),'utf8');if(sha(stored)!==sha(raw)||prepared.fixtureAssertions[label].sha256!==sha(raw))throw new Error('Prepared fixture drift; re-review required');}
if(prepared.frozenSharedSchemaSha256!==sha(schemaText))throw new Error('Frozen Schema drift');
const cookies=JSON.parse(await readFile(`${privateDir}/cookies.json`,'utf8'));
const privateValues=Object.values(cookies).filter(value=>typeof value==='string'&&value.length>10);
try{const identityState=JSON.parse(await readFile(`${privateDir}/mcp-identities.json`,'utf8'));privateValues.push(...Object.values(identityState.identities).map(item=>item.token).filter(Boolean));}catch{}
const report={at:new Date().toISOString(),endpoint:WEB,domain:DOMAIN,scope:'Backend JSON boundary/final revalidation only; actual HTTP; zero intended metric writes',staticFixtureAssertions:prepared.fixtureAssertions,requests:[],checks:[],snapshots:[],explicitlyNotRun:staticReport.explicitlyNotRun};
const check=(id,pass,detail={})=>report.checks.push({id,result:pass?'PASS':'FAIL',...detail});
function safe(value){
  if(Array.isArray(value))return value.map(safe);
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,key==='previewToken'?{present:typeof item==='string',sha256:typeof item==='string'?sha(item):null}:safe(item)]));
  return value;
}
async function request(label,body,{identity='admin',raw}={}){
  const actualRaw=raw??JSON.stringify(body);
  const started=performance.now();
  const response=await fetch(WEB+ROUTE,{method:'POST',headers:{origin:WEB,cookie:cookies[identity],'content-type':'application/json'},body:actualRaw,signal:AbortSignal.timeout(30_000)});
  const responseText=await response.text();let json;try{json=JSON.parse(responseText);}catch{json={nonJsonResponse:responseText.slice(0,500)};}
  const observed={label,identity,method:'POST',route:ROUTE,status:response.status,ms:Math.round((performance.now()-started)*100)/100,requestJsonBytes:Buffer.byteLength(actualRaw,'utf8'),requestSha256:sha(actualRaw),requestRowCount:JSON.parse(actualRaw).rows?.length,responseBytes:Buffer.byteLength(responseText,'utf8'),responseSha256:sha(responseText),body:safe(json)};
  report.requests.push(observed);return {status:response.status,json,observed};
}
let baseline;
async function snapshot(label){
  const started=performance.now();const response=await fetch(WEB+'/api/metrics',{headers:{cookie:cookies.admin},signal:AbortSignal.timeout(20_000)});const json=await response.json();
  if(!response.ok||!json.ok||!Array.isArray(json.data?.items))throw new Error('Admin collection snapshot unavailable');
  const normalized={items:[...json.data.items].sort((a,b)=>a.id.localeCompare(b.id)),domains:[...(json.data.domains??[])].sort((a,b)=>String(a.domain).localeCompare(String(b.domain))),counts:json.data.counts,errors:[...(json.data.errors??[])].sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))};
  const entry={label,at:new Date().toISOString(),ms:Math.round((performance.now()-started)*100)/100,sha256:sha(JSON.stringify(canonical(normalized))),counts:json.data.counts,ids:normalized.items.map(item=>item.id),domains:normalized.domains,ownedIds:normalized.items.filter(item=>item.domain===DOMAIN).map(item=>item.id),errorCount:normalized.errors.length};
  report.snapshots.push(entry);
  if(baseline){check(`zero-write-${label}`,entry.sha256===baseline.sha256,{beforeSha256:baseline.sha256,afterSha256:entry.sha256});if(entry.sha256!==baseline.sha256)throw new Error('Unexpected metric collection write/drift; stopped without automatic cleanup');}
  return entry;
}
async function test(label,body,expected,options){
  const result=await request(label,body,options);const data=result.json.data;const error=result.json.error;
  let pass=result.status===expected.status;
  if(expected.code)pass&&=error?.code===expected.code;
  if(expected.limitKind)pass&&=error?.detail?.limitKind===expected.limitKind;
  if(expected.summary)pass&&=Object.entries(expected.summary).every(([key,value])=>data?.summary?.[key]===value);
  if(expected.blocked!==undefined)pass&&=data?.blocked===expected.blocked;
  if(expected.issueCode)pass&&=(data?.rowErrors??[]).filter(issue=>issue.code===expected.issueCode).length>=expected.issueCount;
  check(label,pass,{expected,observed:{status:result.status,code:error?.code,limitKind:error?.detail?.limitKind,summary:data?.summary,blocked:data?.blocked,rowErrors:data?.rowErrors}});
  await snapshot(label);return result;
}
try{
  baseline=await snapshot('before');
  if(baseline.ownedIds.length)throw new Error('Owned namespace already populated; avoid changing expected conflict actions');
  await test('preview-500-legal',null,{status:200,summary:{total:500,created:500,invalid:0},blocked:false},{raw:raw500});
  await test('preview-501-rejected',null,{status:413,code:'METRIC_IMPORT_LIMIT_EXCEEDED',limitKind:'businessRows'},{raw:raw501});
  await test('preview-json-exactly-2mib',null,{status:200,summary:{total:400,created:400,invalid:0},blocked:false},{raw:rawLimit});
  await test('preview-json-2mib-plus1-rejected',null,{status:413,code:'METRIC_IMPORT_LIMIT_EXCEEDED',limitKind:'jsonBytes'},{raw:rawLimitPlus1});
  await test('illegal-top-level-field',payload([row('illegal_top')],{governance:{status:'certified'}}),{status:400,code:'METRIC_SCHEMA_INVALID'});
  await test('illegal-row-field',payload([row('illegal_row',{governance:{status:'certified'}})]),{status:200,summary:{total:1,invalid:1},blocked:true,issueCode:'METRIC_SCHEMA_INVALID',issueCount:1});
  await test('shared-schema-description-too-long',payload([row('description_too_long',{description:'口'.repeat(2001)})]),{status:200,summary:{total:1,invalid:1},blocked:true});
  await test('duplicate-ids-same-batch',payload([row('duplicate'),row('duplicate')]),{status:200,summary:{total:2,invalid:2},blocked:true,issueCode:'METRIC_ID_DUPLICATE',issueCount:2});
  const finalRows=[row('final_guard')];
  const finalBase=payload(finalRows,{contextFingerprint:'backend-file-sheet-map-v1'});
  const preview=await test('valid-preflight-before-final-negatives',finalBase,{status:200,summary:{total:1,created:1,invalid:0},blocked:false});
  const token=preview.json.data?.previewToken;
  if(typeof token!=='string'||!/^mi1:[a-f0-9]{64}$/.test(token))throw new Error('Valid preflight token unavailable');
  await test('commit-without-preview-token',{...finalBase,dryRun:false},{status:409,code:'METRIC_IMPORT_PREVIEW_STALE'});
  const tampered=token.slice(0,-1)+(token.endsWith('0')?'1':'0');
  await test('commit-tampered-preview-token',{...finalBase,dryRun:false,previewToken:tampered},{status:409,code:'METRIC_IMPORT_PREVIEW_STALE'});
  await test('commit-malformed-preview-token',{...finalBase,dryRun:false,previewToken:'not-a-preview-token'},{status:400,code:'METRIC_SCHEMA_INVALID'});
  await test('commit-mutated-501-rows',{...JSON.parse(raw501),dryRun:false,previewToken:token},{status:413,code:'METRIC_IMPORT_LIMIT_EXCEEDED',limitKind:'businessRows'});
  const oversizedCommit=boundary(LIMIT+1,{dryRun:false,previewToken:token});
  await test('commit-mutated-json-exactly-2mib-plus1',null,{status:413,code:'METRIC_IMPORT_LIMIT_EXCEEDED',limitKind:'jsonBytes'},{raw:oversizedCommit});
  await test('commit-injected-row-field',{...finalBase,rows:[{...finalRows[0],binding:{status:'bound',connection:'never-granted'}}],dryRun:false,previewToken:token},{status:409,code:'METRIC_IMPORT_PREVIEW_STALE'});
  await test('commit-duplicate-ids',{...finalBase,rows:[finalRows[0],finalRows[0]],dryRun:false,previewToken:token},{status:409,code:'METRIC_IMPORT_PREVIEW_STALE'});
  const newContext={...finalBase,contextFingerprint:'backend-different-file-sheet-map-v2'};
  const freshContext=await test('valid-preflight-new-context',newContext,{status:200,summary:{total:1,created:1,invalid:0},blocked:false});
  check('context-preview-digest-differs',freshContext.json.data?.previewToken!==token,{oldTokenSha256:sha(token),newTokenSha256:sha(freshContext.json.data?.previewToken??'')});
  await test('commit-old-preview-after-context-change',{...newContext,dryRun:false,previewToken:token},{status:409,code:'METRIC_IMPORT_PREVIEW_STALE'});
  await test('commit-content-differs-from-preview',{...finalBase,rows:[{...finalRows[0],description:'预检后的篡改业务口径。'}],dryRun:false,previewToken:token},{status:409,code:'METRIC_IMPORT_PREVIEW_STALE'});
  await test('commit-conflict-policy-differs-from-preview',{...finalBase,conflictPolicy:'overwrite_draft_only',dryRun:false,previewToken:token},{status:409,code:'METRIC_IMPORT_PREVIEW_STALE'});
  await test('commit-partial-policy-differs-from-preview',{...finalBase,allowPartial:true,dryRun:false,previewToken:token},{status:409,code:'METRIC_IMPORT_PREVIEW_STALE'});
  await test('ops-preflight-denied',finalBase,{status:403},{identity:'ops'});
  await test('ops-commit-denied',{...finalBase,dryRun:false,previewToken:token},{status:403},{identity:'ops'});
  await snapshot('after-all');
}catch(error){report.checks.push({id:'runner-exception',result:'BLOCKED',message:error.message});}
report.summary={pass:report.checks.filter(item=>item.result==='PASS').length,fail:report.checks.filter(item=>item.result==='FAIL').length,blocked:report.checks.filter(item=>item.result==='BLOCKED').length};
report.verdict=report.summary.fail?'FAIL':report.summary.blocked?'BLOCKED':'PASS';
report.zeroWriteVerified=Boolean(baseline)&&report.snapshots.length>1&&report.snapshots.every(item=>item.sha256===baseline.sha256);
let serialized=JSON.stringify(report,null,2);for(const secret of privateValues)serialized=serialized.split(secret).join('[REDACTED_PRIVATE_CREDENTIAL]');
const scan={exactPrivateValuesChecked:privateValues.length,exactPrivateValuesRemaining:privateValues.filter(secret=>serialized.includes(secret)).length,credentialHeaderKeysPresent:/"(?:authorization|cookie|mcp-session-id|session_id)"\s*:/i.test(serialized)};
scan.verdict=scan.exactPrivateValuesRemaining===0&&!scan.credentialHeaderKeysPresent?'PASS':'FAIL';
const final=JSON.parse(serialized);final.credentialScan=scan;
await writeFile(new URL('./evidence/backend-final-revalidation.json',root),JSON.stringify(final,null,2));
console.log(JSON.stringify({verdict:report.verdict,summary:report.summary,zeroWriteVerified:report.zeroWriteVerified,requests:report.requests.length,credentialScan:scan.verdict,credentialsPrinted:false}));
if(report.verdict!=='PASS'||scan.verdict!=='PASS')process.exitCode=1;
