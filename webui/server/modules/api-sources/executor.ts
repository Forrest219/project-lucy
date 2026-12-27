import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { type IncomingMessage } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { createGunzip, createInflate } from "node:zlib";
import type { TLSSocket } from "node:tls";
import {
  ApiSourceError, safeTemplate, validateContract, validateParameters, type ApiContract, type ApiResult, type ExecuteOptions
} from "./contract.js";
import { acquireLease } from "./budget.js";
import { PageCollector } from "./results.js";
import { resolveTarget } from "./targets.js";

export { refreshTargets, listTargetIds, targetDigest, targetScopes } from "./targets.js";

type Target = Awaited<ReturnType<typeof resolveTarget>>;
interface WireRequest { path:string; body?:string }
const MAX_BODY_BYTES=1048576;

function fail(reason: string): never { throw new ApiSourceError(reason); }

function compile(c: ApiContract, target: Target, params: Record<string,unknown>,
    scope: string, cursor: string | number | undefined): WireRequest {
  let path=target.url.pathname.replace(/\/$/,"") + c.path;
  const query=new URLSearchParams();
  const body: Record<string,unknown>=Object.create(null);
  for (const p of c.parameters) {
    const v=p.source==="page" ? cursor : p.source==="policy" ? scope :
      p.source==="constant" ? p.value : Object.hasOwn(params,p.name) ? params[p.name] : undefined;
    if (v===undefined) continue;
    if (p.in==="query") query.append(p.name,String(v));
    if (p.in==="body") body[p.name]=v;
    if (p.in==="path") path=path.replace("{" + p.name + "}",encodeURIComponent(String(v)));
  }
  if (path.includes("{") || !safeTemplate(path)) fail("invalid_arguments");
  if (query.size) path+="?" + query.toString();
  if (Buffer.byteLength(path)>8192) fail("invalid_arguments");
  return {path,body:c.method==="POST" ? JSON.stringify(body) : undefined};
}

function assertTime(deadline:number, signal: AbortSignal) {
  if (signal.aborted || Date.now()>=deadline) fail("source_timeout");
}

async function bounded<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) fail("source_timeout");
  let abort: ()=>void;
  const stop = new Promise<never>((_,reject)=>{
    abort=()=>reject(new ApiSourceError("source_timeout"));
    signal.addEventListener("abort",abort,{once:true});
  });
  try { return await Promise.race([task,stop]); }
  finally { signal.removeEventListener("abort",abort!); }
}

// DNS approval covers the entire result set, then dials exactly one approved peer.
// Disable pooling so a fresh DNS and certificate check precedes every send.
async function exchange(c: ApiContract, target: Target, wire: WireRequest, opts: ExecuteOptions,
    signal: AbortSignal, deadline: number, attempt:number, charge:()=>void, dispatched:()=>void): Promise<IncomingMessage> {
  const host=target.url.hostname;
  const addresses=await bounded(lookup(host,{all:true,verbatim:true}),signal);
  if (!addresses.length || addresses.some(a=>!target.allow(a.address))) fail("source_unavailable");
  const pinned=addresses[0];
  assertTime(deadline,signal);
  opts.checkCurrent?.();
  return new Promise<IncomingMessage>((resolve,reject)=>{
    const req=request({
      hostname:host, port:target.url.port || 443, path:wire.path, method:c.method, agent:false,
      servername:host, ca:target.ca, rejectUnauthorized:true, signal, family:pinned.family,
      lookup:(_host,_options,cb)=>cb(null,pinned.address,pinned.family),
      headers:{Accept:"application/json","Accept-Encoding":"gzip, deflate"},
      maxHeaderSize:16384
    });
    req.once("error",reject);
    req.once("response",resolve);
    req.once("socket",raw=>{
      const socket=raw as TLSSocket;
      socket.once("secureConnect",()=>{
        const send=async()=>{
          if (!socket.authorized || socket.remoteAddress!==pinned.address) fail("source_unavailable");
          assertTime(deadline,signal);
          const current=await bounded(resolveTarget(c),signal);
          if (target.digest!==current.digest) fail("source_unavailable");
          if (wire.body!==undefined) {
            req.setHeader("Content-Type","application/json");
            req.setHeader("Content-Length",Buffer.byteLength(wire.body));
          }
          req.setHeader(current.authHeader.name,current.authHeader.value);
          // A local rate rejection is neither a delivery intent nor an HTTP
          // attempt. Admit it before the durable pre-send journal entry.
          assertTime(deadline,signal);
          opts.checkCurrent?.();
          charge();
          const authorization=opts.beforeSend(attempt);
          if (authorization) await bounded(authorization,signal);
          assertTime(deadline,signal);
          opts.checkCurrent?.();
          req.end(wire.body);
          dispatched();
        };
        void send().catch(err=>{ reject(err); req.destroy(); });
      });
    });
  });
}

