// AP-07 isolated Day-0 storage probes. Use node - in /app/webui inside a
// non-root, one-shot Compose process with no shared writable project volume.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const DB = require('better-sqlite3');
const { Worker } = require('node:worker_threads');
const { deserialize } = require('node:v8');
const root = '/lab136/ap07';
const auditPath = root+'/.ktx-ui/audit.sqlite';
const sourcePath = root+'/.ktx-ui/security.sqlite';
const started = performance.now();
let stage = 'preflight';
function report(values) {
  console.log(JSON.stringify({lab:'AP-07',stage,elapsedMs:Math.round(performance.now()-started),...values}));
}
function setup(){
  assert.equal(process.cwd(),'/app/webui');
  assert.notEqual(process.getuid(),0);
  const disk = fs.statfsSync('/lab136');
  assert.equal(disk.type,0x01021994);
  assert.equal(disk.blocks*disk.bsize,67108864);
  const mount = fs.readFileSync('/proc/self/mountinfo','utf8').split('\n')
    .map(s=>s.split(' ')).find(row=>row[4]==='/data/lucy');
  assert(mount && mount[5].split(',').includes('ro'));
  fs.mkdirSync(root,{mode:0o700});
  fs.writeFileSync(root+'/ktx.yaml','connections: {}\n',{flag:'wx',mode:0o600});
  Object.assign(process.env,{KTX_PROJECT_ROOT:root,LUCY_AUDIT_DB:auditPath,LUCY_AUDIT_TEST_FAULTS:'0'});
  report({node:process.version,uid:process.getuid(),tmpfsMiB:64,projectReadOnly:true});
}
async function main(){
  setup();
  const {register} = await import('tsx/esm/api'); register();
  const {runWrite,closeWriter,writerStatus}=await import('./server/persistence/writer.ts');
  const {writeLog}=await import('./server/proxy/audit.ts');
  const {ReleaseLedger,digestBody}=await import('./server/security/ledger.ts');
  const {appendSecurityEvent}=await import('./server/security/durable-append.ts');
  const {AUDIT_PROJECTOR_NAME,projectNextSlice,readProjectionStatus,recoverControlProjection}=await import('./server/security/projector.ts');
  const {getProjectionSource,closeProjectionSource}=await import('./server/persistence/projection-source.ts');
  const {recordMcpToolsCall}=await import('./server/trace/evidence.ts');
  const {readAuditWriteHealth}=await import('./server/proxy/audit-write-health.ts');
  const {readSourceRowsForCalls}=await import('./server/admin/reconciliation.ts');
  const ledger=new ReleaseLedger();
  const a={connectionId:'lean-a',schemaName:'main',physicalTable:'orders',extractionMethod:'resolved',confidence:'high'};
  const b={...a,connectionId:'lean-b'};
  const sources=[a,a,b];
  const ops=[];
  let source,security,audit,control;
  const scalar=(db,q,...args)=>db.prepare(q).pluck().get(...args);
  const target=(q,...args)=>scalar(audit,q,...args);
  const seq=()=>scalar(security,'SELECT COALESCE(MAX(seq),0) FROM security_events');
  const cursor=()=>target('SELECT last_seq FROM security_projection_cursor WHERE projector=?',AUDIT_PROJECTOR_NAME)??0;
  const mirror=()=>scalar(security,'SELECT last_seq FROM projection_cursors WHERE projector=?',AUDIT_PROJECTOR_NAME)??0;
  const water=()=>({latest:seq(),target:cursor(),mirror:mirror(),operations:target('SELECT count(*) FROM security_operation_projection')});
  const counts=()=>[target('SELECT count(*) FROM access_log'),target('SELECT count(*) FROM access_log_sources')];
  const prove=async()=>{
    const status=await readProjectionStatus(source,audit);
    assert(status.complete && status.cursor===seq() && status.lag===0);
    assert.equal(cursor(),seq()); assert.equal(mirror(),seq());
  };
  const catchUp=async()=>{
    const run=await projectNextSlice(source,audit);
    assert(run.status.complete); await prove();
  };
  async function operation(name){
    const operationId='day-'+name,traceId='trace-'+name;
    const ctx={operationId,traceId,actor:'synthetic',actorType:'agent',method:'tools/call',tool:'lucy_query'};
    const events=[];
    events.push(await appendSecurityEvent({operationId,eventId:operationId+':received',phase:'received',
      actor:ctx.actor,actorType:ctx.actorType,traceId}));
    events.push(await ledger.admit(ctx));
    events.push(await ledger.prepare(ctx,{status:200,bytes:2,sha256:digestBody(Buffer.from('{}'))}));
    events.push(await ledger.delivered(ctx));
    for (const event of events) assert.equal(event.ok,true);
    ops.push(operationId);
    return {ts:new Date().toISOString(),userId:ctx.actor,tool:ctx.tool,outcome:'ok',durationMs:2,
      requestId:'req-'+name,operationId,traceId};
  }
  async function trace(entry){
    return recordMcpToolsCall(null,{traceId:entry.traceId,requestId:entry.requestId,spanId:'call-'+entry.requestId,
      actorId:entry.userId,toolName:entry.tool,startedAt:entry.ts,endedAt:entry.ts,status:'ok',
      policyDecision:{allowed:true,toolName:entry.tool,source:'access_policy'}});
  }
  function checkLog(entry,id){
    assert(Number.isSafeInteger(id)&&id>0);
    assert.equal(target('SELECT count(*) FROM access_log WHERE operation_id=?',entry.operationId),1);
    assert.equal(target('SELECT id FROM access_log WHERE operation_id=?',entry.operationId),id);
    const rows=audit.prepare('SELECT connection_id FROM access_log_sources WHERE access_log_id=? ORDER BY connection_id').pluck().all(id);
    assert.deepEqual(rows,['lean-a','lean-a','lean-b']);
  }
  async function remaining(entry){
    const id=await writeLog(entry,sources); checkLog(entry,id);
    const ids=await trace(entry);
    assert.equal(target('SELECT trace_event_id FROM evidence_events WHERE trace_id=?',entry.traceId),ids.policyEventId);
    assert.equal(target("SELECT id FROM trace_events WHERE trace_id=? AND span_type='mcp_tools_call'",entry.traceId),ids.callEventId);
    await catchUp(); return id;
  }
  async function controls(tag){
    const ids=[];
    for(let i=1;i<=3;i++) ids.push(await remaining(await operation(tag+'-'+i)));
    report({storageControls:ids,...water()});
  }
  const nativeSend=Worker.prototype.postMessage;
  try {
    stage='legal-control';
    const first=await operation('control');
    await runWrite('audit','projection.status',{});
    source=await getProjectionSource(root);
    security=new DB(sourcePath,{readonly:true,fileMustExist:true});
    audit=new DB(auditPath,{readonly:true,fileMustExist:true});
    control=new DB(auditPath,{fileMustExist:true,timeout:300});
    assert(source.database.readonly);
    for (const db of [audit,security]) assert.equal(db.pragma('journal_mode',{simple:true}),'wal');
    const firstId=await remaining(first);
    report({firstId,rows:counts(),sqlite:target('SELECT sqlite_version()'),...water()});

    stage='parent-before-sources';
    const second=await operation('source-abort');
    const before=counts();
    // Abort only after finding the PARENT AND BOTH DUPLICATES in this transaction.
    control.exec("CREATE TRIGGER ap07_cut_source BEFORE INSERT ON access_log_sources WHEN NEW.connection_id='lean-b' AND EXISTS (SELECT 1 FROM access_log WHERE id=NEW.access_log_id) AND (SELECT count(*) FROM access_log_sources WHERE access_log_id=NEW.access_log_id)=2 BEGIN SELECT RAISE(ABORT,'ap07_cut'); END");
    try {
      await assert.rejects(writeLog(second,sources),{code:'SQLITE_CONSTRAINT_TRIGGER'});
      assert.deepEqual(counts(),before);
      assert.equal(await runWrite('audit','audit.confirmLog',[second,sources],{key:second.operationId,recovery:true}),0);
      report({trigger:'SQLITE_CONSTRAINT_TRIGGER',before,after:counts(),confirm:0});
    } finally {control.exec('DROP TRIGGER ap07_cut_source')}
    const id=await remaining(second);
    stage='same-key-multiset';
    assert.equal(await writeLog(second,[b,a,a]),id);
    await assert.rejects(writeLog(second,[a,b]),{code:'audit_source_mismatch'});
    await assert.rejects(writeLog(second,[a,b,b]),{code:'audit_source_mismatch'});
    await assert.rejects(writeLog({...second,outcome:'error'},sources),{code:'audit_log_mismatch'});
    checkLog(second,id);
    report({id,reorderedId:id,rejected:['removed-duplicate','changed-duplicate','different-parent'],rows:counts()});
    await controls('after-source');

    stage='target-before-cursor';
    const third=await operation('cursor-abort');
    const old=water();
    // The ROLLBACK occurs only if the target row for this operation is already present.
    control.exec("CREATE TRIGGER ap07_cut_cursor BEFORE INSERT ON security_projection_cursor WHEN EXISTS (SELECT 1 FROM security_operation_projection WHERE operation_id='day-cursor-abort' AND last_seq=NEW.last_seq) BEGIN SELECT RAISE(ABORT,'ap07_cut'); END");
    try {
      const run=await projectNextSlice(source,audit);
      assert.equal(run.projected,0); assert.equal(run.status.reason,'projection_failed'); assert.equal(run.status.complete,false);
      assert.deepEqual(water(),old);
      assert.equal(target('SELECT count(*) FROM security_operation_projection WHERE operation_id=?',third.operationId),0);
      report({before:old,after:water(),rejected:run.status.reason});
    } finally {control.exec('DROP TRIGGER ap07_cut_cursor')}
    await remaining(third); await controls('after-cursor');

    stage='trace-before-evidence';
    const fourth=await operation('trace-abort');
    control.exec("CREATE TRIGGER ap07_cut_ref BEFORE INSERT ON evidence_events WHEN (SELECT COUNT(*) FROM trace_events WHERE trace_id=NEW.trace_id)=2 BEGIN SELECT RAISE(ABORT,'ap07_cut'); END");
    try {
      await assert.rejects(trace(fourth),{code:'SQLITE_CONSTRAINT_TRIGGER'});
      assert.equal(target('SELECT count(*) FROM trace_events WHERE trace_id=?',fourth.traceId),0);
      assert.equal(target('SELECT count(*) FROM evidence_events WHERE trace_id=?',fourth.traceId),0);
    } finally {control.exec('DROP TRIGGER ap07_cut_ref')}
    const health=()=>readAuditWriteHealth().recentFailures.byKind.trace_events;
    assert.equal(health(),1);
    report({traceRollback:true,traceFailures15m:health()});
    await remaining(fourth); await controls('after-trace');

    stage='commit-before-mirror';
    const fifth=await operation('ack-loss');
    const original=water(),gen=writerStatus().audit.generation;
    let armed=true,intercept;
    // Stop this real worker only after observing its committed projection ACK.
    Worker.prototype.postMessage=function(message,...args){
      if(armed&&message.kind==='projection.slice'){
        armed=false;
        const emit=this.emit;
        this.emit=function(event,...values){
          const reply=values[0];
          if(event==='message'&&reply.id===message.id&&reply.generation===message.generation){
            this.emit=emit;
            const result=deserialize(reply.encoded[0]);
            intercept={ok:result.ok,projected:result.value?.projected,thread:this.threadId,...water()};
            void this.terminate();
            return true;
          }
          return emit.call(this,event,...values);
        };
      }
      return nativeSend.call(this,message,...args);
    };
    const lost=await projectNextSlice(source,audit);
    Worker.prototype.postMessage=nativeSend;
    assert.equal(lost.status.complete,false);
    assert(intercept.ok && intercept.thread>0 && intercept.projected===4);
    assert.equal(intercept.target,seq()); assert.equal(intercept.mirror,original.mirror);
    await recoverControlProjection(); await prove();
    assert.equal(writerStatus().audit.generation,gen+1); assert.equal(health(),1);
    assert.equal((await projectNextSlice(source,audit)).projected,0);
    report({generationBefore:gen,generationAfter:writerStatus().audit.generation,before:original,
      committed:intercept,recovered:water(),traceFailures15m:health()});
    await remaining(fifth); await controls('after-ack');

    stage='cross-snapshot';
    const sixth=await operation('cross');
    const queuedAt=seq(),t0=performance.now();
    control.exec('BEGIN IMMEDIATE');
    let wait,settled=false,atSnapshot;
    try {
      wait=writeLog({...sixth,ledgerSeq:987654},sources).then(value=>({value}),error=>({error})).finally(()=>{settled=true});
      await new Promise(r=>setTimeout(r,95));
      assert(!settled && writerStatus().audit.running===1);
      const snapshot=await runWrite('security','highWatermark',null);
      assert(snapshot.ok); atSnapshot=snapshot.value;
      assert.equal(atSnapshot,queuedAt);
      assert.equal(target('SELECT count(*) FROM access_log WHERE operation_id=?',sixth.operationId),0);
      assert((await appendSecurityEvent({operationId:sixth.operationId,eventId:sixth.operationId+':decision',
        actor:'synthetic',actorType:'agent',phase:'decision',traceId:sixth.traceId})).ok);
      assert(!settled && writerStatus().audit.running===1);
    } finally {control.exec('ROLLBACK')}
    const heldMs=Math.round(performance.now()-t0),done=await wait;
    if(done.error) throw done.error;
    const rowId=done.value;
    checkLog(sixth,rowId);
    const after=seq();
    assert.equal(after,atSnapshot+1);
    assert.equal(target('SELECT ledger_seq FROM access_log WHERE id=?',rowId),after);
    assert.equal(target('SELECT count(*) FROM access_log WHERE id=? AND ledger_seq<=?',rowId,atSnapshot),0);
    assert.equal(target('SELECT count(*) FROM access_log_sources WHERE access_log_id=? AND ledger_seq=?',rowId,after),3);
    const visible=(bound)=>readSourceRowsForCalls(audit,[rowId],bound).length;
    assert.equal(visible(atSnapshot),0); assert.equal(visible(after),3);
    report({heldMs,atSnapshot,after,sourceVisibility:[visible(atSnapshot),visible(after)],rowId});
    await trace(sixth); await catchUp();
    await controls('after-snapshot');

    stage='per-entry';
    for(const op of ops){
      const phases=security.prepare('SELECT phase FROM security_events WHERE operation_id=? ORDER BY seq').pluck().all(op);
      assert.deepEqual(phases,['received','request_admitted','response_prepared','response_delivered',...(op===sixth.operationId?['decision']:[])]);
      const call=audit.prepare('SELECT id,trace_id AS traceId FROM access_log WHERE operation_id=?').get(op);
      checkLog({operationId:op},call.id);
      assert.equal(target("SELECT count(*) FROM security_operation_projection WHERE operation_id=? AND state='delivered'",op),1);
      assert.equal(target('SELECT count(*) FROM trace_events WHERE trace_id=?',call.traceId),2);
      assert.equal(target('SELECT count(*) FROM evidence_events WHERE trace_id=?',call.traceId),1);
      assert.equal(target('SELECT count(*) FROM evidence_events e JOIN trace_events t ON t.id=e.trace_event_id WHERE t.trace_id=e.trace_id AND t.trace_id=?',call.traceId),1);
    }
    assert.deepEqual(counts(),[ops.length,ops.length*3]);
    assert.equal(target('SELECT count(*) FROM access_log_sources s LEFT JOIN access_log a ON a.id=s.access_log_id WHERE a.id IS NULL OR a.ledger_seq IS NOT s.ledger_seq'),0);
    assert.equal(seq(),ops.length*4+1);
    assert.equal(water().operations,ops.length);
    await prove();
    for (const db of [audit,security]) assert.equal(db.pragma('quick_check',{simple:true}),'ok');
    report({checked:ops.length,rows:counts(),orphanSources:0,quickCheck:['ok','ok'],...water()});
  } finally {
    Worker.prototype.postMessage=nativeSend;
    if(control?.inTransaction) control.exec('ROLLBACK');
    control?.close(); audit?.close(); security?.close(); closeProjectionSource();
    await Promise.all(['audit','security'].map(d=>closeWriter(d)));
  }
  stage='complete';
  report({storageChecks:'passed',httpMcp:false,browser:false,fullSuite:false});
}
main().catch(error=>{
  const safe=/^[A-Za-z0-9_]{1,64}$/.test(error.code)?error.code:'lab_error';
  const location=String(error.stack).match(/(?:\[stdin\]|projection\.cjs):(\d+):(\d+)/);
  report({storageChecks:'failed',error:safe,line:location?Number(location[1]):null});
  process.exitCode=1;
});
