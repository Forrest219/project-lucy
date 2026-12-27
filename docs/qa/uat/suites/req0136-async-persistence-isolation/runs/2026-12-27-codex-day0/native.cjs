const fs=require('node:fs'),assert=require('node:assert/strict'),{Worker}=require('node:worker_threads');
const root='/lab136';
assert.equal(fs.statfsSync(root).type,0x01021994);
fs.writeFileSync(root+'/ktx.yaml','connections: {}\n',{flag:'wx'});
process.env.KTX_PROJECT_ROOT=root;
process.env.LUCY_AUDIT_DB=root+'/audit.sqlite';
const {performance:p}=require('node:perf_hooks');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const stat=()=>Object.fromEntries(fs.readFileSync('/sys/fs/cgroup/cpu.stat','utf8').trim().split('\n').map(l=>l.split(' ')).map(([k,v])=>[k,+v]));
(async()=>{
const {register}=await import('tsx/esm/api');register();
const {runWrite,writerStatus,closeWriter}=await import('./server/persistence/writer.ts');
const original=Worker.prototype.postMessage;
const cmd='audit.loadBudgetState';
const events=[];
Worker.prototype.postMessage=function(m,...args){
 if(m.kind===cmd){
   const e={send:p.now()};
   events.push(e);
   this.prependOnceListener('message', msg=>{ e.ack=p.now(); e.phase=msg.times; });
 }
 return original.call(this,m,...args);
};
console.log(JSON.stringify({image:process.env.LAB_IMAGE,revision:fs.readFileSync('/app/BUILD_REVISION','utf8').trim(),cpuMax:fs.readFileSync('/sys/fs/cgroup/cpu.max','utf8').trim(),node:process.version}));
for(let i=0;i<2;i++){
 for(const which of ['first','hot','hot2']){
  const before=stat(),start=p.now();
  let result;
  try{const v=await runWrite('audit',cmd,['lab'],{key:'lab'});result=v===null?'empty':'unexpected';}
  catch(e){result=e.code;}
  const elapsed=p.now()-start;
  const limit=p.now()+12000;
  while(writerStatus().audit.running && p.now()<limit)await wait(20);
  const event=events.shift(),after=stat(),timing={};
  if(event)for(const [key,x] of Object.entries({send:event.send,...event.phase,ack:event.ack}))timing[key]=Math.round(x-start);
  console.log(JSON.stringify({i,which,result,elapsed:Math.round(elapsed),timing,throttled:after.throttled_usec-before.throttled_usec,cpu:after.usage_usec-before.usage_usec,late:writerStatus().audit.late,sample:writerStatus().audit.lastTimeout}));
 }
 await closeWriter('audit');
}
})().catch(e=>{console.error(e.name,e.code,e.stack.split('\n').slice(1,3));process.exitCode=1});
