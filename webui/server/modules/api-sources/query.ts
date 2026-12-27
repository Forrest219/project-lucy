import { createHmac, randomBytes } from "node:crypto";
import { z } from "zod";
import { isObject, type Branch } from "./branches.js";
import type { ApiUpstream } from "./contract.js";
import type { ActiveAsset } from "./store.js";

export class QueryError extends Error {
  constructor(readonly reason: string, readonly hints?: Record<string,unknown>) {
    super(reason);
  }
}
const secret = randomBytes(32);
export function selector(binding:string, key:string, expires:number):string {
  const ref = createHmac("sha256",secret).update(JSON.stringify([binding,key,expires])).digest("base64url");
  return expires + "." + ref;
}

export function scopeOptions(branches: Branch[], binding:string, now=Date.now()) {
  return branches.map(b=>({
    mode:b.mode, scope:b.scope, scope_id:selector(binding,b.digest,now+300000), fields:b.fields,
    filter_fields:b.filter_fields, sort_fields:b.sort_fields, parameter_domains:b.parameter_domains
  }));
}

function requireShape(condition: unknown, reason="invalid_arguments"): asserts condition {
  if (!condition) throw new QueryError(reason);
}
function exact(value: unknown, keys: string[]): asserts value is Record<string,unknown> {
  requireShape(isObject(value) && Object.keys(value).every(k=>keys.includes(k)),"unsupported_query_shape");
}

export function compileApiQuery(asset: ActiveAsset, all: Branch[], mode:"A"|"B", args:unknown, binding:string, now=Date.now()) {
  const c = asset.contract;
  const options = all.filter(b=>b.asset_id===asset.asset_id && b.contract_digest===asset.contract_digest &&
    b.grant_epoch===asset.grant_epoch && b.mode===mode);
  requireShape(options.length,"source_unavailable");
  exact(args,["connection_id","source","scope_id",...(mode==="A"?["parameters","fields"]:["dimensions","measures","filters","order_by"])]);
  requireShape(args.connection_id===c.connection_id && args.source===c.source,"source_unavailable");
  let branch:Branch;
  if (args.scope_id!==undefined) {
    requireShape(typeof args.scope_id==="string");
    const expiry = Number(args.scope_id.split(".")[0]);
    const found = options.find(b=>args.scope_id===selector(binding,b.digest,expiry));
    requireShape(found && now<expiry && expiry<=now+300000,"scope_expired");
    branch=found;
  } else {
    if (options.length!==1) {
      const visible=[];
      // Bound before expanding all grants. The complete options, with
      // separately signed cursors, remain reachable from the definition.
      let remaining=48000;
      for(const option of options) {
        const [item]=scopeOptions([option],binding,now);
        remaining-=Buffer.byteLength(JSON.stringify(item));
        if(remaining<0) break;
        visible.push(item);
      }
      throw new QueryError("scope_required",{scope_options:visible,has_more:visible.length<options.length,
        definition:{connection_id:c.connection_id,source:c.source}});
    }
    branch=options[0];
  }

  const semantic = c.semantic;
  const day = semantic?.dimensions[0];
  let parameters:Record<string,unknown>;
  let fields:string[];
  const filters:{field:string;op:string}[]=[];
  if (mode==="A") {
    requireShape(isObject(args.parameters));
    parameters=args.parameters;
    requireShape(args.fields===undefined || (Array.isArray(args.fields) && args.fields.every(x=>typeof x==="string")));
    fields=args.fields===undefined ? branch.fields : args.fields;
  } else {
    const unsupported = "unsupported_query_shape";
    requireShape(semantic && day && Array.isArray(args.dimensions) && args.dimensions.length===1
      && Array.isArray(args.measures) && args.measures.length && Array.isArray(args.filters) && args.filters.length===2,unsupported);
    const ref=c.source+"."+day;
    exact(args.dimensions[0],["field"]);
    requireShape(args.dimensions[0].field===ref,unsupported);
    fields=[day,...args.measures.map(x=>{
      requireShape(typeof x==="string" && semantic.measures.some(m=>x===c.source+"."+m),unsupported);
      return x.slice(c.source.length+1);
    })];
    const bounds = new Map<string,unknown>();
    for (const f of args.filters) {
      exact(f,["field","op","value"]);
      requireShape(f.field===ref && (f.op===">=" || f.op==="<=") && !bounds.has(f.op),unsupported);
      bounds.set(f.op,f.value);
    }
    parameters = {[semantic.from]:bounds.get(">="),[semantic.to]:bounds.get("<=")};
    if (args.order_by!==undefined) {
      requireShape(branch.sort_fields.includes(day) && Array.isArray(args.order_by) && args.order_by.length===1,unsupported);
      const order = args.order_by[0];
      exact(order,["field","direction"]);
      requireShape(order.field===ref && order.direction==="asc",unsupported);
    }
  }
  requireShape(fields.length && fields.length<=100 && new Set(fields).size===fields.length &&
    fields.every(f=>branch.fields.includes(f) && c.fields.some(col=>col.name===f && !col.internal)));
  const user = c.parameters.filter(p=>p.source==="user");
  requireShape(Object.keys(parameters).every(k=>user.some(p=>p.name===k)));
  for (const param of user) {
    const domain=branch.parameter_domains[param.name];
    requireShape(Object.hasOwn(branch.parameter_domains,param.name) && domain);
    if (!Object.hasOwn(parameters,param.name)) {
      requireShape(!param.required && !domain.values && domain.min===undefined && domain.max===undefined);
      continue;
    }
    const value=parameters[param.name];
    requireShape((typeof value==="string" || typeof value==="number" || typeof value==="boolean") &&
      (!domain.values || domain.values.includes(value)) && (!param.enum || param.enum.includes(value)));
    switch(param.type) {
      case "date": requireShape(z.iso.date().safeParse(value).success); break;
      case "integer": requireShape(typeof value==="number" && Number.isSafeInteger(value) &&
        value >= (domain.min ?? param.min ?? -Infinity) && value <= (domain.max ?? param.max ?? Infinity)); break;
      case "boolean": requireShape(typeof value==="boolean"); break;
      case "string": requireShape(typeof value==="string" && value.length<=512); break;
    }
  }
  if (semantic && day) {
    requireShape(branch.filter_fields.includes(day));
    const days = (Date.parse(String(parameters[semantic.to]))-Date.parse(String(parameters[semantic.from])))/86400000+1;
    requireShape(days>0 && days<=Math.min(semantic.max_days,31,branch.parameter_domains[semantic.from]?.max_days??31,
      branch.parameter_domains[semantic.to]?.max_days??31),"unsupported_query_shape");
    filters.push({field:day,op:">="},{field:day,op:"<="});
  }
  return {parameters,fields,filters,branch};
}
export type QueryPlan = ReturnType<typeof compileApiQuery>;

export function apiProof(asset: ActiveAsset, plan: QueryPlan, upstream: ApiUpstream, bindingRef: string|null) {
  const c=asset.contract;
  const units=Object.fromEntries(c.fields.filter(f=>plan.fields.includes(f.name) && f.unit).map(f=>[f.name,f.unit]));
  return {
    schema_version:"api-1",
    sources:[{kind:"api",connection_id:c.connection_id,source:c.source,revision:asset.revision,display:c.connection_id+"."+c.source}],
    caliber:{fields:plan.fields,grain:c.grain,units,scope:plan.branch.scope,filters:plan.filters,binding_ref:bindingRef},
    cutoff:{status:"not_checked",note:"Lucy 未独立核验业务水位"},
    upstream
  };
}
