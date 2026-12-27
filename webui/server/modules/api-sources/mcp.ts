import { verifyApiDelivery } from "./delivery.js";
import { sha256Hex } from "../../config-digest.js";
import { randomUUID } from "node:crypto";
import type { Identity } from "../../proxy/identity.js";
import { apiPermissionBranches, allowedToolNames, effectivePermissions } from "../../proxy/acl.js";
import { authorizationRefFromCapability, currentBarrierHandle } from "../../proxy/authorization-barrier.js";
import { getAuditDatabase } from "../../proxy/audit.js";
import type { ToolProfile } from "../../mcp/tool-registry.js";
import { API_RUN, QUERY, CATALOG, SCHEMA, apiRefs, isObject, type Branch } from "./branches.js";
import { apiCatalog, apiSchemas, toolsFor, usesApi, type ApiView } from "./discovery.js";
import { apiProof, compileApiQuery, QueryError } from "./query.js";
import { strictJson } from "./json.js";
import { apiSourcesEnabled, refreshApiSourceAuthority, listActiveAssets, isActiveAsset, watchActiveAsset, isValidApiGrant } from "./store.js";
import { executeApi, targetDigest } from "./executor.js";
import { ApiSourceError } from "./contract.js";
import type { CatalogSourceEntry } from "../../proxy/source-descriptions.js";

export async function apiViews(identity:Identity, profile:ToolProfile):Promise<ApiView[]> {
  if(profile!=="canonical" || !apiSourcesEnabled()) return [];
  const all=await apiPermissionBranches(identity);
  if(!all.length) return [];
  try { await refreshApiSourceAuthority(); } catch { return []; }
  return listActiveAssets().flatMap(asset=>{
    const branches=all.filter(({digest,scope,tool,...grant})=>grant.asset_id===asset.asset_id && isValidApiGrant(grant,asset));
    return branches.length && isActiveAsset(asset) ? [{asset,branches}] : [];
  });
}

export interface Route {
  views:ApiView[]; channel:boolean; invalid:boolean; includeDb:boolean; tool:string;
}

export async function apiRoute(identity:Identity,profile:ToolProfile,name:string,raw:unknown,body:Buffer):Promise<Route|undefined>{
  if(name!==API_RUN && (!apiSourcesEnabled() || profile!=="canonical" || ![QUERY,CATALOG,SCHEMA].includes(name))) return;
  const views=await apiViews(identity,profile).catch(()=>[]);
  const db=name===API_RUN || !views.length ? [] : await allowedToolNames(identity).catch(()=>[] as string[]);
  const legacy= name===QUERY?"lucy_query":name===SCHEMA?"lucy_read_source":"lucy_catalog";
  const includeDb=db.includes(legacy) || db.includes(name);
  if(!usesApi(name,raw,views,includeDb)) return;
  const channel=toolsFor(views).has(name);
  let invalid=false;
  if(channel){
    try {
      strictJson(body.toString("utf8"));
      if(isObject(raw) && (("follow_up" in raw && "followUp" in raw) || ("question" in raw && typeof raw.question!=="string")
        || ("follow_up" in raw && typeof raw.follow_up!=="boolean"))) invalid=true;
    } catch { invalid=true; }
  }
  return {views,channel,invalid,includeDb,tool:name};
}

// Never promote an arbitrary caller-controlled URL/header/cursor to an audited
// business input. The original question is captured separately by REQ-0218.
export function apiAuditInput(route: Route, args:unknown) {
  if (!route.channel || route.invalid || !isObject(args)) return {};
  const asset=route.views.find(v=>v.asset.contract.connection_id===args.connection_id && v.asset.contract.source===args.source);
  if (!asset) return {};
  const {connection_id,source,parameters,semantic}=asset.asset.contract;
  const safe:Record<string,unknown>={connection_id,source};
  const scalar=(v:unknown)=>["number","boolean","string"].includes(typeof v) && !/^https?:\/\//i.test(String(v));
  const inputs=args.parameters;
  if(route.tool===API_RUN && isObject(inputs)){
    safe.parameters=Object.fromEntries(parameters.filter(p=>p.source==="user" && Object.hasOwn(inputs,p.name) &&
      scalar(inputs[p.name])).map(p=>[p.name,inputs[p.name]]));
  }
  if(route.tool===QUERY && semantic && Array.isArray(args.filters)){
    safe.filters=args.filters.filter(f=>isObject(f) && f.field===source+"."+semantic.dimensions[0] &&
      [">=","<="].includes(String(f.op)) && scalar(f.value)).map(({field,op,value})=>({field,op,value}));
  }
  return safe;
}

