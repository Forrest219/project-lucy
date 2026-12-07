import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
const web = process.env.WRC_WEB;
const roleId = 'uat_role_wrc_200';
const path = '/api/admin/roles/' + roleId;
const login = await fetch(web + '/api/auth/login', {
  method:'POST', headers:{'content-type':'application/json'}, body:readFileSync(process.env.WRC_PRIVATE + '/login.json'),
  signal:AbortSignal.timeout(30000)
});
if (login.status !== 200) throw new Error('login ' + login.status);
const cookie = login.headers.getSetCookie().map(s => s.split(';')[0]).join('; ');
const out = process.argv[2];
async function call(method, route, body) {
  const t0 = performance.now();
  try {
    const r = await fetch(web + route, {
      method, headers:{'content-type':'application/json',origin:web,cookie},
      ...(body?{body:JSON.stringify(body)}:{}), signal:AbortSignal.timeout(60000)
    });
    const text=await r.text();
    const wallMs=performance.now()-t0;
    let json;
    try {json=JSON.parse(text)} catch {}
    return {status:r.status, bytes:Buffer.byteLength(text), wallMs, json};
  } catch (error) {return {status:0,wallMs:performance.now()-t0,error:error.name};}
}
function put(phase, sample, r, fields={}) {
  const record={phase,sample,time:new Date().toISOString(),status:r.status,wallMs:r.wallMs,
    bytes:r.bytes,code:r.json?.error?.code ?? r.json?.data?.failure?.error?.code,error:r.error,...fields};
  console.log(JSON.stringify(record));
  appendFileSync(out,JSON.stringify(record)+'\n');
}
const detail = await call('GET',path);
const baseline = detail.json?.data;
if (detail.status !== 200 || !baseline?.role?.allow || !baseline.baseObjectVersion) throw new Error('Role detail unavailable');
const role = {...baseline.role,permission_model_version:2};
const selector = role.allow.tableSelectors.find(s=>s.row_access==='scoped');
if (selector?.names?.length !== 200) throw new Error('expected 200 scoped tables');
const tables = selector.names.map(name=>({connection:selector.connection,schema:selector.schema,name}));
const preview = (draft, display=false) => call('POST','/api/admin/roles/preview-row-policy',{
  roleId, role:draft, tables, operation:'role.patch', ...(!display?{confirmationOnly:true}:{})
});
function changedRole() {
  const draft = structuredClone(role);
  draft.allow.tableSelectors.find(s=>s.row_access==='scoped').row_policy.predicates[0].value=0;
  return draft;
}
const phase = process.argv[3] ?? 'preview';
const count = +process.argv[4] || 40;
if (phase === 'official-preview') {
  const container=process.env.UAT_LUCY_CONTAINER;
  if (container!=='lucy-wrc03-e59-lucy-1') throw new Error('unexpected fixture container');
  const fixture=readFileSync(process.env.WRC_EV+'/trace-fixture.cjs');
  function trace(mode) {
    return JSON.parse(execFileSync('docker',['exec','-i',container,'node','-',mode],{input:fixture,timeout:30000}).toString());
  }
  let batch=0;
  for(const display of [false,true]) {
    let valid=0;
    let attempt=0;
    const phase=display?'warm-preview-display':'warm-preview-confirmation';
    for(let warm=0;warm<3;warm++) {
      const r=await preview(changedRole(),display);
      const c=r.json?.data?.confirmation;
      put('warmup',warm,r,{display,affectedTables:c?.affectedTables?.length,affectedAgents:c?.affectedAgentIds?.length});
      if (r.status!==200 || c?.affectedTables?.length!==200 || c?.affectedAgentIds?.length!==20) {
        throw new Error('fixture does not produce exactly 200 tables × 20 reachable agents');
      }
    }
    while(valid<count && attempt<120) {
      batch++;
      const before=trace('topup');
      const measured=[];
      for(let i=0;i<Math.min(5,count-valid);i++) {
        const r=await preview(changedRole(),display);
        measured.push({r,attempt:++attempt,finishedAt:new Date().toISOString()});
      }
      const after=trace('count');
      const traceValid=before.after>=550000 && after.after>=550000;
      for(const {r,attempt,finishedAt} of measured) {
        const c=r.json?.data?.confirmation;
        const validSample=traceValid && r.status===200 && r.json?.data?.ok===true && c?.affectedTables?.length===200 && c?.affectedAgentIds?.length===20 && Boolean(c?.previewProof);
        if(validSample) valid++;
        put(phase,attempt,r,{batch, finishedAt, previewOk:r.json?.data?.ok===true, proof:Boolean(c?.previewProof),
          affectedTables:c?.affectedTables?.length, affectedAgents:c?.affectedAgentIds?.length,
          traceSeeded:before.after-before.before,traceBefore:before.after,traceAfter:after.after,validSample});
      }
    }
    if(valid<count) process.exitCode=1;
  }
} else if (phase === 'preview') {
  for (const display of [false,true]) {
    for (let index=-3;index<count;index++) {
      const r=await preview(changedRole(),display);
      const c=r.json?.data?.confirmation;
      put(index<0?'warmup':display?'warm-preview-display':'warm-preview-confirmation',index,r,{
        previewOk:r.json?.data?.ok===true, proof:Boolean(c?.previewProof), affectedTables:c?.affectedTables?.length,
        affectedAgents:c?.affectedAgentIds?.length, display
      });
    }
  }
 } else if (phase === 'fixture') {
  const draft=structuredClone(role);
  const scoped=draft.allow.tableSelectors.find(s=>s.row_access==='scoped');
  scoped.names=Array.from({length:200},(_,i)=>'t_'+String(2801+i).padStart(5,'0'));
  const identities=[...new Set([...selector.names,...scoped.names])].map(name=>({connection:selector.connection,schema:selector.schema,name}));
  const pre=await call('POST','/api/admin/roles/preview-row-policy',{roleId,role:draft,tables:identities,operation:'role.patch',confirmationOnly:true});
  const rowPolicyConfirmation=pre.json?.data?.confirmation;
  put('fixture-preview',0,pre,{affectedTables:rowPolicyConfirmation?.affectedTables?.length,affectedAgents:rowPolicyConfirmation?.affectedAgentIds?.length});
  if (!rowPolicyConfirmation) throw new Error('fixture preview not confirmed');
  const body={baseObjectVersion:baseline.baseObjectVersion,patch:{allow:draft.allow},rowPolicyConfirmation};
  const dry=await call('PATCH',path,{...body,dryRun:true});
  put('fixture-dry',0,dry,{hasPreview:Boolean(dry.json?.data?.previewToken),gate:dry.json?.data?.gate?.decision});
  if (!dry.json?.data?.previewToken) throw new Error('fixture RACS preview missing');
  const result=await call('PATCH',path,{...body,dryRun:false,operationId:randomUUID(),previewToken:dry.json.data.previewToken});
  put('fixture-commit',0,result,{runtimeAck:result.json?.data?.runtimeAck===true});
  if (result.status!==200 || result.json?.data?.runtimeAck!==true) process.exitCode=1;
} else if (phase === 'save') {
  for (let index=0;index<count;index++) {
    const d=await call('GET',path);
    const current=d.json?.data;
    if (!current?.baseObjectVersion) {put('baseline-unavailable',index,d); continue;}
    const draft={...current.role,permission_model_version:2};
    draft.description='UAT WRC-03 save sample ' + (index%2);
    const scoped=draft.allow.tableSelectors.find(s=>s.row_access==='scoped');
    scoped.row_policy.predicates[0].value=scoped.row_policy.predicates[0].value===1?0:1;
    const pre=await preview(draft);
    const confirmation=pre.json?.data?.confirmation;
    if (!confirmation?.previewProof) {put('confirmation-unavailable',index,pre); continue;}
    const body={baseObjectVersion:current.baseObjectVersion,patch:{description:draft.description,allow:draft.allow},
      rowPolicyConfirmation:confirmation};
    const dry=await call('PATCH',path,{...body,dryRun:true});
    if (!dry.json?.data?.previewToken) {put('racs-preview-unavailable',index,dry); continue;}
    const operationId=randomUUID();
    const result=await call('PATCH',path,{...body,dryRun:false,previewToken:dry.json.data.previewToken,operationId});
    put('save-with-proof',index,result,{operationId,persisted:result.json?.data?.persisted===true,
      runtimeAck:result.json?.data?.runtimeAck===true,affectedAgents:confirmation.affectedAgentIds?.length,
      affectedTables:confirmation.affectedTables?.length});
  }
}
