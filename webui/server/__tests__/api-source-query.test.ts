import { expect, describe, it } from "vitest";
import { includeApiTools, apiSchemas, singleScopeFits } from "../modules/api-sources/discovery.js";
import { compileBranches } from "../modules/api-sources/branches.js";
import { compileApiQuery, apiProof, scopeOptions, QueryError } from "../modules/api-sources/query.js";
import { validateContract } from "../modules/api-sources/contract.js";
import type { ActiveAsset } from "../modules/api-sources/store.js";
import raw from "./fixtures/api-source-daily.json";

const asset = {asset_id:"daily",grant_epoch:1,revision:"r1",contract_digest:"rev",contract:validateContract(raw)} as unknown as ActiveAsset;
const grants = compileBranches((["A","B"] as const).map(mode => ({
  asset_id:"daily",contract_digest:"rev",grant_epoch:1,mode,scopes:["East","West"],fields:["day","net_amount"],
  filter_fields:["day"],sort_fields:[],parameter_domains:{from_date:{max_days:3},to_date:{}}
})));
const target = {connection_id:"sales_live",source:"daily_net"};
const parameters = {from_date:"2026-12-01",to_date:"2026-12-03"};
const date = "daily_net.day";
const b = {...target,dimensions:[{field:date}],measures:["daily_net.net_amount"],
  filters:[{field:date,op:">=",value:parameters.from_date},{field:date,op:"<=",value:parameters.to_date}]};