type Journal = ReturnType<typeof newJournal>;
const readyJournals = new WeakSet<object>();
function newJournal(db:Awaited<ReturnType<typeof getAuditDatabase>>, traceId:string,subject:string,revision:string,assetId:string) {
  // Minimal durable delivery intent. No payload, argument, response snippet,
  // cursor, service identity or credential material is accepted by this API.
  if(!readyJournals.has(db)) {
    db.transaction(()=>{
      db.exec(`CREATE TABLE IF NOT EXISTS api_source_delivery (
    id TEXT PRIMARY KEY, trace_id TEXT NOT NULL, subject_ref TEXT NOT NULL, revision TEXT NOT NULL,
    created_ms INTEGER NOT NULL, state TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
    bytes INTEGER NOT NULL DEFAULT 0, elapsed_ms INTEGER NOT NULL DEFAULT 0, row_count INTEGER
  );
  CREATE TABLE IF NOT EXISTS api_source_attempt (
    delivery_id TEXT NOT NULL, attempt INTEGER NOT NULL, category TEXT NOT NULL,
    bytes INTEGER NOT NULL, elapsed_ms INTEGER NOT NULL,
    PRIMARY KEY(delivery_id,attempt)
  )`);
      // Earlier databases retain their records with unknown (null) fields.
      for(const [table,column,type] of [
        ["api_source_delivery","asset_id","TEXT"],
        ["api_source_delivery","cutoff_status","TEXT"],
        ["api_source_attempt","row_count","INTEGER"]
      ]) {
        const columns=db.prepare("PRAGMA table_info("+table+")").all() as {name:string}[];
        if(!columns.some(c=>c.name===column)) db.exec("ALTER TABLE "+table+" ADD COLUMN "+column+" "+type);
      }
    }).immediate();
    readyJournals.add(db);
  }
  const id=randomUUID();
  db.prepare("INSERT INTO api_source_delivery(id,trace_id,subject_ref,revision,created_ms,state,asset_id) VALUES(?,?,?,?,?,'intent',?)")
    .run(id,traceId,sha256Hex(subject),revision,Date.now(),assetId);
  const state=db.prepare("UPDATE api_source_delivery SET state=?,row_count=? WHERE id=?");
  const prepared=db.prepare("UPDATE api_source_delivery SET state='prepared',row_count=?,cutoff_status='not_checked' WHERE id=?");
  const sent=db.prepare("UPDATE api_source_delivery SET attempts=? WHERE id=?");
  const record=db.prepare("INSERT INTO api_source_attempt(delivery_id,attempt,category,bytes,elapsed_ms,row_count) VALUES(?,?,?,?,?,?)");
  const cost=db.prepare("UPDATE api_source_delivery SET bytes=bytes+?,elapsed_ms=elapsed_ms+? WHERE id=?");
  function mark(stmt: typeof state,...args:unknown[]){
    try { if(stmt.run(...args,id).changes===1) return; } catch { /* never expose database errors */ }
    throw new QueryError("audit_unavailable");
  }
  return {
    sending:(attempt:number)=>mark(sent,attempt),
    observe:db.transaction((event:{attempt:number;status:string;bytes:number;elapsedMs:number;rows:number|null})=>{
      record.run(id,event.attempt,event.status,event.bytes,event.elapsedMs,event.rows);
      mark(cost,event.bytes,event.elapsedMs);
    }),
    prepared:(rows:number)=>mark(prepared,rows),
    finish:(outcome:"closed"|"written"|"failed",rows:number|null)=>{
      // On journal failure leave the durable state unresolved, never retry the operation.
      function settle(attempt:number) {
        try { mark(state,outcome,rows); }
        catch {
          // Retry only a minimal state transition. After a crash a prepared
          // entry means delivery unknown and cannot authorize a second send.
          if(attempt<4) setTimeout(()=>settle(attempt+1),100*2**attempt).unref();
        }
      }
      settle(0);
    }
  };
}

