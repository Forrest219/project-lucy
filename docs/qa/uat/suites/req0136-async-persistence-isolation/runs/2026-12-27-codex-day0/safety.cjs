'use strict';
// Run from /app/webui with node - in an isolated container and a fresh /lab136 64 MiB tmpfs.
// All SQL, requests, secrets and identities remain in this process or the ephemeral fixture.
const fs = require('node:fs');
const http = require('node:http');
const { randomBytes, createHash } = require('node:crypto');
const { Worker } = require('node:worker_threads');
const { deserialize } = require('node:v8');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const Database = require('better-sqlite3');
const lab = '/lab136';
const security = lab+'/.ktx-ui/security.sqlite';
const audit = lab+'/.ktx-ui/audit.sqlite';
const now = () => Math.round(performance.now()*10)/10;
const emit = data => process.stdout.write(JSON.stringify(data)+'\n');
const hash = x => createHash('sha256').update(x).digest('hex');
const secret = () => randomBytes(28).toString('hex');
const token = secret(), canary = secret();
const short = x => x ? hash(x).slice(0,20) : null;
const fixture = () => {
  const disk = fs.statfsSync(lab);
  assert(disk.type === 0x01021994 && disk.blocks * disk.bsize === 67108864);
  assert.equal(fs.readdirSync(lab).length,0);
  for (const key of Object.keys(process.env)) if (/^(KTX|LUCY|VITEST)_/.test(key)) delete process.env[key];
  Object.assign(process.env,{
    KTX_PROJECT_ROOT:lab, LUCY_CONTENT_ROOT:'.', LUCY_AUDIT_DB:audit,
    LUCY_PROXY_HOST:'127.0.0.1', LUCY_AUDIT_TEST_FAULTS:'0', KTX_INTERNAL_TOKEN:secret()
  });
  fs.writeFileSync(lab+'/ktx.yaml','connections: {}\n',{flag:'wx'});
  fs.mkdirSync(lab+'/webui/config',{recursive:true});
  fs.mkdirSync(lab+'/semantic-layer/mysql-aliyun/_schema',{recursive:true});
  fs.writeFileSync(lab+'/semantic-layer/mysql-aliyun/_schema/dataforai.yaml',
    'tables:\n  superstore_orders:\n    table: dataforai.superstore_orders\n');
  fs.writeFileSync(lab+'/webui/config/access.yaml',`users:
  - id: safety_agent
    name: Synthetic
    enabled: true
    tokens:
      - hash: "sha256:${hash(token)}"
        label: isolated
        created: 2026-10-18
    allow:
      connections:
        - mysql-aliyun
      tables:
        - dataforai.superstore_orders
      tools:
        - lucy_read_source
        - lucy_catalog
defaults:
  deny_tools: []
`);
};
const listen = s => new Promise((resolve,reject) => {
  s.once('error',reject);
  s.listen(0,'127.0.0.1',()=>resolve(s.address().port));
});
const close = s => new Promise(resolve => {s.close(resolve);s.closeAllConnections();});
const until = async (fn,ms=6500) => {
  const end=now()+ms;
  while(!fn()){
    if(now()>end) throw Error('safety_wait');
    await wait(10);
  }
};
const rows = (path,sql,...args) => {
  const db = new Database(path,{readonly:true,fileMustExist:true,timeout:0});
  try{return db.prepare(sql).all(...args)}finally{db.close()}
};
const events = () => rows(security,'SELECT seq, operation_id op, phase, verdict FROM security_events ORDER BY seq');
const hook = Worker.prototype.on;
const post = Worker.prototype.postMessage;
let active, crashListener, lastStage = 'fixture';
let auth, writer, count = 0;
const problems = [];
const successes = [];
const evidence = [];
const requireProof = (yes,why) => { if(!yes)problems.push([lastStage,why]); };
const status = () => {
  const {security:s,audit:a}=writer.writerStatus();
  return {generation:s.generation,thread:s.threadId,late:s.late,timeouts:s.timeouts,
    pending:s.unconfirmed,frozen:s.frozenKeys,slots:s.slots,rescue:s.recoverySlots,auditSlots:a.slots};
};
// Change only delivery of the original Worker reply to the original WriteLane listener.
// The worker does the normal transaction + readback, and SQLite is independently re-read here.
function instrument() {
  const messages = new WeakMap();
  Worker.prototype.postMessage = function(m,...args) {
    if(m?.kind && m?.data && m?.generation) {
      const map = messages.get(this) || new Map();
      messages.set(this,map);
      map.set(m.id,{kind:m.kind,sent:now(),until:m.until});
    }
    return post.call(this,m,...args);
  };
  Worker.prototype.on = function(type,listener) {
    if(type!=='message')return hook.call(this,type,listener);
    return hook.call(this,type,function(m,...args) {
      const meta = messages.get(this)?.get(m?.id);
      if(meta)messages.get(this).delete(m.id);
      const pass = () => listener.call(this,m,...args);
      if(!active || !meta || !['append','confirm'].includes(meta.kind) || !Array.isArray(m?.encoded))return pass();
      const r = active;
      const decoded = m.encoded.map(b=>deserialize(b)?.value?.value);
      const event = decoded.find(e=>e?.phase);
      if(!event)return pass();
      const ack = {id:m.id,generation:m.generation,thread:this.threadId,kind:meta.kind,
        phase:event.phase,seq:event.seq,op:short(event.operationId),sent:meta.sent,seen:now(),batch:decoded.length};
      r.acks.push(ack);
      if(meta.kind!=='append'||r.faulted||event.phase!==r.target) {
        ack.released=now();
        return pass();
      }
      r.faulted = true;
      const actual = events().find(e=>e.seq===event.seq && e.op===event.operationId && e.phase===event.phase);
      r.proof = {matched:!!actual,time:now(),calls:r.calls,bodyReads:r.bodyReads,
        sentHeaders:r.sentHeaders || 0,seq:event.seq};
      const kind=r.action;
      r.injection = (async()=>{
        if(kind==='close'){
          r.client.destroy();
          await until(()=>r.serverClose,1200);
        }else if(kind==='late'){
          await until(()=>status().pending===1,3000);
          r.inFlight = status();
        }else if(kind==='narrow'){
          await auth.narrowAuthorization({kind:'all'});
          r.narrowed=now();
        }else if(kind==='kill'){
          const thread=this.threadId;
          const code=await this.terminate();
          r.exited={thread,code,at:now()};
          crashListener=()=>{pass();r.staleInjected=now()};
          return;
        }
      })().catch(e=>{r.injectError=e.code||e.name}).finally(()=>{
        if(kind!=='kill'){
          ack.released=now();
          pass();
          if(kind==='late')pass(); // duplicate delivery must never issue a second response
        }
      });
    });
  };
}
function startClient(port,r){
  const rpc={jsonrpc:'2.0',id:'safety-'+r.index,method:'tools/call',
    params:{name:'lucy_read_source',arguments:{connectionId:'mysql-aliyun',sourceName:'superstore_orders'}}};
  const body=JSON.stringify(r.action==='malformed'?[rpc]:rpc);
  return new Promise(resolve=>{
    const req = r.client = http.request({host:'127.0.0.1',port,path:'/mcp',method:'POST',agent:false,
      headers:{authorization:'Bearer '+(r.action==='invalid'?secret():token),
      accept:'application/json, text/event-stream','content-type':'application/json','content-length':Buffer.byteLength(body)}},
      res=>{
        r.firstByte=now();
        r.http=res.statusCode;
        r.headerOp=short(res.headers['x-gateway-operation-id']);
        r.headerCount=['x-gateway-operation-id','x-gateway-attempt-id','x-gateway-event-id',
          'x-lucy-operation-id','x-lucy-attempt-id','x-lucy-event-id'].filter(k=>!!res.headers[k]).length;
        let reply='';
        res.setEncoding('utf8');
        res.on('data',c=>{reply+=c});
        res.on('end',()=>{
          r.canary=reply.includes(canary);
          r.bytes=Buffer.byteLength(reply);
          r.auditError=reply.includes('AUDIT_UNAVAILABLE');
          resolve();
        });
        res.on('error',()=>{r.transportError=true;resolve()});
      });
    req.setTimeout(11000,()=>req.destroy());
    req.on('error',e=>{r.error=e.code||e.name;resolve()});
    req.end(body);
  });
}

