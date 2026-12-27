const fs=require("node:fs"),assert=require("node:assert/strict"),DB=require("better-sqlite3");
const w=require("node:worker_threads");
if(w.workerData?.lucyPersistence==="audit"){
 const wait=new Int32Array(new SharedArrayBuffer(4));
 let kind;
 w.parentPort.on("message",m=>{kind=m.kind});
 const send=w.parentPort.postMessage;
 w.parentPort.postMessage=function(...args){
   if(kind==="audit.log"&&args[0].encoded){
     fs.appendFileSync("/lab136/dispatch",args[0].encoded.length+"\n");
     Atomics.wait(wait,0,0,30);
   }
   return send.apply(this,args);
 };
} else if(w.isMainThread) {
(async()=>{
 const root="/lab136";
 fs.writeFileSync(root+"/ktx.yaml","connections: {}\n");
 process.env.KTX_PROJECT_ROOT=root;
 process.env.LUCY_AUDIT_DB=root+"/audit.sqlite";
 const {register}=await import(require("node:url").pathToFileURL(require.resolve("tsx/esm/api")).href);register();
 const {writeLog}=await import("file:///app/webui/server/proxy/audit.ts");
 const {closeWriter,writerStatus}=await import("file:///app/webui/server/persistence/writer.ts");
 const send=i=>writeLog({ts:new Date().toISOString(),userId:"synthetic",client:"test",tool:"GET",ingressKind:"stream",outcome:"error",errorDetail:"subscription_closed_before_finish",durationMs:0,requestId:"",operationId:"burst-"+i});
 await send(-1);
 const start=performance.now();
 const outcomes=await Promise.all(Array.from({length:100},(_,i)=>send(i).then(id=>[i,id,performance.now()-start],e=>[i,e.code,performance.now()-start])));
 await new Promise(r=>setTimeout(r,500));
 const status=writerStatus().audit;
 const batches=fs.readFileSync(root+"/dispatch","utf8").trim().split("\n").map(Number);
 assert.equal(batches.shift(),1);
 const db=new DB(process.env.LUCY_AUDIT_DB,{readonly:true,fileMustExist:true});
 const rows=db.prepare("SELECT count(*) n,count(distinct operation_id) ids FROM access_log WHERE operation_id != 'burst--1'").get();
 db.close();
 for(let i=100;i<103;i++)await send(i);
 await closeWriter("audit");
 console.log(JSON.stringify({scope:"synthetic ACK delay per dispatch",ms:30,outcomes,batches,status,rows,recovery:3}));
})().catch(e=>{console.error(e.name,e.code);process.exitCode=1});
}