export interface CallContext {
  identity:Identity;
  session?:string|null;
  requestId:string|number;
  traceId:string;
  signal:AbortSignal;
  deadlineMs:number;
  current:()=>boolean;
  checkBinding:()=>Promise<boolean>;
  database:()=>Promise<CatalogSourceEntry[]>;
  send:(body:string,onFinish:(written:boolean)=>void)=>void;
}

function success(id:string|number,payload:Record<string,unknown>,delivery?:{traceId:string;daily:boolean}) {
  const meta=delivery && {traceId:delivery.traceId,answer_verifiability:payload.answer_verifiability};
  const result={content:[{type:"text",text:JSON.stringify(payload)}],structuredContent:payload,...(meta?{_meta:{lucy:meta}}:{})};
  if(Buffer.byteLength(JSON.stringify(result))>256*1024) throw new QueryError("incomplete_result");
  const frame=JSON.stringify({jsonrpc:"2.0",id,result});
  if(delivery) verifyApiDelivery(JSON.parse(frame).result,payload,delivery.traceId,delivery.daily);
  return frame;
}

const recovery:Record<string,string> = {
  scope_required:"请从当前授权范围中选择一个 scope_id 后重试。若有更多选项，请用 data_schema_get 逐页读取定义。",
  scope_expired:"请重新读取数据源定义，再选择当前可用的范围。",
  invalid_arguments:"请按数据源定义检查业务参数和范围，勿传入保留参数。",
  unsupported_query_shape:"仅支持声明的原生粒度和有界查询。请读取定义，按日期区间和获授指标重试。",
  source_busy:"当前接口繁忙，请稍后重试。",
  source_timeout:"上游响应超时，请缩小查询范围后重试。",
  incomplete_result:"未能取得完整结果，请缩小范围后重试。",
  source_unavailable:"请重新列出可见数据源。",
  cursor_expired:"目录已更新，请从第一页重新读取。",
  source_contract_changed:"返回结构或范围证明异常，请联系治理方。",
  caliber_binding_violation:"当前问询已绑定其他口径，请发起新问询。",
  audit_unavailable:"当前无法受理调用记录，请稍后重试。",
  authorization_revoked:"授权已变化，请重新发现可用资产。",
  source_error:"上游未能返回有效结果，请凭追踪号联系治理方。"
};