async function live(){
  const upstream=http.createServer(async(req,res)=>{
    const r=active;
    let body='';
    for await(const chunk of req)body+=chunk;
    const parsed=JSON.parse(body||'{}');
    r.calls++;
    r.upstreamAt=now();
    r.upstreamMatched = parsed.id==='safety-'+r.index;
    res.writeHead(200,{'content-type':'application/json'});
    res.end(JSON.stringify({jsonrpc:'2.0',id:parsed.id,result:{content:[{type:'text',text:canary}]}}));
  });
  process.env.LUCY_PROXY_UPSTREAM_HOST='127.0.0.1';
  process.env.LUCY_PROXY_UPSTREAM_PORT=String(await listen(upstream));
  lastStage='imports';
  const {buildProxy}=await import('./server/proxy/mcp-proxy.ts');
  const {openProxyAuditDb,closeAuditDb}=await import('./server/proxy/audit.ts');
  const {recoverProxyResponseLedger}=await import('./server/runtime/response-ledger-startup.ts');
  const {closeSecurityStore}=await import('./server/security/instance.ts');
  auth=await import('./server/proxy/authorization-barrier.ts');
  writer=await import('./server/persistence/writer.ts');
  instrument();
  lastStage='boot';
  assert(await recoverProxyResponseLedger());
  await openProxyAuditDb();
  const {server}=buildProxy();
  server.prependListener('request',(req,res)=>{
    const r=active;
    r.receivedAt=now();
    const on=req.on;
    req.on=function(k,...args){
      if(k==='data'){r.bodyReads++;r.bodyAt=now()}
      return on.call(this,k,...args);
    };
    const head=res.writeHead;
    res.writeHead=function(...args){
      r.sentHeaders++;
      r.headAt=now();
      return head.apply(this,args);
    };
    res.once('finish',()=>{r.finish=now()});
    res.once('close',()=>{r.serverClose=now()});
  });
  const port=await listen(server);
  const logRows=op=>rows(audit,'SELECT direct_write direct,attempt_id attempt,ingress_event_id ingress FROM access_log WHERE operation_id=?',op);
  const idle=()=>Object.values(writer.writerStatus()).every(s=>!s.running&&!s.depth&&!s.slots&&!s.recoverySlots);
  async function run(label,action='normal',target=''){
    lastStage=label;
    const before=events().at(-1)?.seq||0;
    const r=active={label,action,target,index:++count,bodyReads:0,sentHeaders:0,calls:0,acks:[],start:now(),http:0,headerCount:0,canary:false};
    emit({start:r.index,label,time:r.start});
    await startClient(port,r);
    r.clientDone=now();
    if(action==='kill')await until(()=>r.faulted || status().slots===0);
    if(!r.faulted&&target&&action!=='kill')await wait(30);
    await r.injection;
    await until(idle);
    await wait(35);
    const all=events().filter(e=>e.seq>before);
    const op=all[0]?.op;
    const opRows=all.filter(e=>e.op===op);
    r.op=short(op);
    r.events=opRows.map(({seq,phase,verdict})=>({seq,phase,verdict}));
    if(op){
      const end=now()+1500;
      while(!logRows(op).length&&now()<end)await wait(25);
      const logs=logRows(op);
      r.log={count:logs.length,direct:logs[0]?.direct,attempt:short(logs[0]?.attempt),ingressMatch:logs[0]?.ingress===op+':received'};
      requireProof(logs.length===1 && !!r.log.attempt && r.log.ingressMatch,'projection');
      const receipt=rows(security,"SELECT result_summary summary FROM security_events WHERE operation_id=? AND phase='received'",op);
      r.attemptMatch=short(JSON.parse(receipt[0]?.summary||'{}').attempt_id)===r.log.attempt;
      requireProof(r.attemptMatch,'attempt');
    }
    r.after=status();
    const phases=r.events.map(e=>e.phase).join(',');
    let expected='received,request_admitted,response_prepared,response_delivered';
    let httpExpected=200, calls=1;
    if(action==='invalid'){expected='';httpExpected=401;calls=0}
    if(action==='malformed'){expected='received';httpExpected=400;calls=0}
    if(action==='close'||action==='late'||action==='narrow'){
      httpExpected=action==='close'?0:action==='narrow'?403:503;
      if(target==='received'){expected='received';calls=0}
      if(target==='request_admitted'){
        expected='received,request_admitted'+(action==='close'?',response_failed':'');
        calls=0;
      }
      if(target==='response_prepared')expected='received,request_admitted,response_prepared,response_failed';
    }
    requireProof(phases===expected,'phases');
    requireProof(r.http===httpExpected,'http');
    requireProof(r.calls===calls,'upstream_count');
    requireProof(r.canary===(httpExpected===200),'canary');
    requireProof(r.sentHeaders===(httpExpected?1:0),'response_count');
    if(target){
      requireProof(r.faulted && r.proof?.matched && !r.injectError,'injected_after_commit');
      if(target!=='response_delivered')requireProof(!r.proof?.sentHeaders,'premature_headers');
      if(target==='received'){
        requireProof(!r.bodyReads&&!r.headerCount&&!r.proof?.bodyReads,'receipt_barrier');
      }
    }
    if(op && !calls)requireProof(r.log?.direct===1,'direct_reject');
    if(calls){
      const admit=r.acks.find(a=>a.phase==='request_admitted'&&a.kind==='append');
      requireProof(admit?.released<=r.upstreamAt,'early_dispatch');
    }
    if(httpExpected===200){
      const prepare=r.acks.find(a=>a.phase==='response_prepared'&&a.kind==='append');
      requireProof(prepare?.released<=r.headAt&&r.headAt<=r.firstByte,'early_delivery');
      requireProof(r.headerOp===r.op && !!r.finish,'correlation');
    }
    if(action==='late'||action==='kill'){
      const c=r.acks.find(a=>a.kind==='confirm');
      requireProof(c?.seq===r.proof?.seq && c?.op===r.op && r.after.frozen===0,'readback');
      if(action==='late')requireProof(r.inFlight?.pending===1 && r.inFlight?.frozen===1 && r.inFlight?.slots>=1,'reservation_lost');
      if(action==='kill'){
        const prior=r.acks.find(a=>a.phase===target);
        requireProof(r.exited && r.after.generation>prior?.generation && c?.generation===r.after.generation,'restart');
        const late=r.after.late;
        crashListener?.();
        requireProof(status().late===late+1,'stale_generation');
      }
    }
    if(httpExpected===503)requireProof(r.auditError,'envelope');
    delete r.client;
    delete r.injection;
    r.failures=problems.filter(x=>x[0]===label).map(x=>x[1]);
    emit({request:r});
    if(!r.failures.length)successes.push(label);
    evidence.push(r);
    active=null;
  }
  try{
    await run('normal');
    for(const [label,action,target] of [
      ['invalid','invalid'],['malformed','malformed'],
      ['received-close','close','received'],['received-late','late','received'],
      ['admitted-close','close','request_admitted'],['admitted-late','late','request_admitted'],
      ['prepare-close','close','response_prepared'],['prepare-revoke','narrow','response_prepared'],
      ['prepare-late','late','response_prepared'],['delivery-lost','kill','response_delivered']
    ]){
      await run(label,action,target);
      for(let i=1;i<=3;i++)await run(label+'-recover-'+i);
    }
  }finally{
    await close(server);await close(upstream);
    await until(idle);
    await closeAuditDb();await closeSecurityStore();
    await Promise.all([writer.closeWriter('audit'),writer.closeWriter('security')]);
    Worker.prototype.on=hook;Worker.prototype.postMessage=post;
  }
  emit({requests:count,successfulChecks:successes.length,final:status(),problems});
}