async function readBody(res:IncomingMessage, signal:AbortSignal, counter:{used:number}):Promise<string> {
  const media=String(res.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  if (media!=="application/json" && !/^application\/[\w.-]+\+json$/.test(media)) fail("source_contract_changed");
  const encoding=String(res.headers["content-encoding"] ?? "identity").toLowerCase();
  let stream: Readable=res;
  let done: Promise<void> | undefined;
  if (encoding==="gzip" || encoding==="deflate") {
    const decoder=encoding==="gzip" ? createGunzip() : createInflate();
    stream=decoder;
    done=pipeline(res,decoder,{signal});
    void done.catch(()=>{}); // The pipeline is awaited alongside the decoded stream below.
  } else if (encoding!=="identity") fail("source_contract_changed");
  const pieces:Buffer[]=[];
  for await (const chunk of stream) {
    counter.used+=chunk.length;
    if (counter.used>MAX_BODY_BYTES) fail("incomplete_result");
    pieces.push(chunk);
  }
  await done;
  if (!res.complete) fail("incomplete_result");
  return new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(pieces));
}

async function execute(c:ApiContract, options:ExecuteOptions, deadline:number, signal:AbortSignal):Promise<ApiResult> {
  assertTime(deadline,signal);
  const target=await bounded(resolveTarget(c),signal);
  if (options.expectedTargetDigest!==undefined && options.expectedTargetDigest!==target.digest) fail("source_unavailable");
  const trial=options.trial===true;
  const scope=trial ? c.trial.scope : options.scope;
  if (!trial && !target.scopes.includes(scope)) fail("source_unavailable");
  const args=trial ? c.trial.parameters : options.parameters;
  validateParameters(c,args);
  const columns=trial ? [] : options.fields;
  if (!trial && (!Array.isArray(columns) || !columns.length || columns.length>c.fields.length ||
      new Set(columns).size!==columns.length || columns.some(k=>!c.fields.some(f=>f.name===k && !f.internal)))) fail("invalid_arguments");
  const parameters={...args};
  const collected=new PageCollector(c,scope,parameters,[...columns],trial);
  const budget=await acquireLease(c.connection_id,options.subjectId,deadline);
  const counter={used:0};
  let retries=0, page=1;
  let cursor:string | number | undefined=c.pagination?.kind==="page" ? 1 : undefined;
  try {
    for (let attempt=1;attempt<=4;attempt++) {
      assertTime(deadline,signal);
      const wire=compile(c,target,parameters,scope,cursor);
      const start=Date.now();
      const cutoff=Math.min(start+3000,deadline);
      const callSignal=AbortSignal.any([signal,AbortSignal.timeout(3000)]);
      const priorBytes=counter.used;
      let status="source_error";
      let sent=false;
      let rows:number|null=null;
      let response:IncomingMessage | undefined;
      try {
        response=await exchange(c,target,wire,options,callSignal,cutoff,attempt,budget.charge,()=>{sent=true;});
        const code=response.statusCode ?? 0;
        if (code===429) fail("source_busy");
        if (code!==200) {
          status="http_" + code;
          if (!(c.method==="GET" && [502,503,504].includes(code) && retries===0 &&
                Date.now()+100 < deadline && attempt<4)) fail("source_error");
          retries++;
        } else {
          const raw=await readBody(response,callSignal,counter);
          const before=collected.verifiedRows;
          const next=collected.add(raw,page);
          rows=collected.verifiedRows-before;
          assertTime(cutoff,callSignal);
          if (next===null) {
            const result=collected.finish();
            assertTime(cutoff,callSignal);
            status="success";
            return result;
          }
          cursor=next;
          page++;
          status="page";
        }
      } catch (e) {
        assertTime(cutoff,callSignal);
        if (e instanceof ApiSourceError) {
          if (status==="source_error") status=e.reason;
          throw e;
        }
        fail("source_error");
      } finally {
        response?.destroy();
        if (callSignal.aborted || Date.now()>=cutoff) status="source_timeout";
        if (sent && options.onAttempt) {
          try {
            const event=options.onAttempt({attempt,status,rows,bytes:counter.used-priorBytes,elapsedMs:Date.now()-start});
            if (event) await bounded(event,signal);
          } catch { fail("audit_unavailable"); }
        }
        assertTime(deadline,signal);
      }
      if (status!=="page") await sleep(50,undefined,{signal});
    }
    return fail("incomplete_result");
  } finally { budget.release(); }
}

export async function executeApi(contract:ApiContract, options:ExecuteOptions):Promise<ApiResult> {
  const start=Date.now();
  const deadline=Math.min(start+8000,options.deadlineMs ?? Infinity);
  if (!Number.isFinite(deadline) || deadline<=start) fail("source_timeout");
  const timer=AbortSignal.timeout(Math.ceil(deadline-start));
  const signal=options.signal ? AbortSignal.any([timer,options.signal]) : timer;
  try {
    if (!options.subjectId || typeof options.beforeSend!=="function") fail("source_unavailable");
    return await execute(validateContract(contract),options,deadline,signal);
  } catch (e) {
    if (e instanceof ApiSourceError) throw e;
    assertTime(deadline,signal);
    // Never propagate native network/decoder errors, which can include raw URLs and response text.
    return fail("source_error");
  }
}
