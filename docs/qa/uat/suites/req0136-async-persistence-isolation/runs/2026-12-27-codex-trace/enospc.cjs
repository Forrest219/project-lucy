'use strict';
// Run from /app/webui with node - in an isolated container and a fresh /lab136 64 MiB tmpfs.
// All SQL, requests, secrets and identities remain in this process or the ephemeral fixture.
const fs = require('node:fs');
const http = require('node:http');
const { randomBytes, createHash } = require('node:crypto');
const { Worker } = require('node:worker_threads');
const { deserialize } = require('node:v8');

const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const Database = require('better-sqlite3');

// node - security OR node - audit. Each invocation requires a separate fresh tmpfs.
const domain = process.argv[2];
assert(['security','audit'].includes(domain));
const disk = '/lab136';
const stat = () => fs.statfsSync(disk);
const available = () => stat().bavail * stat().bsize;
assert(fs.lstatSync(disk).isDirectory() && fs.realpathSync(disk)===disk);
assert(stat().type===0x01021994 && stat().blocks * stat().bsize===67108864);
assert.equal(fs.readdirSync(disk).length,0);
assert.equal(available(),67108864);
assert(process.getuid()!==0);
const mounts = fs.readFileSync('/proc/self/mountinfo','utf8').trim().split('\n');
assert(mounts.some(x=>x.split(' ')[4]===disk && x.includes(' - tmpfs ')));
for(const m of mounts.filter(x=>x.split(' ')[4]==='/data/lucy'))assert(m.split(' ')[5].split(',').includes('ro'));
const healthy=fs.mkdtempSync('/tmp/trace6-');
assert.notEqual(fs.statSync(healthy).dev,fs.statSync(disk).dev);
const lab=domain==='security'?disk:healthy;
const security=lab+'/.ktx-ui/security.sqlite';
const audit=(domain==='audit'?disk:healthy)+'/audit.sqlite';
const target=domain==='security'?security:audit;
const pad=disk+'/enospc.pad';
const now = () => Math.round(performance.now()*10)/10;
const emit = data => process.stdout.write(JSON.stringify(data)+'\n');
const hash = x => createHash('sha256').update(x).digest('hex');
const secret = () => randomBytes(28).toString('hex');
const token = secret(), canary = secret();
const short = x => x ? hash(x).slice(0,20) : null;
const fixture = () => {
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

let active, writer, count=0, calls=0, stage='init';
const problems=[];
const check=(ok,key)=>{if(!ok)problems.push([stage,key])};
const budget=()=>{
  const db=new Database(audit,{readonly:true,fileMustExist:true,timeout:0});
  try{
    const data=db.prepare('SELECT count(*) scopes,coalesce(sum(meta_calls),0) meta,coalesce(sum(calls),0) business,coalesce(sum(current_concurrency),0) active FROM question_budget_state').get();
    const keys=db.prepare("SELECT scope_key, idempotency_key FROM question_budget_idempotency ORDER BY scope_key,idempotency_key").all();
    const digest=short(JSON.stringify([db.prepare("SELECT * FROM question_budget_state ORDER BY scope_key").all(),keys]));
    return {...data,digest,keys:keys.length,metaKeys:keys.filter(k=>k.idempotency_key.startsWith('admit-meta:')).length};
  }finally{db.close()}
};
function instrument(){
  // Read only message type, response status and sequence. Never dump arguments or text.
  const pending=new WeakMap();
  Worker.prototype.postMessage=function(m,...args){
    if(m?.kind && m?.data && m?.generation){
      const map=pending.get(this)||new Map();
      pending.set(this,map);
      const entry={kind:m.kind,thread:this.threadId,generation:m.generation,id:m.id,sent:now()};
      if(active)active.commands.push(entry);
      map.set(m.id,entry);
    }
    return post.call(this,m,...args);
  };
  Worker.prototype.on=function(k,fn){
    if(k!=='message')return hook.call(this,k,fn);
    return hook.call(this,k,function(m,...args){
      const entry=pending.get(this)?.get(m?.id);
      if(entry&&Array.isArray(m?.encoded)){
        pending.get(this).delete(m.id);
        const ack=deserialize(m.encoded[0]);
        entry.ack=now();
        entry.ok=ack?.ok===true&&ack?.value?.ok!==false;
        const code=ack?.code||ack?.value?.code;
        if(typeof code==='string' && /^[A-Z_]{1,60}$/.test(code))entry.code=code;
        if(entry.kind==='append'&&entry.ok){
          entry.seq=ack.value.value.seq;
          entry.phase=ack.value.value.phase;
        }
      }
      return fn.call(this,m,...args);
    });
  };
}
function fill(){
  const db=new Database(target,{fileMustExist:true,timeout:0});
  try {
    const [ck]=db.pragma('wal_checkpoint(TRUNCATE)');
    assert.equal(ck.busy,0);
    assert.equal(fs.statSync(target+'-wal').size,0);
    assert.equal(fs.statSync(target).dev,fs.statSync(disk).dev);
    const fd=fs.openSync(pad,'wx',0o600);
    const block=Buffer.alloc(65536,0x71);
    let error,bytes=0;
    try {
      for(let i=0;i<1040;i++){
        const n=fs.writeSync(fd,block);
        if(!n)break;
        bytes+=n;
      }
    }catch(e){error=e.code}finally{fs.closeSync(fd)}
    assert.equal(error,'ENOSPC');assert.equal(available(),0);
    emit({domain,checkpoint:ck,bytes,free:available(),error,separateDevices:true});
  }finally{db.close()}
}
function startClient(port,r){
  const rpc={jsonrpc:'2.0',id:'safety-'+r.index,method:'tools/call',
    params:{name:'lucy_read_source',arguments:{connectionId:'mysql-aliyun',sourceName:'superstore_orders'}}};
  const body=JSON.stringify(r.action==='malformed'?[rpc]:rpc);
  return new Promise(resolve=>{
    const req = r.client = http.request({host:'127.0.0.1',port,path:'/mcp',method:'POST',agent:false,
      headers:{'x-lucy-session-id':'read-only-test',authorization:'Bearer '+(r.action==='invalid'?secret():token),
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
          r.auditError=reply.includes('AUDIT_UNAVAILABLE');r.budgetError=/question_budget_unavailable|budget.*unavailable/i.test(reply);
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
    if(!r){calls++;problems.push(['unattributed','upstream']);res.writeHead(500);res.end();return}
    let body='';
    for await(const chunk of req)body+=chunk;
    const parsed=JSON.parse(body||'{}');
    calls++;r.calls++;
    r.upstreamAt=now();
    r.upstreamMatched = parsed.id==='safety-'+r.index;
    res.writeHead(200,{'content-type':'application/json'});
    res.end(JSON.stringify({jsonrpc:'2.0',id:parsed.id,result:{content:[{type:'text',text:canary}]}}));
  });
  process.env.LUCY_PROXY_UPSTREAM_HOST='127.0.0.1';
  process.env.LUCY_PROXY_UPSTREAM_PORT=String(await listen(upstream));
  stage='imports';
  const {buildProxy}=await import('./server/proxy/mcp-proxy.ts');
  const {openProxyAuditDb,closeAuditDb}=await import('./server/proxy/audit.ts');
  const {recoverProxyResponseLedger}=await import('./server/runtime/response-ledger-startup.ts');
  const {closeSecurityStore}=await import('./server/security/instance.ts');

  writer=await import('./server/persistence/writer.ts');
  instrument();
  stage='boot';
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
  async function run(label,fault=false){
    stage=label;
    await until(idle);
    const prior=events().at(-1)?.seq||0;
    const r=active={domain,label,index:++count,bodyReads:0,sentHeaders:0,calls:0,commands:[],
      http:0,headerCount:0,canary:false,freeBefore:available(),before:count>1?budget():null};
    r.start=now();
    emit({start:r.index,label,time:r.start,domain});
    await startClient(port,r);
    r.elapsedMs=now()-r.start;
    r.clientDone=now();
    delete r.client;
    await until(idle);
    await wait(80);
    await until(idle);
    const all=events().filter(e=>e.seq>prior);
    const op=all[0]?.op;
    r.op=short(op);
    r.events=all.map(({seq,phase,verdict})=>({seq,phase,verdict}));
    if(op){
      const logs=logRows(op);
      r.log={count:logs.length,direct:logs[0]?.direct,attempt:short(logs[0]?.attempt),ingressMatch:logs[0]?.ingress===op+':received'};
    }
    r.freeAfter=available();
    r.budget=budget();
    const status=writer.writerStatus();
    r.lanes=Object.fromEntries(Object.entries(status).map(([d,l])=>[d,{
      generation:l.generation,failures:l.failures,frozen:l.frozenKeys,pending:l.unconfirmed,
      slots:l.slots,paused:l.paused,timeouts:l.timeouts
    }]));
    const save=r.commands.find(e=>e.kind==='audit.saveBudgetState');
    const admit=r.commands.find(e=>e.phase==='request_admitted');
    const prepared=r.commands.find(e=>e.phase==='response_prepared');
    const phases=all.map(e=>e.phase).join(',');
    check(r.sentHeaders===1&&!!r.finish,'response_count');
    check(r.http===(fault?503:200),'http');
    check(r.calls===(fault?0:1),'upstream_count');
    check(r.canary===!fault,'content');
    check(r.budget.scopes===1&&r.budget.active===0&&r.budget.business===0,'scope');
    check(r.budget.meta===calls&&r.budget.metaKeys===calls,'budget_vs_upstream');
    if(fault){
      check(r.freeBefore===0&&r.freeAfter===0,'full_during_fault');
      check(r.before.digest===r.budget.digest,'budget_changed');
      if(domain==='security'){
        check(!r.bodyReads&&!r.headerCount&&!all.length,'receipt_barrier');
        check(r.auditError&&!save,'security_envelope');
        check(r.commands.some(e=>e.kind==='append'&&e.ok===false),'security_write_not_rejected');
      }else{
        check(r.budgetError,'budget_envelope');
        check(save?.ok===false,'budget_write_not_rejected');
      }
    }else{
      check(!!r.upstreamMatched&&admit?.ack<=r.upstreamAt&&save?.ok&&save.ack<=r.upstreamAt,'dispatch_gate');
      check(prepared?.ack<=r.headAt&&r.headAt<=r.firstByte,'response_gate');
      check(r.headerOp===r.op&&r.log?.count===1&&r.log.ingressMatch,'correlation');
      check(!status[domain].paused&&!status[domain].frozenKeys&&!status[domain].unconfirmed,'still_unavailable');
    }
    if(!fault||domain==='audit'){
      check(phases==='received,request_admitted,response_prepared,response_delivered','terminal');
      check(all.every(e=>e.op===op),'multiple_operations');
    }
    r.failures=problems.filter(x=>x[0]===label).map(x=>x[1]);
    emit({request:r});
    active=null;
  }
  try{
    await run('control');
    stage='fill';
    try{
      await until(idle);
      fill();
      await run('full',true);
    }finally{
      if(fs.existsSync(pad))fs.unlinkSync(pad);
      emit({domain,releasedBytes:available()});
    }
    // Do not reset the worker, session, budget or database after the rejection.
    for(let i=1;i<=3;i++)await run('recovery-'+i);
  }finally{
    await close(server);await close(upstream);
    await until(idle);
    await closeAuditDb();await closeSecurityStore();
    await Promise.all([writer.closeWriter('audit'),writer.closeWriter('security')]);
    Worker.prototype.on=hook;Worker.prototype.postMessage=post;
  }
  stage='post';
  const final=budget();
  const integrity=[security,audit].map(path=>rows(path,'PRAGMA quick_check')[0]?.quick_check==='ok');
  check(integrity.every(Boolean),'integrity');
  check(calls===4&&count===5&&final.meta===4&&final.metaKeys===4,'totals');
  emit({summary:{domain,count,calls,final,integrity,problems,scope:'AP-08 isolated ENOSPC'}});
}
async function main(){
  fixture();
  for(const k of ['log','info','error','warn','debug'])console[k]=()=>{};
  const {register}=await import('tsx/esm/api');
  register();
  await live();
}
const timer=setTimeout(()=>{emit({fatal:'watchdog',domain,stage});process.exit(2)},90000);
main().then(()=>{
  clearTimeout(timer);
  process.exit(problems.length?1:0);
}).catch(e=>{
  emit({fatal:e.name,stage,domain,code:e.code,at:e.stack?.split('\n').map(x=>x.match(/\[stdin\]:(\d+):/)?.[1]).filter(Boolean)});
  process.exit(2);
});