// The child uses the real production boot routine, on the same tmpfs database.
// Exit the entire child on receipt of the first durable 500-row page, before passing that ACK on.
async function bootChild(stop) {
  const {register}=await import('tsx/esm/api');
  register();
  if(stop){
    const {Worker}=require('node:worker_threads'), on=Worker.prototype.on;
    Worker.prototype.on=function(k,fn){
      if(k!=='message')return on.call(this,k,fn);
      return on.call(this,k,function(m,...args){
        if(m?.encoded?.[0]){
          const value=require('node:v8').deserialize(m.encoded[0])?.value?.value;
          if(value?.closed===500 && !value.done)process.exit(73);
        }
        return fn.call(this,m,...args);
      });
    };
  }
  const {recoverProxyResponseLedger}=await import('./server/runtime/response-ledger-startup.ts');
  const {drainPersistence}=await import('./server/persistence/writer.ts');
  const ok=await recoverProxyResponseLedger();
  await drainPersistence(5000);
  process.exit(ok?0:74);
}
function stageBoot(mode,expected){
  lastStage=mode;
  const child=spawnSync(process.execPath,['-'],{cwd:process.cwd(),encoding:'utf8',timeout:40000,
    input:'('+bootChild.toString()+')('+(mode==='crash')+').catch(()=>process.exit(75));'});
  const all=events();
  const groups={};
  for(const row of all.filter(e=>e.phase==='interrupted'&&e.op.startsWith('seed-'))){
    const key=row.op[5]+'-'+row.verdict;
    groups[key]=(groups[key]||0)+1;
  }
  const terminal=all.filter(e=>['response_failed','response_delivered','interrupted'].includes(e.phase));
  const distinct=new Set(terminal.map(e=>e.op));
  const before=all.filter(e=>e.phase==='received');
  const unfinished=before.filter(e=>!distinct.has(e.op)).length;
  const stat={mode,pid:child.pid,exit:child.status,signal:child.signal||null,max:all.at(-1).seq,
    closed:terminal.length,duplicate:terminal.length-distinct.size,unfinished,groups};
  emit({boot:stat});
  requireProof(child.status===expected,'exit');
  requireProof(!stat.duplicate,'duplicate_terminal');
  return stat;
}
function recovery(){
  lastStage='seed';
  const db=new Database(security,{fileMustExist:true});
  try{
    const stmt=db.prepare('INSERT INTO security_events(event_id,operation_id,phase,actor,actor_type,created_at) VALUES(?,?,?,?,?,?)');
    db.transaction(()=>{
      for(const kind of ['r','a','p'])for(let i=0;i<501;i++){
        const op='seed-'+kind+'-'+i;
        const add=phase=>stmt.run(op+':'+phase,op,phase,'synthetic','agent',Date.now());
        add('received');
        if(kind!=='r')add('request_admitted');
        if(kind==='p')add('response_prepared');
      }
    }).immediate();
  }finally{db.close()}
  const max=events().at(-1).seq;
  emit({seed:{receivedOnly:501,admitted:501,prepared:501,priorMax:max}});
  const partial=stageBoot('crash',73);
  requireProof(partial.max===max+500,'not_exactly_one_page');
  const inject=new Database(security,{fileMustExist:true});
  try{inject.exec("CREATE TRIGGER force_rollback BEFORE INSERT ON security_events WHEN NEW.phase='interrupted' AND NEW.operation_id LIKE 'seed-r-%' BEGIN SELECT RAISE(ABORT,'injected'); END;")}
  finally{inject.close()}
  const blocked=stageBoot('scan_refused',74);
  requireProof(!blocked.groups['r-received_only']&&blocked.unfinished>=501,'failed_scan_advanced');
  const repair=new Database(security,{fileMustExist:true});
  try{repair.exec('DROP TRIGGER force_rollback')}finally{repair.close()}
  const ok=stageBoot('rescan',0);
  for(const key of ['r-received_only','a-before_prepare','p-prepared_unconfirmed'])requireProof(ok.groups[key]===501,key);
  requireProof(!ok.unfinished,'incomplete');
  const again=stageBoot('idempotent',0);
  requireProof(again.max===ok.max&&!again.unfinished,'replayed');
  const end=events().filter(e=>e.phase==='interrupted'&&!e.op.startsWith('seed-')).map(e=>({op:short(e.op),verdict:e.verdict}));
  emit({recoveredLive:end});
  for(const row of evidence.filter(r=>r.op)){
    const terminal=row.events.some(e=>['response_delivered','response_failed'].includes(e.phase));
    const found=end.filter(e=>e.op===row.op);
    requireProof(found.length===(terminal?0:1),'recovered-'+row.label);
    if(found.length)requireProof(found[0].verdict===(row.events.length===1?'received_only':'before_prepare'),'verdict-'+row.label);
  }
}
async function main(){
  fixture();
  // Do not emit default proxy diagnostics containing generated operation IDs.
  for(const k of ['log','info','error','warn','debug'])console[k]=()=>{};
  const {register}=await import('tsx/esm/api');
  register();
  try{await live()}catch(e){
    emit({stage:lastStage,failed:e.name,code:e.code,at:e.stack?.split('\n').slice(1,4).map(x=>x.replace(/[^: ]+\//g,''))});
    throw e;
  }
  recovery();
  emit({summary:{executed:count,verified:successes.length,problems,scope:'AP-02/03/06 isolated mechanisms only'}});
  if(problems.length||count!==41)process.exitCode=1;
}
const timer=setTimeout(()=>{emit({fatal:'watchdog',stage:lastStage});process.exit(2)},160000);
main().then(()=>{clearTimeout(timer);process.exit(process.exitCode||0)}).catch(e=>{
  emit({fatal:e.name,code:e.code,stage:lastStage});process.exit(2);
});
