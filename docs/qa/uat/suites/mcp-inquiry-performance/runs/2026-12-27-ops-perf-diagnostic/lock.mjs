import {Worker} from 'node:worker_threads'
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises'
import {once} from 'node:events'
import path from 'node:path'
const tmp=path.join(process.cwd(),'inbox')
await mkdir(tmp,{recursive:true})
const p=await mkdtemp(path.join(tmp,'mip-lock-'))
process.env.KTX_PROJECT_ROOT=p;process.env.LUCY_AUDIT_DB=path.join(p,'audit.sqlite')
await writeFile(path.join(p,'ktx.yaml'),'connections: {}\n')
const repo=path.resolve(process.argv[2])
const {writeLog,closeAuditDb}=await import(repo+'/webui/server/proxy/audit.ts')
const log=i=>writeLog({operationId:'mip-'+i,ts:new Date().toISOString(),userId:'diagnostic',tool:'data_query_run',requestId:i,durationMs:1,outcome:'ok',ledgerSeq:0,spans:[{spanId:'mip-'+i,traceId:'mip-'+i,parentSpanId:null,seq:1,stage:'admission',status:'ok',startedAtMs:0,durationMs:1,reasonCode:null,reasonParam:null,errorCategory:null,attrsJson:null,derivationVersion:'v2p5-2'}]})
await log(0)
const sqlite=repo+'/webui/node_modules/better-sqlite3'
const hold=new Worker(`const {workerData,parentPort}=require('node:worker_threads')
const db=new (require(workerData))(process.env.LUCY_AUDIT_DB)
parentPort.on('message',ms=>{db.exec('BEGIN IMMEDIATE');parentPort.postMessage(1);setTimeout(()=>db.exec('ROLLBACK'),ms)})`,{workerData:sqlite,execArgv:[],eval:true})
try{
for(let i=1;i<=3;i++){
 hold.postMessage(1100);await once(hold,'message')
 const start=performance.now();let last=start,peak=0,acks=0
 const timer=setInterval(()=>{const t=performance.now();peak=Math.max(peak,t-last-10);last=t;acks++},10)
 const id=await log(i);const t=performance.now()
 await new Promise(r=>setTimeout(r,20));clearInterval(timer)
 console.log(JSON.stringify({probe:i,holdMs:1100,elapsedMs:Math.round(t-start),peakDelayMs:Math.round(peak),ticks:acks,committedId:id}))
}
}finally{await hold.terminate();closeAuditDb();await rm(p,{recursive:true,force:true})}
