// Run via stdin from /app/webui of the recorded image, isolated Compose run
// with a fresh 64 MiB tmpfs at /lab136. Loopback only. No live identities.
const http = require('node:http');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const Database = require('better-sqlite3');
const lab = '/lab136';
const disk = fs.statfsSync(lab);
assert(disk.type === 0x01021994 && disk.blocks * disk.bsize === 67108864);
fs.writeFileSync(lab+'/ktx.yaml', 'connections: {}\n', {flag:'wx'});
process.env.KTX_PROJECT_ROOT = lab;
process.env.LUCY_AUDIT_DB = lab+'/.ktx-ui/audit.sqlite';
process.env.LUCY_AUDIT_TEST_FAULTS = '0';
const listen = async server => {
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  return 'http://127.0.0.1:'+server.address().port;
};
const open = url => new Promise((resolve,reject) => {
  http.get(url, {agent:false},resolve).on('error',reject);
});
const event = 'data: {"jsonrpc":"2.0","method":"notifications/tools/list_changed"}\n\n';
const ping = n => {
  const head = 'data: {"jsonrpc":"2.0","method":"ping","id":"';
  const end = '"}\n\n';
  return head+'a'.repeat(n-head.length-end.length)+end;
};
async function main(){
  const {register} = await import('tsx/esm/api');
  register();
  const { ReleaseLedger } = await import('./server/security/ledger.ts');
  const { forwardDurableSubscription } = await import('./server/security/sse-subscription.ts');
  const { beginGuardedRequest, currentAuthorizationSequence, narrowAuthorization } =
    await import('./server/proxy/authorization-barrier.ts');
  const { closeWriter, reserveIngress, beginIngressContext, writerStatus } = await import('./server/persistence/writer.ts');
  const ledger = new ReleaseLedger();
  const gates = new Map();
  const operations = new Map();
  const upstream = http.createServer((req,res)=>{
    const key = req.url.slice(1);
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    res.flushHeaders();
    if(key==='partial') return void res.write('data: {');
    if(key.startsWith('wave')) return void gates.set(key,res);
    const n = Number(key);
    res.end(n ? ping(n) : event);
  });
  const url = await listen(upstream);
  let proof = [];
  const original = ledger.prepare.bind(ledger);
  ledger.prepare = async (context,summary) => {
    const receipt = await original(context,summary);
    if(receipt.ok && context.operationId.endsWith('.event.1')){
      if(context.operationId.startsWith('revoked.')) {
        proof.push('revoked-after-prepare');
        await narrowAuthorization({kind:'subjects',agentIds:['revoked'],tokenHashes:[]});
      }
      if(context.operationId.startsWith('expired.')){
        proof.push('expired-after-prepare');
        await wait(1500);
      }
    }
    return receipt;
  };
  const proxy = http.createServer((req,res)=>{
    const key = req.url.slice(1);
    beginIngressContext();
    const release = reserveIngress('stream');
    assert(release);
    const guard = beginGuardedRequest({
      userId:key,tokenHashPrefix:'synthetic',
      tokenExpiresAt:key==='expired'?Date.now()+1000:undefined
    },res,currentAuthorizationSequence());
    const context = {operationId:key,actor:key,actorType:'agent',method:'GET'};
    operations.set(key,(async()=>{
      try{
        assert((await ledger.admit(context,'sse')).ok);
        const stream = await open(url+'/'+key);
        await forwardDurableSubscription(stream,res,{ledger,context,isCurrent:()=>guard.sendAdmission()==='allow'});
        return null;
      }catch(e){
        if(!res.destroyed)res.destroy();
        return e.message==='sse_frame_too_large'?e.message:e.code||e.name;
      }finally{release()}
    })());
  });
  const local = await listen(proxy);
  const consume = async (key,res) => {
    assert.equal(res.statusCode,200);
    const chunks = [];
    let aborted = false;
    try{for await(const chunk of res)chunks.push(chunk)}catch{aborted=true}
    const body = Buffer.concat(chunks).toString();
    const error = await operations.get(key);
    return {key,aborted,error,bytes:body.length,valid:body===(Number(key)?ping(Number(key)):event)};
  };
  const reader = async key => {
    const t = performance.now();
    const row = await consume(key,await open(local+'/'+key));
    row.elapsedMs = Math.round(performance.now()-t);
    console.log(JSON.stringify(row));
    return row;
  };
  try{
    assert((await reader('control')).valid);
    const partial = reader('partial');
    for(const n of ['65535','65536'])assert((await reader(n)).valid);
    for(const key of ['65537','revoked','expired']){
      const row = await reader(key);
      assert(row.aborted && row.bytes===0);
      for(let i=0;i<3;i++)assert((await reader(key+'-recover-'+i)).valid);
    }
    for(let wave=1;wave<=2;wave++){
      const clients = await Promise.all(Array.from({length:100},async(_,i)=>{
        const key='wave'+wave+'-'+i;
        return [key,await open(local+'/'+key)];
      }));
      assert.equal(gates.size,100);
      const all = clients.map(([key,res])=>consume(key,res));
      for(const res of gates.values())res.end(event);
      gates.clear();
      const replies = await Promise.all(all);
      const success = replies.filter(r=>r.valid && !r.aborted && !r.error).length;
      console.log(JSON.stringify({wave,open:clients.length,success,replies}));
      assert.equal(success,100);
    }
    const tail = await partial;
    assert(tail.elapsedMs>=30000 && tail.bytes===0 && tail.aborted);
    for(let i=0;i<3;i++)assert((await reader('final-'+i)).valid);
    assert.equal(proof.length,2);
    console.log(JSON.stringify({proof,securitySlots:writerStatus().security.slots,auditSlots:writerStatus().audit.slots}));
  }finally{
    for(const server of [proxy,upstream]){server.closeAllConnections();server.close()}
    await closeWriter('security');
    const db = new Database(lab+'/.ktx-ui/security.sqlite',{readonly:true,fileMustExist:true});
    const rows = db.prepare("SELECT operation_id AS op,group_concat(phase,',') AS phases FROM (SELECT operation_id,phase FROM security_events ORDER BY seq) GROUP BY operation_id ORDER BY operation_id").all();
    console.log(JSON.stringify({rows}));
    db.close();
    for(const {op,phases} of rows) {
      const failed = ['65537','partial','revoked','expired'].includes(op.split('.')[0]);
      assert.equal(phases,'request_admitted,response_prepared,'+(failed?'response_failed':'response_delivered'));
    }
    assert.equal(rows.length,2*operations.size-2);
  }
}
main().catch(e=>{console.error(e.name,e.code,e.stack.split('\n').slice(1,4));process.exitCode=1});