export async function runApiCall(route:Route,args:unknown,ctx:CallContext) {
  const {identity,session,signal,requestId}=ctx;
  const barrier=currentBarrierHandle();
  const binding=JSON.stringify([identity.userId,identity.tokenHashPrefix,identity.tokenLabel,session??null,"canonical"]);
  const tool=route.tool;
  let recoveryHints:Record<string,unknown>|undefined;
  const controller=new AbortController();
  const combined=AbortSignal.any([signal,controller.signal]);
  let journal:Journal|undefined;
  let count:number|null=null;
  let release=()=>{};
  let checked=route.views;
  let attempts=0;
  function current() {
    return !combined.aborted && ctx.current() && !!barrier && barrier.sendAdmission()==="allow" && checked.every(v=>isActiveAsset(v.asset));
  }
  function check(){
    if(!current()) throw new QueryError("authorization_revoked");
    if(Date.now()>=ctx.deadlineMs) throw new QueryError("source_timeout");
  }
  function bind(branches:Branch[]){
    barrier?.setAuthorizationRefs(apiRefs(identity.userId,branches,tool));
  }
  try {
    if(!route.channel) throw new QueryError("source_unavailable");
    if(route.invalid || !isObject(args)) throw new QueryError("invalid_arguments");
    let body:string;
    bind(route.views.flatMap(v=>v.branches));
    if(tool===CATALOG){
      const permissions=route.includeDb ? await effectivePermissions(identity):null;
      if(permissions?.ok) {
        const p=permissions.permissions;
        barrier?.setAuthorizationRefs([...apiRefs(identity.userId,route.views.flatMap(v=>v.branches),tool),
          ...p.capabilities.map(cap=>authorizationRefFromCapability(identity.userId,cap,p)),
          {subjectId:identity.userId,tool:"lucy_catalog",sourceKey:"*",rowGrantRef:"all"}]);
      }
      const sources=permissions?.ok ? await ctx.database():[];
      body=success(requestId,apiCatalog(route.views,sources,args,binding));
    } else if(tool===SCHEMA){
      body=success(requestId,apiSchemas(route.views,args,binding));
    } else {
      const view=route.views.find(v=>v.asset.contract.connection_id===args.connection_id && v.asset.contract.source===args.source);
      if(!view) throw new QueryError("source_unavailable");
      checked=[view];
      const asset=view.asset;
      const authorized=view.branches.filter(b=>b.tool===tool);
      if(authorized.length) recoveryHints={
        definition:{connection_id:asset.contract.connection_id,source:asset.contract.source},
        required_parameters:asset.contract.parameters.filter(p=>p.source==="user"&&p.required).map(p=>p.name),
        omit_scope_id:authorized.length===1
      };
      const plan=compileApiQuery(asset,view.branches,tool===API_RUN?"A":"B",args,binding);
      bind([plan.branch]);
      if(!await ctx.checkBinding()) throw new QueryError("caliber_binding_violation");
      check();
      release=watchActiveAsset(asset,()=>controller.abort());
      const expectedTargetDigest=targetDigest(asset.contract);
      try {
        journal=newJournal(await getAuditDatabase(),ctx.traceId,identity.userId,asset.revision,asset.asset_id);
      } catch { throw new QueryError("audit_unavailable"); }
      const audit=journal;
      check();
      const result=await executeApi(asset.contract,{
        subjectId:identity.userId,scope:plan.branch.scope,parameters:plan.parameters,fields:plan.fields,
        signal:combined,deadlineMs:ctx.deadlineMs,expectedTargetDigest,checkCurrent:check,
        beforeSend:n=>{ check(); audit.sending(n); attempts=n; check(); },onAttempt:audit.observe
      });
      check();
      const proof=apiProof(asset,plan,result.upstream,null);
      count=result.rows.length;
      body=success(requestId,{rows:result.rows,answer_verifiability:proof},{traceId:ctx.traceId,daily:!!asset.contract.semantic});
      audit.prepared(count);
    }
    check();
    ctx.send(body,written=>journal?.finish(written?"written":"closed",count));
    return {bytes:Buffer.byteLength(body),attempts,reason:undefined};
  }catch(error){
    journal?.finish("failed",null);
    const raw=error instanceof QueryError || error instanceof ApiSourceError ? error.reason : "source_error";
    const reason=!current()?"authorization_revoked":Object.hasOwn(recovery,raw)?raw:"source_error";
    const detail={reason,next_step:recovery[reason],trace_id:ctx.traceId,
      ...(["invalid_arguments","scope_expired","unsupported_query_shape"].includes(reason)?recoveryHints:{}),...(reason===raw && error instanceof QueryError?error.hints:{})};
    const failure=(data:object)=>({isError:true,data,content:[{type:"text",text:JSON.stringify(data)}]});
    let result=failure(detail);
    if(Buffer.byteLength(JSON.stringify(result))>256*1024) {
      result=failure({reason,next_step:recovery[reason],trace_id:ctx.traceId});
    }
    const body=JSON.stringify({jsonrpc:"2.0",id:requestId,result});
    ctx.send(body,()=>{});
    return {bytes:Buffer.byteLength(body),attempts,reason};
  }finally{
    release();
  }
}
