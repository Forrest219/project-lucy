const fs=require('node:fs'),w=require('node:worker_threads'),v8=require('node:v8'),crypto=require('node:crypto');
const tid=+fs.readlinkSync("/proc/thread-self").split("/").pop();
const domain=w.workerData?.lucyPersistence;
const hash=x=>typeof x==='string'?crypto.createHash('sha256').update(x).digest('hex').slice(0,16):null;
const emit=(op,data)=>fs.appendFileSync('/tmp/measure.ndjson',JSON.stringify({op,pid:process.pid,tid,thread:w.threadId,domain,at:performance.timeOrigin+performance.now(),...data})+'\n',{mode:0o600});
if(domain||w.isMainThread)emit("start",{});
globalThis.__record136=(op,kind,key,count)=>emit(op,{kind,key:hash(key),count});
if(domain){
  w.parentPort.on('message',m=>{
    if(!m.data)return;
    const ops=m.data.map(x=>{
      const a=v8.deserialize(x);
      return hash(a?.operationId??a?.[0]?.operationId??(m.kind.includes('Budget')?a[0]:undefined))
    });
    emit("receive",{id:m.id,g:m.generation,kind:m.kind,ops});
  });
  const send=w.parentPort.postMessage;
  w.parentPort.postMessage=function(m,...args){
    if(m.encoded)emit("reply",{id:m.id,g:m.generation,t:m.times,origin:performance.timeOrigin,results:m.encoded.map(x=>{const r=v8.deserialize(x);return {ok:r.ok && r.value?.ok!==false,code:r.code??r.value?.code,seq:r.value?.value?.seq,phase:r.value?.value?.phase,unconfirmed:r.writeUnconfirmed}})});
    return send.call(this,m,...args);
  };
}else if(w.isMainThread){
 const send=w.Worker.prototype.postMessage,seen=new WeakSet();
 w.Worker.prototype.postMessage=function(m,...rest){
   if(m?.generation && m?.data && m?.replyLimits){
     if(!seen.has(this)){
       seen.add(this);
       this.prependListener('message',r=>emit('ack',{child:this.threadId,id:r.id,g:r.generation}));
     }
     emit('send',{child:this.threadId,id:m.id,g:m.generation,kind:m.kind,until:performance.timeOrigin+m.until});
   }
   return send.call(this,m,...rest);
 };
}
if(w.isMainThread){
  const http=require("node:http");
  const orig=http.Server.prototype.emit;
  let index=0;
  http.Server.prototype.emit=function(type,...args){
    if(type==="request"){
      const [req,res]=args;
      if(req.url?.split("?")[0]==="/mcp"){
        const n=++index;
        emit("request",{n,method:req.method});
        const head=res.writeHead;
        res.writeHead=function(status,...rest){
          const op=hash(res.getHeader('x-gateway-operation-id')||res.getHeader('x-lucy-operation-id'));
          emit("head",{n,status,operation:op});
          return head.call(this,status,...rest);
        };
        for(const ev of ["finish","close"])res.once(ev,()=>emit(ev,{n,status:res.statusCode}));
      }
    }
    return orig.call(this,type,...args);
  }
}
if(domain || (w.isMainThread && /webui|server/.test(process.argv[1]||''))){
  const DB=require('/app/webui/node_modules/better-sqlite3');
  const prepare=DB.prototype.prepare;
  const target=db=>db.name?.match(/\/(security|audit)\.sqlite$/)?.[1];
  const seen=new WeakSet();
  DB.prototype.prepare=function(sql){
    const st=prepare.call(this,sql),file=target(this);
    if(!file||st.readonly)return st;
    if(!seen.has(this)){
      seen.add(this);
      emit("config",{file,full:prepare.call(this,'PRAGMA synchronous').get()?.synchronous,wal:prepare.call(this,'PRAGMA journal_mode').get()?.journal_mode});
    }
    if(w.isMainThread) {
      const source=sql.match(/^\s*(?:INSERT(?: OR \w+)? INTO|UPDATE|DELETE FROM)\s+([a-z_]+)/i)?.[1]||'other';
      const run=st.run;
      st.run=function(...args){
        const where=String(new Error().stack).split('\n').slice(2,6).map(l=>l.match(/([a-z0-9._-]+\.[cm]?[tj]s:\d+:\d+)/i)?.[1]||'runtime');
        emit("mainStatement",{file,source,where});
        return run.apply(this,args);
      };
    }
    return st;
  };
}
