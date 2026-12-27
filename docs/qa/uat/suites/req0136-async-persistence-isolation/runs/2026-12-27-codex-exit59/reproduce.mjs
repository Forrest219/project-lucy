// Synthetic loopback only. No Lucy server, file mutations, or real identities.
// Run one case per process. The weak-reference instrumentation is confined
// to two optional controls. Live sockets are counted BEFORE forced teardown.
import http from 'node:http';
import {randomUUID} from 'node:crypto';
import {getEventListeners} from 'node:events';
import {readFileSync} from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';
import {exerciseStreams} from './client.mjs';

const mode=process.argv[2] ?? 'gc';
if (!['gc','plain','shift','inner','outer'].includes(mode) || !global.gc)
  throw Error('Use node --expose-gc reproduce.mjs gc|plain|shift|inner|outer');
const {events}=JSON.parse(readFileSync(new URL('cancel.json',import.meta.url)));
const timing=events.map(([,start,end])=>Math.round(end-start));
const cut=mode==='shift'?137:159;
const kept=[],refs=[],active=new Set();
let posts=0,gets=0,closed=0,inside=false,release;
const barrier=new Promise(resolve=>{release=resolve});
if(mode==='inner'||mode==='outer'){
  globalThis.WeakRef=class extends WeakRef {
    constructor(object){
      super(object);
      if(inside && object instanceof AbortController){
        refs.push(this);
        if(mode==='inner')kept.push(object);
      }
    }
  };
}

const server=http.createServer(async (req,res)=>{
  if(req.method==='GET'){
    const seq=++gets;
    active.add(seq);
    res.once('close',()=>{active.delete(seq);closed++});
    if(seq>cut)await barrier;
    await wait(timing[199+seq]);
    res.writeHead(200,{'content-type':'text/event-stream','x-gateway-operation-id':'mcp_'+randomUUID()});
    res.flushHeaders();
    if(seq===cut)setTimeout(async()=>{
      if(mode!=='plain')for(let i=0;i<3;i++){global.gc();await wait(3)}
      if(refs.length)console.log(JSON.stringify({
        liveInner:refs.slice(100).filter(r=>r.deref()).length,
        listeners:mode==='outer'?kept.slice(100).map(s=>getEventListeners(s,'abort').length).join(''):undefined
      }));
      release();
    },90);
    return;
  }
  if(req.method==='POST')await wait(timing[posts++]);
  let body='';
  for await(const chunk of req)body+=chunk;
  if(body && JSON.parse(body).method==='initialize'){
    res.setHeader('mcp-session-id',randomUUID());
    res.end(JSON.stringify({id:JSON.parse(body).id,result:{protocolVersion:'2025-03-26'}}));
  }else{res.writeHead(202);res.end()}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url='http://127.0.0.1:'+server.address().port+'/mcp';
const task=exerciseStreams(init=>{
  inside=init.method==='GET';
  if(inside && mode==='outer')kept.push(init.signal);
  try{return fetch(url,{...init,redirect:'error',headers:{...init.headers,'x-loopback':'synthetic'}})}
  finally{inside=false}
},async()=>{
  await wait(900);
  return closed===100||closed===200?100:closed%100;
});
const result=await Promise.race([task,wait(19000,null,{ref:false})]);
console.log(JSON.stringify({node:process.version,undici:process.versions.undici,mode,gets,closed,
  remaining:[...active],aborted:result?.waves.map(w=>w.aborted),completed:Boolean(result)}));
server.closeAllConnections();
server.close();
process.exit(0);
