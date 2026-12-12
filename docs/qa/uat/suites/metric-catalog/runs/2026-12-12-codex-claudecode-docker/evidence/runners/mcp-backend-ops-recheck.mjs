import { readFile,writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const WEB='http://127.0.0.1:55246';
const cookies=JSON.parse(await readFile('/private/tmp/lucy-metric-v042-uat-private/cookies.json','utf8'));
const sha=text=>createHash('sha256').update(text).digest('hex');
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const report={at:new Date().toISOString(),scope:'Only authenticated Ops import authorization retry; original 401 attempts remain in backend-final-revalidation-attempt1.json',requests:[],checks:[]};
const check=(id,pass,detail={})=>report.checks.push({id,result:pass?'PASS':'FAIL',...detail});
function safe(value){if(Array.isArray(value))return value.map(safe);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,key==='previewToken'?{present:typeof item==='string',sha256:typeof item==='string'?sha(item):null}:safe(item)]));return value;}
async function api(identity,method,route,body){const start=performance.now();const response=await fetch(WEB+route,{method,headers:{origin:WEB,cookie:cookies[identity],...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(20_000)});const json=await response.json();report.requests.push({identity,method,route,status:response.status,ms:Math.round((performance.now()-start)*100)/100,body:route==='/api/metrics'?{ok:json.ok,counts:json.data?.counts}:safe(json)});return {status:response.status,json};}
async function collection(){const result=await api('admin','GET','/api/metrics');if(result.status!==200||!Array.isArray(result.json.data?.items))throw new Error('Admin snapshot unavailable');const data=result.json.data;const normalized={items:[...data.items].sort((a,b)=>a.id.localeCompare(b.id)),domains:[...(data.domains??[])].sort((a,b)=>String(a.domain).localeCompare(String(b.domain))),counts:data.counts,errors:[...(data.errors??[])].sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))};return {sha256:sha(JSON.stringify(canonical(normalized))),counts:data.counts,ownedIds:data.items.filter(item=>item.domain==='mcatbackend').map(item=>item.id)};}
try{
  const session=await api('ops','GET','/api/auth/me');const principal=session.json.data?.me??session.json.data;
  check('ops-session-authenticated-as-operator',session.status===200&&principal?.role==='operator',{status:session.status,principal:principal?{id:principal.id,role:principal.role,enabled:principal.enabled}:null,error:session.json.error});
  if(session.status!==200||principal?.role!=='operator')throw new Error('Ops authentication prerequisite not met; no import retries sent');
  report.before=await collection();
  const body={rows:[{display_name:'Backend Ops授权复验',name:'ops_guard',domain:'mcatbackend',description:'仅预检和必拒绝提交，不写指标。',owner:'Backend UAT'}],dryRun:true,conflictPolicy:'skip',allowPartial:false,contextFingerprint:'backend-ops-retry-v1'};
  const preview=await api('admin','POST','/api/metrics/import-csv',body);
  check('admin-preview-valid-and-zero-write',preview.status===200&&preview.json.data?.summary?.created===1&&!preview.json.data?.blocked,{status:preview.status,summary:preview.json.data?.summary});
  if(preview.status!==200||typeof preview.json.data?.previewToken!=='string')throw new Error('Admin preflight unavailable');
  const deniedPreview=await api('ops','POST','/api/metrics/import-csv',body);check('authenticated-ops-preflight-denied',deniedPreview.status===403,{status:deniedPreview.status,error:deniedPreview.json.error});
  const deniedCommit=await api('ops','POST','/api/metrics/import-csv',{...body,dryRun:false,previewToken:preview.json.data.previewToken});check('authenticated-ops-commit-denied',deniedCommit.status===403,{status:deniedCommit.status,error:deniedCommit.json.error});
  report.after=await collection();check('api-collection-zero-write',report.before.sha256===report.after.sha256,{beforeSha256:report.before.sha256,afterSha256:report.after.sha256});
}catch(error){report.checks.push({id:'runner-exception',result:'BLOCKED',message:error.message});}
report.summary={pass:report.checks.filter(item=>item.result==='PASS').length,fail:report.checks.filter(item=>item.result==='FAIL').length,blocked:report.checks.filter(item=>item.result==='BLOCKED').length};report.verdict=report.summary.fail?'FAIL':report.summary.blocked?'BLOCKED':'PASS';
let text=JSON.stringify(report,null,2);const secrets=Object.values(cookies).filter(value=>typeof value==='string'&&value.length>10);for(const secret of secrets)text=text.split(secret).join('[REDACTED_PRIVATE_CREDENTIAL]');
const final=JSON.parse(text);final.credentialScan={exactPrivateValuesChecked:secrets.length,exactPrivateValuesRemaining:secrets.filter(secret=>text.includes(secret)).length,credentialHeaderKeysPresent:/"(?:authorization|cookie|mcp-session-id|session_id)"\s*:/i.test(text)};
await writeFile(new URL('./evidence/backend-ops-recheck.json',import.meta.url),JSON.stringify(final,null,2));console.log(JSON.stringify({verdict:report.verdict,summary:report.summary,zeroWriteVerified:report.before?.sha256===report.after?.sha256&&Boolean(report.before),credentialsPrinted:false}));if(report.verdict!=='PASS')process.exitCode=1;
