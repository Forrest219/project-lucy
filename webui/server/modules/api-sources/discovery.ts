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
  [API_RUN]: {name:API_RUN, description:"按数据源定义传入业务参数执行只读操作。禁止传入目标、凭据、区域或游标。",
    inputSchema:{type:"object",properties:{...common,parameters:{type:"object"},fields:array},
      required:["connection_id","source","parameters"],additionalProperties:false}},
  [CATALOG]: {name:CATALOG, description:"列出有权读取的数据源，使用 next_cursor 继续翻页。",
    inputSchema:{type:"object",properties:{connection_id:string,query:string,limit:{type:"integer",minimum:1,maximum:200},cursor:string}}},
  [SCHEMA]: {name:SCHEMA, description:"按连接与操作读取允许的参数、字段及业务范围，选择一个 scope_id。",
    inputSchema:{type:"object",properties:{connection_id:string,source:string,sources:{...array,maxItems:4}},required:["connection_id"]}},
  [QUERY]: {name:QUERY, description:"按数据源声明的原生粒度查询，先从定义中确认指标及筛选范围。",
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
      const schema=tool.inputSchema ?? {};
      result[idx]={...tool,description:[tool.description,def.description].filter(Boolean).join(" "),
        inputSchema:{...schema,properties:{...def.inputSchema?.properties as object,...schema.properties as object}}};
    }
  }
  return result;
}

function publicAsset({asset,branches}: ApiView) {
  const {connection_id,source}=asset.contract;
  return {kind:"api",connection_id,source,revision:asset.revision,schema_version:"api-1",
    modes:[...new Set(branches.map(b=>b.mode))],tools:[...new Set(branches.map(b=>b.tool))]};
}

function schema(v:ApiView,binding:string) {
  const c=v.asset.contract;
  const fields = c.fields.filter(f=>!f.internal && v.branches.some(b=>b.fields.includes(f.name)));
  const semantic=c.semantic;
  return {...publicAsset(v),grain:c.grain,timezone:c.timezone,
    parameters:c.parameters.filter(p=>p.source==="user").map(({name,type,required,min,max,enum:values})=>({name,type,required,min,max,values})),
    fields:fields.map(({name,label,type,nullable,unit})=>({name,label,type,nullable,unit})),
    scope_options:scopeOptions(v.branches,binding),
    ...(semantic && v.branches.some(b=>b.mode==="B") ? {semantic:{
      dimensions:semantic.dimensions,measures:semantic.measures.filter(m=>v.branches.some(b=>b.mode==="B"&&b.fields.includes(m))),
      filters:[">=","<="], order:"asc", max_days:semantic.max_days
    }} : {}),
    notice:"上游业务结果不落库。用户问询和业务输入按隐私设置记录。多范围时通过 scope_id 选择一项，禁止直接传入策略参数。"};
}

export function apiSchemas(views:ApiView[],args:Record<string,unknown>,binding:string) {
  const names = args.sources ?? [args.source];
  if (Object.keys(args).some(k=>!["connection_id","source","sources"].includes(k)) ||
      ("sources" in args && "source" in args) || !Array.isArray(names) || names.length<1 || names.length>4 ||
      names.some(n=>typeof n!=="string") || new Set(names).size!==names.length) throw new QueryError("invalid_arguments");
  const targets=names.map(name=>{
    const v=views.find(item=>item.asset.contract.connection_id===args.connection_id && item.asset.contract.source===name);
    if(!v) throw new QueryError("source_unavailable");
    return v;
  });
  return {sources:targets.map(v=>schema(v,binding))};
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
