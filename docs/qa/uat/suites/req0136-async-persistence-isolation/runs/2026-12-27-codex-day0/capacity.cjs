// REQ-0136 AP-05. Candidate Compose one-off, node - from /app/webui.
// Real writes, real loopback. Gates delay work before submit; no mocked ACKs.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { serialize } = require('node:v8');
const { setTimeout: wait } = require('node:timers/promises');
const Database = require('better-sqlite3');
const root = '/lab136', MiB = 1048576;
const disk = () => fs.statfsSync(root);
assert.equal(disk().type, 0x01021994);
assert.equal(disk().blocks*disk().bsize, 64*MiB);
assert(process.getuid() !== 0);
assert.deepEqual(fs.readdirSync(root), []);
fs.writeFileSync(root+'/ktx.yaml','connections: {}\n',{flag:'wx'});
process.env.KTX_PROJECT_ROOT=root;
process.env.LUCY_AUDIT_DB=root+'/.ktx-ui/audit.sqlite';
process.env.LUCY_AUDIT_TEST_FAULTS='0';
const files={audit:process.env.LUCY_AUDIT_DB,security:root+'/.ktx-ui/security.sqlite'};
const rows=(domain,sql,...params)=>{
  const db = new Database(files[domain],{readonly:true,fileMustExist:true});
  try{return db.prepare(sql).all(...params)}finally{db.close()}
};
const warnings=[];
process.on('warning',e=>{if(e.name==='MaxListenersExceededWarning')warnings.push(e.name)});
const report=o=>console.log(JSON.stringify(o));
const mem={rss:0,heapUsed:0,external:0,arrayBuffers:0,tmpfsBytes:0};
function sample(){
  const m=process.memoryUsage(), d=disk();
  for(const k of Object.keys(m))if(k in mem)mem[k]=Math.max(mem[k],m[k]);
  mem.tmpfsBytes=Math.max(mem.tmpfsBytes,(d.blocks-d.bfree)*d.bsize);
}
const tick=setInterval(sample,10); tick.unref();
const snapshot=()=>{sample();return {...mem,kernelPeakRssBytes:process.resourceUsage().maxRSS*1024}};
const range=n=>Array.from({length:n},(_,i)=>i);
const entry=id=>({operationId:id,userId:'lab',ts:'2026-12-27T01:00:00Z',requestId:id,tool:'lucy_query',outcome:'ok',durationMs:1});
const settled=s=>{
  for(const k of ['slots','bytes','recoverySlots','recoveryBytes','depth','running','timeouts','unconfirmed','failures','forced','frozenKeys'])assert.equal(s[k],0,k);
};
async function edges(domain,WriteLane){
  const lane=new WriteLane(domain);
  const sec=domain==='security';
  const make=id=>sec?{eventId:id,operationId:id,actor:'lab',actorType:'agent',phase:'decision'}:[entry(id),[],false];
  const send=(id,recovery)=>lane.submit(sec?'append':'audit.log',make(id),{key:id,recovery});
  const confirm=x=>assert(sec?x.ok===true:Number.isSafeInteger(x)&&x>0);
  const dbHits=id=>rows(domain,'SELECT COUNT(*) n FROM '+(sec?'security_events':'access_log')+' WHERE operation_id=?',id)[0].n;
  // Use the real pool's own reservations for ballast. Only small commands
  // are materialized; a logical 896 MiB limit never becomes a dummy buffer.
  try{
    for(const recovery of [false,true]){
      const prefix='edge'+Number(recovery);
      const maxN=recovery?64:512, maxB=(sec?(recovery?4:32):(recovery?8:896))*MiB;
      const n=recovery?'recoverySlots':'slots', b=recovery?'recoveryBytes':'bytes';
      const reserve=size=>recovery?lane.rescue.take(size):lane.reserve(size);
      const probe=prefix+'00';
      const measured=send(probe,recovery);
      const encoded=serialize(make(probe)).byteLength, charged=lane.status()[b];
      confirm(await measured);assert(charged>encoded);assert.equal(dbHits(probe),1);
      const result=[];
      for(const axis of ['items','bytes'])for(const delta of [-1,0,1]){
        const id=prefix+(axis==='items'?'i':'b')+(delta+1);
        const leases=[];
        const add=release=>{assert(release);leases.push(release)};
        try{
          if(axis==='items')for(let i=0;i<maxN+delta-1;i++)add(reserve(512));
          else add(reserve(maxB+delta-charged));
          const before=lane.status();
          const pending=send(id,recovery);
          const during=lane.status();
          if(delta===1){
            await assert.rejects(pending,{code:'writer_capacity'});
            assert.equal(during[b],before[b]);assert.equal(during[n],before[n]);
          }else{
            confirm(await pending);
            assert.equal(during[b]-before[b],charged);
            assert.equal(during[n]-before[n],1);
            assert.equal(axis==='items'?during[n]:during[b],(axis==='items'?maxN:maxB)+delta);
          }
          const persisted=dbHits(id);
          assert.equal(persisted,delta===1?0:1);
          result.push({axis,delta,items:during[n],bytes:during[b],rejections:during.rejected-before.rejected,persisted});
        }finally{for(const free of leases)free()}
        settled(lane.status());
      }
      report({step:'boundaries',domain,recovery,maxN,maxB,encoded,charged,result});
    }
    const leases=range(512).map(()=>lane.reserve(256));
    try{
      assert(leases.every(Boolean));
      await assert.rejects(send('saturated-no',false),{code:'writer_capacity'});
      confirm(await send('saturated-yes',true));
      assert.equal(dbHits('saturated-no'),0);assert.equal(dbHits('saturated-yes'),1);
    }finally{leases.forEach(free=>free())}
    const status=lane.status();settled(status);assert.equal(status.rejected,5);
    report({step:'recoveryUnderSaturation',domain,status});
    // Warm, then reset the urgent streak by serving an ordinary job. Real
    // nonbatched read commands give a one-to-one batch/completion ordering.
    const order=[];
    async function dispatch(tag,recovery,key=tag){
      const r=await lane.submit(sec?'highWatermark':'audit.sqliteStatus',sec?null:[],{recovery,key});
      assert(sec?r.ok:r.foreignKeys);order.push(tag);
    }
    await dispatch('warm',false);
    order.length=0;
    await Promise.all([...range(3).map(i=>dispatch('N'+i,false)),...range(20).map(i=>dispatch('U'+i,true))]);
    const ranks=order.flatMap((tag,i)=>tag[0]==='N'?[i+1]:[]);
    assert.deepEqual(ranks,[9,18,23]);
    const mixed=order.splice(0);
    await Promise.all([dispatch('prior',false,'same'),dispatch('urgent',true,'same'),dispatch('other',true)]);
    assert.deepEqual(order,['other','prior','urgent']);
    settled(lane.status());
    report({step:'fairness',domain,normalRanks:ranks,batches:mixed,sameKey:order,memory:snapshot()});
  }finally{await lane.close()}
}

