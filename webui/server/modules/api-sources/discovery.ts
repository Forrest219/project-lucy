import type { WireToolDef } from "../../mcp/tool-profile.js";
import { stableJson, sha256Hex } from "../../config-digest.js";
import { API_RUN, CATALOG, QUERY, SCHEMA, isObject, type Branch } from "./branches.js";
import { QueryError, scopeOptions, selector } from "./query.js";
import type { ActiveAsset } from "./store.js";

export type ApiView = {asset: ActiveAsset; branches: Branch[]};
export const toolsFor = (views: ApiView[]) => new Set(views.flatMap(v=>[CATALOG, SCHEMA,...v.branches.map(b=>b.tool)]));

const string = {type:"string",minLength:1};
const array = {type:"array",items:string,minItems:1,uniqueItems:true};
const common = {connection_id:string, source:string, scope_id:string, question:string, follow_up:{type:"boolean"}};
const definitions: Record<string,WireToolDef> = {
  [API_RUN]: {name:API_RUN, description:"先用 data_schema_get 读取业务参数名和类型，再按 parameters 对象执行只读操作。仅一个可用范围时省略 scope_id。禁止传入目标、凭据、区域或游标。",
    inputSchema:{type:"object",properties:{...common,parameters:{type:"object"},fields:array},
      required:["connection_id","source","parameters"],additionalProperties:false}},
  [CATALOG]: {name:CATALOG, description:"列出有权读取的数据源，使用 next_cursor 继续翻页。",
    inputSchema:{type:"object",properties:{connection_id:string,query:string,limit:{type:"integer",minimum:1,maximum:200},cursor:string}}},
  [SCHEMA]: {name:SCHEMA, description:"API 操作只传 connection_id 和 source，均取自目录，不要再传 connectionId、sourceName 或 nameKind。多个可用范围时选一个 scope_id。按 next_scope_cursor 传 scope_cursor 读取该操作下一页。",
    inputSchema:{type:"object",properties:{connection_id:string,source:string,scope_cursor:string,sources:{...array,maxItems:4}},required:["connection_id"]}},
  [QUERY]: {name:QUERY, description:"API 操作只接受 connection_id、source 和定义中声明的原生粒度、指标、双边日期筛选。",
    inputSchema:{type:"object",properties:{...common,dimensions:{type:"array"},measures:array,
      filters:{type:"array"},order_by:{type:"array"}},required:["connection_id","source","dimensions","measures","filters"]}}
};

export function includeApiTools(projected: WireToolDef[], views: ApiView[]):WireToolDef[] {
  const permitted = toolsFor(views);
  const result = projected.filter(t=>t.name!==API_RUN);
  for (const name of permitted) {
    const def=definitions[name];
    const idx=result.findIndex(t=>t.name===name);
    if(idx<0) result.push(def);
    else {
      const tool=result[idx];
      // These are shared tools. The upstream schema's legacy required keys
      // would force a client to send mutually exclusive aliases. Both DB
      // aliases still resolve on the wire. Advertise one spelling to new clients.
      const schema = tool.inputSchema ?? {};
      const properties = {...schema.properties as Record<string,unknown>};
      for (const legacy of ["connectionId","sourceName","orderBy"]) delete properties[legacy];
      if (properties.nameKind) {
        properties.name_kind = properties.nameKind;
        delete properties.nameKind;
      }
      const merged:Record<string,unknown> = {
        type:"object", properties:{...properties,...def.inputSchema?.properties as object}
      };
      if (name===SCHEMA || name===QUERY) merged.required=["connection_id"];
      result[idx]={...tool,description:[tool.description,def.description].filter(Boolean).join(" "),
        inputSchema:merged};
    }
  }
  return result;
}

function publicAsset({asset,branches}: ApiView) {
  const {connection_id,source}=asset.contract;
  return {kind:"api",connection_id,source,revision:asset.revision,schema_version:"api-1",
    definition:{connection_id,source},
    modes:[...new Set(branches.map(b=>b.mode))],tools:[...new Set(branches.map(b=>b.tool))]};
}

