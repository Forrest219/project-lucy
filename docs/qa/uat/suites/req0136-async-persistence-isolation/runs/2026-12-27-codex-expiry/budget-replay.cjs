// In a one-off non-root Compose container. No changes to application files.
// Drop exactly the second budget write reply in this test process, after
// independently checking SQLite, and stop that real worker. No business RPC.
const {Worker} = require('node:worker_threads');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const {deserialize} = require('node:v8');
const root = '/lab136';
const disk = fs.statfsSync(root);
assert(disk.type === 0x01021994 && disk.blocks * disk.bsize === 67108864);
fs.writeFileSync(root+'/ktx.yaml','connections: {}\n',{flag:'wx'});
process.env.KTX_PROJECT_ROOT = root;
process.env.LUCY_AUDIT_DB = root+'/audit.sqlite';
process.env.QUESTION_BUDGET_MAX_INFLIGHT = '2';
const method = process.env.LAB_KIND;
assert(['lucy_query','lucy_read_source'].includes(method));
async function main(){
  const {register} = await import('tsx/esm/api');
  register();
  const audit = await import('./server/proxy/audit.ts');
  const {writerStatus,closeWriter} = await import('./server/persistence/writer.ts');
  const {QuestionBudget,budgetScopeKey} = await import('./server/proxy/question-experience.ts');
  const budget = new QuestionBudget();
  budget.setPersistence({versioned:true,load:audit.loadBudgetState,save:audit.saveBudgetState,listScopes:audit.listBudgetScopes});
  const opts={identityKey:'actor',sessionId:'sess',toolName:'lucy_query'};
  const key=budgetScopeKey(opts.identityKey,opts.sessionId);
  const initial=Date.now();
  function observe(){
    const db = new Database(process.env.LUCY_AUDIT_DB,{readonly:true,fileMustExist:true});
    try{
      const row=db.prepare('SELECT calls,current_concurrency AS active,meta_calls AS meta FROM question_budget_state WHERE scope_key=?').get(key);
      const keys=db.prepare('SELECT idempotency_key FROM question_budget_idempotency WHERE scope_key=?').all(key).map(v=>v.idempotency_key);
      const refunds=keys.filter(k=>k.startsWith('refund'));
      return {...row,admissions:keys.filter(k=>k.startsWith('admit')).length,refunds:refunds.length,
        paired:refunds.every(r=>keys.includes(r.replace('refund','admit')))};
    }finally{db.close()}
  }
  let armed=false,old,late;
  const send=Worker.prototype.postMessage;
  const report={method};
  Worker.prototype.postMessage=function(message,...args){
    if(armed && message?.kind==='audit.saveBudgetState'){
      armed=false;
      old=this;
      const original=this.emit;
      this.emit=function(event,...values){
        const reply=values[0];
        if(event==='message' && reply.id===message.id && reply.generation===message.generation){
          this.emit=original;
          report.ackOk=deserialize(reply.encoded[0]).ok;
          report.beforeExit=observe();
          report.threadBefore=this.threadId;
          // Node removes message listeners when the worker exits. Capture
          // the installed receiver so the delayed callback really executes.
          const receivers = this.listeners('message');
          report.receivers = receivers.length;
          late=()=>{
            report.remainingReceivers = this.listeners('message').length;
            for(const fn of receivers) fn.apply(this,values);
          };
          void this.terminate();
          return true;
        }
        return original.call(this,event,...values);
      };
    }
    return send.call(this,message,...args);
  };
  try{
    const admit=(i,toolName='lucy_query')=>budget.consumePersisted(undefined,initial+i,undefined,undefined,{...opts,toolName});
    const a=await admit(1);
    report.a=a.action;
    armed=true;
    const b=await admit(2,method);
    report.b=b.action;
    report.reason=b.reason;
    await budget.preload('actor','sess',initial+3);
    report.afterReload=observe();
    const state=writerStatus().audit;
    report.newThread=state.threadId;
    report.generation=state.generation;
    report.oldExited=old?.threadId===-1;
    report.active=budget.snapshotScope(key).inflight;
    late?.();
    report.lateIgnored=writerStatus().audit.late-state.late;
    await budget.preload('actor','sess',initial+4);
    report.afterLate=observe();
    const c=await admit(5);
    const d=await admit(6);
    report.c=c.action;
    report.d=d.action;
    report.atLimit=observe();
    for(const result of [a,c])if(result.ticket)await budget.settle(result.ticket,result.ticket.startMonoMs+20);
    report.final=observe();
    assert(report.ackOk && report.oldExited && report.generation===2 && report.newThread!==report.threadBefore);
    assert(report.a==='allow' && report.b==='stop' && report.reason==='question_budget_unavailable');
    assert(report.beforeExit.admissions===2 && report.beforeExit.refunds===0);
    assert(report.active===1 && report.afterReload.refunds===1 && report.afterReload.paired);
    assert.deepEqual(report.afterReload,report.afterLate);
    assert(report.lateIgnored===1 && report.c==='allow' && report.d==='reject');
    assert.equal(report.final.active,0);
  }finally{
    Worker.prototype.postMessage=send;
    console.log(JSON.stringify(report));
    await closeWriter('audit');
  }
}
main().catch(e=>{console.error(e.name,e.code,e.stack.split('\n').slice(1,4));process.exitCode=1});