async function load(writer){
  const {ReleaseLedger,digestBody}=await import('./server/security/ledger.ts');
  const {appendSecurityEvent}=await import('./server/security/durable-append.ts');
  const {buildIngressReceivedEvent}=await import('./server/proxy/ingress-registry.ts');
  const {createConfirmedBearerResolver}=await import('./server/proxy/identity.ts');
  const {forwardDurableSubscription}=await import('./server/security/sse-subscription.ts');
  const {beginGuardedRequest,currentAuthorizationSequence}=await import('./server/proxy/authorization-barrier.ts');
  const {encodeAuditExecutionArgs,encodeAuditSqlText}=await import('./server/proxy/audit-privacy.ts');
  const audit=await import('./server/proxy/audit.ts');
  const {QuestionBudget}=await import('./server/proxy/question-experience.ts');
  const {writerStatus,beginIngressContext,reserveIngress,closeWriter}=writer;
  const budget=new QuestionBudget();
  budget.setPersistence({versioned:true,load:audit.loadBudgetState,save:audit.saveBudgetState,listScopes:audit.listBudgetScopes});
  const ledger = new ReleaseLedger();
  const statuses=(n,sec,aud)=>{
    const s=writerStatus();
    for(const [domain,expected] of [['security',sec],['audit',aud]]){
      assert.equal(s[domain].slots,n);assert.equal(s[domain].bytes,expected*MiB);
      assert.equal(s[domain].rejected,0);assert.equal(s[domain].recoveryBytes,0);
    }
    return s;
  };
  const input={connectionId:'fixture',measures:['orders.count'],filters:[{member:'orders.name',operator:'equals',values:['']}]};
  input.filters[0].values[0]='a'.repeat(65536-encodeAuditExecutionArgs(input).originalBytes);
  const args=encodeAuditExecutionArgs(input), sql=encodeAuditSqlText("SELECT 1 /*"+'x'.repeat(262144-13)+"*/");
  assert(!args.truncated&&!sql.truncated);assert.equal(args.originalBytes,65536);assert.equal(sql.originalBytes,262144);
  const source={physicalTable:'orders',extractionMethod:'literal',confidence:'high'};
  const record=id=>({...entry(id),argsExec:args.json,sqlText:sql.text,sqlOriginalBytes:sql.originalBytes,sqlSha256:sql.sha256});
  const token=randomUUID(),auth='Bearer '+token;
  const identify=createConfirmedBearerResolver({users:[{id:'lab',tokens:[{label:'fixture',value:token}]}]},[]);
  assert(!(await identify('Bearer invalid')).ok);
  const connections=new Set(), tasks=[],errors=[];
  const listen=async server=>{
    server.on('connection',s=>{connections.add(s);s.once('close',()=>connections.delete(s))});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    return 'http://127.0.0.1:'+server.address().port;
  };
  const sockets=new Map();
  const upstream=http.createServer((req,res)=>{
    sockets.set(req.url.slice(1),res);
    res.writeHead(200,{'Content-Type':'text/event-stream'});res.flushHeaders();
  });
  const url=await listen(upstream);
  const open=uri=>new Promise((resolve,reject)=>http.get(uri,{headers:{authorization:auth},agent:false},resolve).on('error',reject));
  const gate=()=>{let release;const done=new Promise(resolve=>release=resolve);return {release,done}};
  const frameGate=gate(),queryGate=gate(),postGate=gate();
  let frames=0,queries=0,posts=0,bodies=0;
  const original=ledger.admit.bind(ledger);
  ledger.admit=async(context,...rest)=>{
    if(context.operationId.endsWith('.event.1')){frames++;await frameGate.done}
    return original(context,...rest);
  };
  const ok=r=>assert.equal(r.ok,true);
  const event='data: {"jsonrpc":"2.0","method":"notifications/tools/list_changed"}\n\n';
  async function serve(req,res){
    const id=req.url.slice(1), stream=id.startsWith('s'), mixed=id.startsWith('q');
    beginIngressContext();
    const identity=await identify(req.headers.authorization,id);ok(identity);
    const free=reserveIngress(stream?'stream':'post');assert(free);
    try{
      const ctx={operationId:id,method:req.method,actor:identity.identity.userId,actorType:'agent'};
      ok(await appendSecurityEvent(buildIngressReceivedEvent({...ctx,attemptId:'attempt-'+id,endpointId:'mcp-http'})));
      if(stream){
        const guard=beginGuardedRequest(identity.identity,res,currentAuthorizationSequence());
        ok(await ledger.admit(ctx,'sse'));
        await forwardDurableSubscription(await open(url+'/'+id),res,{ledger,context:ctx,isCurrent:()=>guard.sendAdmission()==='allow'});
        return;
      }
      if(!mixed){
        assert(!req.readableDidRead);posts++;await postGate.done;
      }
      let body='';for await(const chunk of req)body+=chunk;
      bodies++;assert.equal(body,mixed?args.json:'{}');
      if(mixed){
        queries++;await queryGate.done;
        const decision=await budget.consumePersisted(undefined,Date.now(),undefined,undefined,{identityKey:'lab',sessionId:id,toolName:'lucy_query'});
        assert.equal(decision.action,'allow');assert(decision.ticket);
        ok(await ledger.admit(ctx));
        await audit.writeLog(record(id),[source]);
        assert((await budget.settle(decision.ticket,decision.ticket.startMonoMs+1)).settled);
      }else ok(await ledger.admit(ctx));
      ok(await ledger.prepare(ctx,{status:200,bytes:2,sha256:digestBody(Buffer.from('{}'))}));
      await new Promise(resolve=>res.end('{}',resolve));
      ok(await ledger.delivered(ctx));
    }finally{free()}
  }
  const proxy=http.createServer((req,res)=>{
    tasks.push(serve(req,res).catch(e=>{errors.push(e);res.destroy()}));
  });
  const local=await listen(proxy);
  async function consume(res,expected){
    assert.equal(res.statusCode,200);
    let body='';for await(const c of res)body+=c;
    assert.equal(body,expected);return true;
  }
  function post(id){
    const request=new Promise((resolve,reject)=>{
      const req=http.request(local+'/'+id,{method:'POST',headers:{authorization:auth},agent:false},resolve);
      req.on('error',reject);req.end(id.startsWith('q')?args.json:'{}');
    });
    return request.then(res=>consume(res,'{}')).catch(e=>{errors.push(e);return false});
  }
  async function until(fn){
    const deadline=performance.now()+12000;
    while(!fn()){if(errors.length)throw errors[0];assert(performance.now()<deadline,'gate timeout');await wait(5)}
  }
  async function drained(){
    await Promise.all(tasks);
    if(errors.length)throw errors[0];
    await until(()=>!connections.size);
    for(const s of Object.values(statuses(0,0,0)))settled(s);
  }
  try{
    const noBody=range(100).map(i=>post('p'+i));
    await until(()=>posts===100);
    assert.equal(bodies,0);
    report({step:'preBody',authenticated:posts,bodies,status:statuses(100,25,800),memory:snapshot()});
    postGate.release();
    assert((await Promise.all(noBody)).every(Boolean));
    await drained();
    assert.equal(bodies,100);
    const clients=await Promise.all(range(100).map(i=>open(local+'/s'+i)));
    assert.equal(sockets.size,100);
    const reads=clients.map(res=>consume(res,event).catch(e=>{errors.push(e);return false}));
    const batch=range(50).map(i=>post('q'+i));
    await until(()=>queries===50);
    for(const res of sockets.values())res.end(event);
    await until(()=>frames===100);
    report({step:'mixedPeak',frames,queries,streams:clients.length,status:statuses(250,25,450),memory:snapshot()});
    frameGate.release();queryGate.release();
    const completed=await Promise.all([...reads,...batch]);
    await drained();
    assert(completed.every(Boolean));
    assert.equal(bodies,150);
    beginIngressContext();
    const free=reserveIngress('post');assert(free);
    const large={...record('oversize-single'),sqlSent:sql.text,sqlExec:sql.text,generatedSql:sql.text,
      attempts:[{target:'KTX',via:'direct',args:args.value,result:'sent'}]};
    const encoded=serialize([large,[source],false]).byteLength;
    assert(encoded>MiB&&encoded<8*MiB);
    try{assert(await audit.writeLog(large,[source])>0)}finally{free()}
    await drained();
    report({step:'released',streams:reads.length,queries:batch.length,preBody:posts,encodedLarge:encoded,
      connections:connections.size,warnings,status:writerStatus(),memory:snapshot()});
    assert.equal(warnings.length,0);
  }finally{
    postGate.release();queryGate.release();frameGate.release();
    for(const server of [proxy,upstream]){server.closeAllConnections();server.close()}
    await Promise.allSettled(tasks);
    await Promise.all([closeWriter('security'),closeWriter('audit')]);
  }
  const events=rows('security',"SELECT phases,count(*) n FROM (SELECT operation_id,group_concat(phase,',') phases FROM (SELECT operation_id,phase FROM security_events WHERE operation_id GLOB '[pqs][0-9]*' ORDER BY seq) GROUP BY operation_id) GROUP BY phases");
  const calls=rows('audit',"SELECT COUNT(*) n FROM access_log a JOIN access_log_sources s ON s.access_log_id=a.id WHERE (operation_id GLOB 'q[0-9]*' OR operation_id='oversize-single') AND length(args_exec)=65536 AND length(sql_text)=262144 AND a.ledger_seq=s.ledger_seq");
  const budgets=rows('audit','SELECT COUNT(*) n FROM question_budget_state WHERE calls=1 AND current_concurrency=0 AND busy_ms=1');
  report({step:'durability',events,calls,budgets,memory:snapshot()});
  assert.equal(events.length,2);
  assert.equal(events.find(r=>r.phases==='received,request_admitted,response_prepared,response_delivered')?.n,250);
  assert.equal(events.find(r=>r.phases==='request_admitted,response_prepared,response_delivered')?.n,100);
  assert.equal(calls[0].n,51);assert.equal(budgets[0].n,50);
}
async function main(){
  const {register}=await import('tsx/esm/api');register();
  const writer=await import('./server/persistence/writer.ts');
  report({step:'start',memory:snapshot()});
  for(const domain of ['security','audit'])await edges(domain,writer.WriteLane);
  await load(writer);
  report({step:'done',result:'component-pass',memory:snapshot()});
}
main().catch(e=>{console.error(e.name,e.code,e.stack.split('\n').slice(1,5));process.exitCode=1});