function schema(v:ApiView,binding:string) {
  const c=v.asset.contract;
  const fields = c.fields.filter(f=>!f.internal && v.branches.some(b=>b.fields.includes(f.name)));
  const semantic=c.semantic;
  const target={connection_id:c.connection_id,source:c.source};
  const inputs=c.parameters.filter(p=>p.source==="user");
  const examples:Record<string,unknown>={};
  const a=v.branches.find(b=>b.mode==="A");
  const b=v.branches.find(b=>b.mode==="B");
  if(a) examples[API_RUN]={...target,parameters:Object.fromEntries(inputs.filter(p=>p.required).map(p=>[
    p.name,p.type==="date"?"YYYY-MM-DD":"<"+p.type+">"
  ]))};
  if(b&&semantic) {
    const field=c.source+"."+semantic.dimensions[0];
    examples[QUERY]={...target,dimensions:[{field}],
      measures:semantic.measures.filter(m=>b.fields.includes(m)).slice(0,1).map(m=>c.source+"."+m),
      filters:[">=","<="].map(op=>({field,op,value:"YYYY-MM-DD"}))};
  }
  return {...publicAsset(v),grain:c.grain,timezone:c.timezone,examples,
    parameters:inputs.map(({name,type,required,min,max,enum:values})=>{
      const domains=v.branches.map(branch=>branch.parameter_domains[name]);
      const allowed=domains.every(d=>d.values) ? [...new Set(domains.flatMap(d=>d.values??[]))] : values;
      return {name,type,required,min,max,values:allowed};
    }),
    fields:fields.map(({name,label,type,nullable,unit})=>({name,label,type,nullable,unit})),
    scope_options:scopeOptions(v.branches,binding),
    ...(semantic && v.branches.some(b=>b.mode==="B") ? {semantic:{
      dimensions:semantic.dimensions,measures:semantic.measures.filter(m=>v.branches.some(b=>b.mode==="B"&&b.fields.includes(m))),
      filters:[">=","<="], order:b?.sort_fields.includes(semantic.dimensions[0])?"asc":undefined, max_days:semantic.max_days
    }} : {}),
    notice:"上游业务结果不落库。用户问询和业务输入按隐私设置记录。示例中占位符须替换为业务输入。按调用模式查看 scope_options，只有一个选项时省略 scope_id，多个选项时使用对应原值，禁止直接传入策略参数。"};
}

// Authorize the complete request before paging a definition. Bind the
// cursor to this user/session, revision and the exact ordered grant set.
function definitionPage(v:ApiView,binding:string,raw?:unknown) {
  const branches=v.branches;
  const key=sha256Hex(stableJson(["scopes",v.asset.asset_id,v.asset.revision,branches.map(b=>b.digest)]));
  const cursor=(n:number)=>n+"."+selector(binding,key,n);
  const offset=raw===undefined ? 0 : Number(String(raw).split(".")[0]);
  if(raw!==undefined && (!Number.isSafeInteger(offset)||offset<1||offset>=branches.length||raw!==cursor(offset))) {
    throw new QueryError("cursor_expired");
  }
  let end=Math.min(offset+16,branches.length);
  while(end>offset) {
    const entry={...schema({...v,branches:branches.slice(offset,end)},binding),
      scope_count:branches.length,next_scope_cursor:end<branches.length?cursor(end):null};
    const payload={sources:[entry]};
    if(Buffer.byteLength(JSON.stringify({content:[{type:"text",text:JSON.stringify(payload)}],structuredContent:payload}))<=256*1024) return entry;
    end=offset+Math.floor((end-offset)/2);
  }
  throw new QueryError("incomplete_result");
}

// Check one complete branch at grant time, including the largest scope
// label. Oversized definitions must be narrowed before they can be offered.
export function singleScopeFits(asset:ActiveAsset,branch:Branch):boolean {
  try {
    const item=definitionPage({asset,branches:[branch]},"validation");
    const payload={sources:[{...item,scope_count:999999,next_scope_cursor:"x".repeat(80)}]};
    return Buffer.byteLength(JSON.stringify({content:[{type:"text",text:JSON.stringify(payload)}],structuredContent:payload}))<=256*1024;
  } catch { return false; }
}

