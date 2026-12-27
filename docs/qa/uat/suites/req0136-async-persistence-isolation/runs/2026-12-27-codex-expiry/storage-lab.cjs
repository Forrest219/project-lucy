const fs=require("node:fs"),assert=require('node:assert/strict'),DB=require('better-sqlite3');
const lab='/lab136';
const mount=fs.readFileSync('/proc/self/mountinfo','utf8').split('\n').find(x=>x.includes(" /data/lucy "));
assert(mount.split(" ")[5].split(",").includes("ro"));
const stat=()=>fs.statfsSync(lab);
assert(stat().type===0x01021994 && stat().blocks*stat().bsize===67108864);
fs.writeFileSync(lab+'/ktx.yaml','connections: {}\n');
process.env.LUCY_AUDIT_TEST_FAULTS="0";
(async()=>{
const {register}=await import('tsx/esm/api');register();
const {runWrite,closeWriter}=await import('./server/persistence/writer.ts');
const {QuestionBudget,budgetScopeKey}=await import('./server/proxy/question-experience.ts');
const audit=await import('./server/proxy/audit.ts');
const close=async()=>{await Promise.all(['security','audit'].map(d=>closeWriter(d)))};
async function write(root,phase,n) {
 process.env.KTX_PROJECT_ROOT=root;
 process.env.LUCY_AUDIT_DB=root+'/.ktx-ui/audit.sqlite';
 const key='lab136-'+phase+'-'+n;
 const result={phase,n};
 const row={scopeKey:key,startedAt:1,originStartedAt:1,calls:1,attempts:1,continuations:0,currentConcurrency:0,peakConcurrency:1,busyMs:0,round:0};
 const safe=e=>/^[A-Za-z0-9_]+$/.test(e.code)?e.code:"error";
 try{const reply=await runWrite('security','append',{eventId:key,operationId:key,actor:'test',actorType:'agent',phase:'received'},{key});result.security=reply.ok?'written':reply.code;}
 catch(e){result.security=safe(e)}
 try{const r=await audit.saveBudgetState(key,row,key);result.audit=r.row.calls===1?'written':'wrong';}
 catch(e){result.audit=safe(e)}
 console.log(JSON.stringify(result));
}
if(fs.existsSync('/data/lucy/ktx.yaml')){await write('/data/lucy','readonly',0);await close()}
fs.mkdirSync(lab+'/.ktx-ui',{mode:0o700});
await write(lab,'control',0);await close();
const pad=lab+'/pad';
const fd=fs.openSync(pad,"wx");
const b=Buffer.alloc(65536,1);
let full=false;
try{for(let i=0;i<1025;i++)fs.writeSync(fd,b)}catch(e){full=e.code==='ENOSPC'}finally{fs.closeSync(fd)}
console.log(JSON.stringify({full,remaining:stat().bavail*stat().bsize}));
assert(full);
await write(lab,'full',0);await close();
fs.unlinkSync(pad);
for(let i=0;i<3;i++)await write(lab,'recovery',i);
const actor='synthetic',sessionId='lab',key=budgetScopeKey(actor,sessionId);
const t=Date.now();
const seed={scopeKey:key,startedAt:t,originStartedAt:t,calls:59,attempts:59,continuations:0,currentConcurrency:0,peakConcurrency:1,busyMs:0,round:0};
await audit.saveBudgetState(key,seed,'seed');
const q=new QuestionBudget();
q.setPersistence({versioned:true,load:audit.loadBudgetState,listScopes:audit.listBudgetScopes,save:audit.saveBudgetState});
const pair=await Promise.all([1,2].map(i=>q.consumePersisted(undefined,t+1,undefined,undefined,{identityKey:actor,sessionId,toolName:'lucy_query',requestId:'lab-'+i})));
const saved=await audit.loadBudgetState(key);
console.log(JSON.stringify({initial:59,actions:pair.map(x=>x.action),after:saved?.row.calls,admitKeys:saved?.appliedKeys.filter(x=>x.startsWith('admit:')).length}));
await close();
for(const [kind,table] of [['security','security_events'],['audit','question_budget_state']]){
 const db=new DB(lab+'/.ktx-ui/'+kind+'.sqlite',{readonly:true,fileMustExist:true});
 console.log(JSON.stringify({kind,count:db.prepare('SELECT count(*) n FROM '+table).get().n,integrity:db.pragma("quick_check",{simple:true})}));db.close();
}
})().catch(e=>{console.error(e.name,e.code,e.stack.split('\n').slice(1,3));process.exit(1)});