const single = grants.filter(g=>g.scope==="East");
const run = (args:unknown, mode:"A"|"B"="A")=>compileApiQuery(asset,single,mode,args,"auth");
describe("API compiler and evidence",()=>{
  it("publishes usable canonical schemas for mixed roles without requiring both aliases",()=>{
    const views=[{asset,branches:single}];
    const mixed=includeApiTools(["data_schema_get","data_query_run"].map(name=>({name,
      inputSchema:{properties:{connectionId:{},sourceName:{},limit:{}},required:["connectionId","sourceName"]}})),views);
    for (const schema of mixed.filter(t=>t.name==="data_schema_get" || t.name==="data_query_run").map(t=>t.inputSchema!)){
      expect(schema.required).toEqual(["connection_id"]);
      expect(schema.properties).not.toHaveProperty("connectionId");
      expect(schema.properties).toHaveProperty("connection_id");
    }
    const def=apiSchemas(views,target,"auth").sources[0];
    expect(def.examples.data_api_run).toMatchObject({...target,parameters:{from_date:"YYYY-MM-DD"}});
    expect(def.examples.data_query_run).toMatchObject({...target,dimensions:b.dimensions});
    expect(def.semantic?.order).toBeUndefined();
  });
  it("pages definitions without crossing identities, modes or revisions",()=>{
    const branches=Array.from({length:35},(_,n)=>({...grants[0],scope:"S"+n,digest:String(n)}));
    const views=[{asset,branches}];
    const page=(scope_cursor?:string,who="auth")=>apiSchemas(views,{...target,scope_cursor},who).sources[0];
    const first=page(), second=page(first.next_scope_cursor!), last=page(second.next_scope_cursor!);
    expect(last.next_scope_cursor).toBeNull();
    expect([first,second,last].flatMap(p=>p.scope_options.map(o=>o.scope))).toEqual(branches.map(b=>b.scope));
    expect(()=>page(first.next_scope_cursor!,"other")).toThrow("cursor_expired");
    branches.pop();
    expect(()=>page(first.next_scope_cursor!)).toThrow("cursor_expired");
  });
  it("bounds both copies of a wide scope selection and keeps each option reachable",()=>{
    const fields=Array.from({length:100},(_,i)=>"column_"+String(i).padStart(57,"0"));
    const branches=Array.from({length:128},(_,n)=>({...grants[0],fields,scope:"S"+n,digest:String(n)}));
    expect(singleScopeFits(asset,branches[0])).toBe(true);
    let cursor:string|null=null;
    const labels:string[]=[];
    do {
      const result=apiSchemas([{asset,branches}],{...target,...(cursor?{scope_cursor:cursor}:{})},"auth");
      expect(Buffer.byteLength(JSON.stringify({structuredContent:result,
        content:[{type:"text",text:JSON.stringify(result)}]}))).toBeLessThanOrEqual(256*1024);
      const page=result.sources[0];
      labels.push(...page.scope_options.map(item=>item.scope));
      cursor=page.next_scope_cursor;
    } while(cursor && labels.length<=128);
    expect(labels).toEqual(branches.map(b=>b.scope));
    expect(cursor).toBeNull();
    let failure:unknown;
    try { compileApiQuery(asset,branches,"A",{...target,parameters},"auth"); } catch(e) { failure=e; }
    expect(failure).toBeInstanceOf(QueryError);
    const hints=(failure as QueryError).hints!;
    expect(hints).toMatchObject({has_more:true,definition:target});
    expect(Buffer.byteLength(JSON.stringify({data:hints,content:[{type:"text",text:JSON.stringify(hints)}]})))
      .toBeLessThan(256*1024);
  });
  it("maps A and B to identical authorized parameter and filter sets",()=>{
    const a = run({...target,parameters});
    const q = run(b,"B");
    expect(q.parameters).toEqual(a.parameters);
    expect(q.fields).toEqual(a.fields);
    expect(q.filters).toEqual(a.filters);
    expect(q.branch.scope).toBe("East");
  });
  it.each([{...target,parameters:{...parameters,region:"West"}},{...target,parameters,fields:["region"]},
    {...target,parameters:{...parameters,to_date:"2026-12-04"}},{...target,parameters,fields:[]},
    {...target,parameters,sourceName:"daily_net"},{...target,parameters:null}])("rejects overreach with no dispatch",args=>expect(()=>run(args)).toThrow());
  it.each([{...b,limit:1},{...b,filters:b.filters.slice(1)},{...b,filters:[...b.filters,b.filters[0]]},
    {...b,measures:["daily_net.orders"]},{...b,dimensions:[{field:date,grain:"month"}]},
    {...b,order_by:[{field:date,direction:"asc"}]},{...b,measures:["other.net_amount"]}])("fails unsupported shapes",args=>expect(()=>run(args,"B")).toThrow());
  it("binds scope selectors to the subject, mode and lifetime",()=>{
    const params = {...target,parameters};
    expect(()=>compileApiQuery(asset,grants,"A",params,"auth")).toThrow("scope_required");
    const key = scopeOptions(grants,"auth").find(o=>o.scope==="West" && o.mode==="A")!.scope_id;
    const args = {...params,scope_id:key};
    expect(compileApiQuery(asset,grants,"A",args,"auth").branch.scope).toBe("West");
    expect(()=>compileApiQuery(asset,grants,"A",args,"other")).toThrow();
    expect(()=>compileApiQuery(asset,grants,"B",{...b,scope_id:key},"auth")).toThrow();
    expect(()=>compileApiQuery(asset,grants,"A",args,"auth",Date.now()+300001)).toThrow();
  });
  it("keeps upstream watermarks separate from independent checks",()=>{
    const upstream = {fetched_at:"2026-12-03T00:00:00Z",timezone:"Asia/Shanghai",data_as_of:"2026-12-02",
      complete:false,estimated:true,missing_dates:["2026-12-03"],estimated_dates:["2026-12-02"]};
    const proof = apiProof(asset,run(b,"B"),upstream,null);
    expect(proof).toMatchObject({schema_version:"api-1",cutoff:{status:"not_checked"},upstream,
      caliber:{fields:["day","net_amount"],units:{net_amount:"元"},scope:"East",binding_ref:null}});
    expect(JSON.stringify(proof)).not.toContain("2026-12-01");
  });
});