export function apiSchemas(views:ApiView[],args:Record<string,unknown>,binding:string) {
  const names = args.sources ?? [args.source];
  if (Object.keys(args).some(k=>!["connection_id","source","sources","scope_cursor"].includes(k)) ||
      ("sources" in args && "source" in args) || !Array.isArray(names) || names.length<1 || names.length>4 ||
      names.some(n=>typeof n!=="string") || new Set(names).size!==names.length) throw new QueryError("invalid_arguments");
  if(args.scope_cursor!==undefined && (typeof args.scope_cursor!=="string" || names.length!==1)) throw new QueryError("invalid_arguments");
  const targets=names.map(name=>{
    const v=views.find(item=>item.asset.contract.connection_id===args.connection_id && item.asset.contract.source===name);
    if(!v) throw new QueryError("source_unavailable");
    return v;
  });
  return {sources:targets.map(v=>definitionPage(v,binding,args.scope_cursor))};
}

type DatabaseSource = {connectionId?:string;sourceName:string;schema?:string};
export function apiCatalog(views:ApiView[],db:DatabaseSource[],args:Record<string,unknown>,binding:string) {
  const limit=args.limit??50;
  if (!Number.isInteger(limit) || typeof limit!=="number" || limit<1 || limit>200 ||
      Object.keys(args).some(k=>!["connection_id","query","limit","cursor","scope"].includes(k)) ||
      [args.connection_id,args.query,args.cursor].some(k=>k!==undefined && typeof k!=="string") ||
      (args.scope!==undefined && !["connections","sources","all"].includes(String(args.scope)))) throw new QueryError("invalid_arguments");
  const sources=[
    ...db.map(s=>({...s,kind:"database",connection_id:s.connectionId??"",source:s.sourceName})),
    ...views.map(publicAsset)
  ].filter(s=>(!args.connection_id || s.connection_id===args.connection_id) &&
    (s.connection_id+"."+s.source).toLowerCase().includes(String(args.query??"").toLowerCase()));
  sources.sort((a,b)=>a.kind.localeCompare(b.kind)||a.connection_id.localeCompare(b.connection_id)||a.source.localeCompare(b.source));
  const connections=[...new Set(sources.map(s=>s.connection_id))];
  const onlyConnections=args.scope==="connections";
  const total=onlyConnections?connections.length:sources.length;
  const scope=sha256Hex(stableJson([args.connection_id,args.query,args.scope,limit,
    views.flatMap(v=>v.branches.map(b=>b.digest)).sort(),sources.map(s=>[s.kind,s.connection_id,s.source])]));
  const cursor=(n:number)=>n+"."+selector(binding,scope,n);
  const offset=args.cursor===undefined?0:Number(String(args.cursor).split(".")[0]);
  if (args.cursor!==undefined && (!Number.isSafeInteger(offset)||offset<0||args.cursor!==cursor(offset))) {
    throw new QueryError("cursor_expired");
  }
  return {sources:onlyConnections?[]:sources.slice(offset,offset+limit),connections:onlyConnections?connections.slice(offset,offset+limit):connections,
    total,limit,has_more:offset+limit<total,next_cursor:offset+limit<total?cursor(offset+limit):null};
}

// Decide only from the authenticated caller's visible API set. Never probe a
// target to classify unknown names. Legacy and DB-only traffic keep their path.
export function usesApi(name:string, args:unknown, views:ApiView[], dbChannel:boolean):boolean {
  if (name===API_RUN) return true;
  if (!views.length) return false;
  if (name===CATALOG) return true;
  if (name!==QUERY && name!==SCHEMA) return false;
  if (!dbChannel) return true;
  if(!isObject(args)) return false;
  return "scope_id" in args || views.some(v=>v.asset.contract.connection_id===args.connection_id);
}
