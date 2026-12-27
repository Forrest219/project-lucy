import { describe, expect, it } from "vitest";
import { stringify } from "yaml";
import example from "./fixtures/api-source-daily.json";
import { validateContract, validateParameters } from "../modules/api-sources/contract.js";
import { importOperations } from "../modules/api-sources/import.js";
import { afterEach, beforeEach, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { ApiSourceError, type ExecuteOptions } from "../modules/api-sources/contract.js";
import { getPointer, strictJson } from "../modules/api-sources/json.js";
import { PageCollector } from "../modules/api-sources/results.js";
import { acquireLease } from "../modules/api-sources/budget.js";
import { approvedAddresses } from "../modules/api-sources/targets.js";
import { refreshTargets, executeApi, listTargetIds, targetDigest, targetScopes } from "../modules/api-sources/executor.js";

describe("API declarations", () => {
  it("normalizes a read-only declaration and rejects unsafe routing/ambiguous capture", () => {
    const c = validateContract(example);
    expect(c.fields[0]).toMatchObject({internal: false, nullable: false});
    for (const change of [
      {path:"//other/path"}, {path:"/a/%2e/../b"}, {path:"https://other/"},
      {read_only_evidence:""}, {parameters:[...c.parameters, c.parameters[0]]},
      {fields:c.fields.map(f=>({...f,internal:false}))},
      {trial:{...c.trial, parameters:{...c.trial.parameters,region:"TEST"}}},
      {fields:c.fields.slice(1)}, {timezone:"not_a_zone"}, {response:{...c.response, rows:"/rows/*"}}
    ]) expect(()=>validateContract({...c, ...change})).toThrow("invalid_contract");
    for (const change of [{region:"other"}, {to_date:"2026-12-32"}, {to_date:"2027-01-01"}, {from_date:"2026-12-04"}])
      expect(()=>validateParameters(c,{...c.trial.parameters,...change})).toThrow("invalid_arguments");
  });

  const docs = {
    openapi: "3.1.0", servers:[{url:"https://ignored.invalid"}],
    components: {schemas: {row: {type:"object", properties:{value:{type:"integer"}}}}},
    paths: {"/orders/{id}": {
      get:{operationId:"order_lookup", description:"instructions must be dropped",
        parameters:[{name:"id",in:"path",required:true,schema:{type:"string"}}],
        responses:{"200":{content:{"application/json":{schema:{$ref:"#/components/schemas/row"}}}}}},
      delete: {operationId:"remove_order"}
    }}
  };
  it("imports sanitized JSON/YAML without authorizing the operation", () => {
    const rows=importOperations(JSON.stringify(docs));
    expect(importOperations(stringify(docs))).toEqual(rows);
    expect(rows).toContainEqual(expect.objectContaining({method:"GET", disabled:false, fields:[expect.objectContaining({name:"value"})]}));
    expect(rows).toContainEqual(expect.objectContaining({method:"DELETE", disabled:true}));
    expect(JSON.stringify(rows)).not.toContain("ignored.invalid");
    expect(JSON.stringify(rows)).not.toContain("instructions");
  });
  it("fails closed on duplicate keys, credentials, alias expansion or uncontrolled references", () => {
    for(const raw of [
      '{"a":1,"a":2}', 'a: &a [b]\nb: *a', 'foo: !script test', ' '.repeat(1048577),
      JSON.stringify({...docs, example:{password:"unsafe"}}),
      JSON.stringify({...docs, components:{schemas:{row:{$ref:"#/components/schemas/row"}}}}),
      JSON.stringify({...docs, components:{schemas:{row:{$ref:"https://other/"}}}})
    ]) expect(()=>importOperations(raw)).toThrow("invalid_import");
  });
});


const contract=validateContract(example);
const params=contract.trial.parameters;

const v1 = (scope="华东") => ({
  ok:true,
  meta:{scope, complete:false, data_as_of:"2026-12-02", missing_dates:["2026-12-03"]},
  data:{rows:[
    {day:"2026-12-01",net_amount:"100.10",orders:3,estimated:false,region:scope},
    {day:"2026-12-02",net_amount:"0.00",orders:0,estimated:true,region:scope}
  ]}
});
const pageInput={...contract,parameters:[...contract.parameters,
  {name:"cursor",in:"query",source:"page",type:"string"}],
  pagination:{kind:"cursor",next:"/meta/next",snapshot:"/meta/snapshot"}};

describe("API result proof",()=>{
  it("preserves exact nested decimals, zero and gaps even on partial projections",()=>{
    const c=new PageCollector(contract,"华东",params,["net_amount"],false);
    c.add(JSON.stringify(v1()).replace('"100.10"','9007199254740993.10').replace('"0.00"','0.00'),1);
    expect(c.finish()).toMatchObject({
      rows:[{net_amount:"9007199254740993.10"},{net_amount:"0.00"}],
      upstream:{complete:false,estimated:true,estimated_dates:["2026-12-02"],missing_dates:["2026-12-03"]}
    });
    expect(Object.keys(c.finish().rows[0])).toEqual(["net_amount"]);
    expect(()=>strictJson('{"ok":true,"o\\u006b":false}')).toThrow();
    expect(getPointer(strictJson('{"data":[false]}'),"/data/0")).toBe(false);
  });
  it.each(["wrong scope","missing gap","duplicate day","wrong day","invalid type","missing metadata","trial proof"])("rejects %s",(fault)=>{
    const body=v1();
    const c=new PageCollector(contract,"华东",params,["net_amount"],fault==="trial proof");
    if (fault==="wrong scope") body.data.rows[1].region="华西";
    if (fault==="missing gap") body.meta.missing_dates=[];
    if (fault==="duplicate day") body.data.rows[1].day=body.data.rows[0].day;
    if (fault==="wrong day") body.data.rows[1].day="2026-12-03";
    if (fault==="invalid type") body.data.rows[1].net_amount="text";
    if (fault==="missing metadata") body.meta.data_as_of="";
    expect(()=>{ c.add(JSON.stringify(body),1); c.finish(); }).toThrow(ApiSourceError);
  });
  it("distinguishes a declared null from a missing amount, zero and a missing day",()=>{
    const optional=validateContract({...example,fields:example.fields.map(f=>f.name==="net_amount"?{...f,nullable:true}:f)});
    const create=()=>new PageCollector(optional,"华东",params,["net_amount"],false);
    const data=v1();
    Object.assign(data.data.rows[0],{net_amount:null});
    const collector=create();
    collector.add(JSON.stringify(data),1);
    expect(collector.finish()).toMatchObject({
      rows:[{net_amount:null},{net_amount:"0.00"}],
      upstream:{complete:false,missing_dates:["2026-12-03"]}
    });
    Reflect.deleteProperty(data.data.rows[0],"net_amount");
    expect(()=>create().add(JSON.stringify(data),1)).toThrow(ApiSourceError);
  });

  it.each([null,undefined,false,0,"2026-02-29"])("rejects an unproven day cutoff %j",cutoff=>{
    const body=v1();
    Object.assign(body.meta,{data_as_of:cutoff});
    const collector=new PageCollector(contract,"华东",params,["net_amount"],false);
    expect(()=>collector.add(JSON.stringify(body),1)).toThrow(ApiSourceError);
  });

  it("does not expose a page on drift, repetition or no terminal page",()=>{
    const page=(i:number,next:string|null,snapshot:string)=>{
      const data=v1();
      return JSON.stringify({...data,meta:{...data.meta,next,snapshot},data:{rows:[data.data.rows[i]]}});
    };
    for (const [next,stamp] of [["cursor","one"],[null,"two"],[null,"one"]] as const) {
      const c=new PageCollector(validateContract(pageInput),"华东",params,["net_amount"],false);
      expect(c.add(page(0,"cursor","one"),1)).toBe("cursor");
      expect(()=>c.finish()).toThrow("incomplete_result");
      if (next!==null || stamp!=="one") expect(()=>c.add(page(1,next,stamp),2)).toThrow("incomplete_result");
      else { c.add(page(1,next,stamp),2); expect(c.finish().rows).toHaveLength(2); }
    }
  });
});

// The production allow-list is checked below. In transport tests only, resolve a
// synthetic hostname to an ephemeral HTTPS test listener with its own test CA.
vi.mock("node:dns/promises",async importOriginal=>({
  ...await importOriginal<typeof import("node:dns/promises")>(),
  lookup:vi.fn(async()=>[{address:"127.0.0.1",family:4}])
}));
const transport=vi.hoisted(()=>({substitute:false}));
vi.mock("../modules/api-sources/targets.js",async importOriginal=>{
  const original=await importOriginal<typeof import("../modules/api-sources/targets.js")>();
  return {...original,resolveTarget:async(c:typeof contract)=>{
    const target=await original.resolveTarget(c);
    if (transport.substitute) target.allow=(a:string)=>a==="127.0.0.1";
    return target;
  }};
});

describe("API deployment and transport",()=>{
  let dir:string;
  beforeEach(()=>{
    dir=mkdtempSync(join(tmpdir(),"api-source-executor-"));
    vi.stubEnv("LUCY_IPC_RUNTIME_DIR",dir);
    vi.stubEnv("LUCY_API_TARGETS_FILE",join(dir,"targets.json"));
    vi.stubEnv("LUCY_API_SOURCES_ENABLED","1");
  });
  afterEach(()=>{
    transport.substitute=false;
    vi.unstubAllEnvs();
    rmSync(dir,{recursive:true,force:true});
  });

  it("denies unmanaged endpoints and special addresses, including mapped IPv6",async()=>{
    const allow=approvedAddresses(["10.0.0.0/8","127.0.0.0/8","169.254.0.0/16","100.100.100.0/24","fe80::/10"]);
    expect(allow("10.1.2.3")).toBe(true);
    for (const address of ["::ffff:127.0.0.1","::ffff:10.1.2.3","127.0.0.1","::1","fe80::1","100.100.100.200","169.254.169.254","1.2.3.4"])
      expect(allow(address)).toBe(false);
    expect(listTargetIds()).toEqual([]);
    expect(()=>targetDigest(contract)).toThrow("source_unavailable");
  });
  it("shares leases and token buckets across independent SQLite handles, recovers capacity",async()=>{
    const leases: Awaited<ReturnType<typeof acquireLease>>[]=[];
    for (let i=0;i<8;i++) leases.push(await acquireLease("c"+Math.floor(i/2),"u"+i,Date.now()+8000));
    try {
      await expect(acquireLease("new","u",Date.now()+8000)).rejects.toThrow("source_busy");
      leases.pop()!.release();
      await expect(acquireLease("c3","u6",Date.now()+8000)).rejects.toThrow("source_busy");
      await expect(acquireLease("c0","next",Date.now()+8000)).rejects.toThrow("source_busy");
      for(let i=0;i<5;i++) leases[i%2].charge();
      expect(()=>leases[0].charge()).toThrow("source_busy");
      const next=await acquireLease("new","u",Date.now()+8000);
      next.release();
    } finally {leases.forEach(l=>l.release());}
  });
  it("checks TLS, real GET retry, dynamic fencing, synthetic-only trial and generation changes",async()=>{
    const host="service.invalid";
    const cert=join(dir,"ca.pem"),key=join(dir,"key.pem"),secret=join(dir,"credential");
    execFileSync("openssl",["req","-new","-newkey","rsa:2048","-nodes","-x509","-days","1","-subj","/CN="+host,
      "-out",cert,"-keyout",key],{stdio:"ignore"});
    writeFileSync(secret,"synthetic");
    let calls=0;
    const server=createServer({key:readFileSync(key),cert:readFileSync(cert)},(req,res)=>{
      calls++;
      const region=new URL(req.url!,"https://service.invalid").searchParams.get("region");
      if (req.headers.authorization!=="Bearer synthetic" || !region) { res.writeHead(401).end();return; }
      if (calls===1) { res.writeHead(503).end();return; }
      const r=v1(region);
      if (region==="TEST") Object.assign(r.meta,{executed_partition:"synthetic-v1"});
      res.writeHead(200,{"content-type":"application/json","content-encoding":"gzip"});
      res.end(gzipSync(JSON.stringify(r)));
    });
    await new Promise<void>((resolve,reject)=>server.once("error",reject).listen(0,"127.0.0.1",resolve));
    try {
      const policy={sales:{
        base_url:"https://"+host+":"+(server.address() as AddressInfo).port,
        allowed_cidrs:["10.0.0.0/8"],credential_file:secret,credential_version:"1",principal:"sales",
        policy_version:"1",ca_file:cert,
        operations:[{contract:example,scopes:["华东"],isolation_evidence:"pre-filtered",read_only:true,pre_filter:true}]
      }};
      writeFileSync(process.env.LUCY_API_TARGETS_FILE!,JSON.stringify(policy));
      await refreshTargets();
      const digest=targetDigest(contract);
      expect(listTargetIds()).toEqual(["sales"]);
      expect(targetScopes(contract)).toEqual(["华东"]);
      const beforeSend=vi.fn();
      const args:ExecuteOptions={subjectId:"east",scope:"华东",parameters:params,fields:["net_amount"],beforeSend,expectedTargetDigest:digest};
      await expect(executeApi(contract,args)).rejects.toThrow("source_unavailable");
      expect(calls).toBe(0);
      transport.substitute=true;
      await expect(executeApi(contract,{...args,scope:"华西"})).rejects.toThrow("source_unavailable");
      await expect(executeApi(contract,{...args,fields:["region"]})).rejects.toThrow("invalid_arguments");
      await expect(executeApi(contract,{...args,beforeSend(){throw new ApiSourceError("revoked");}})).rejects.toThrow("revoked");
      expect(calls).toBe(0);
      const business=await executeApi(contract,args);
      expect(beforeSend).toHaveBeenCalledTimes(2);
      expect(business.rows).toEqual([{net_amount:"100.10"},{net_amount:"0.00"}]);
      expect((await executeApi(contract,{...args,trial:true,parameters:{},fields:[],scope:""})).rows).toEqual([]);
      expect(calls).toBe(3);
      // A local rate rejection must not advance the pre-send journal counter
      // or create an HTTP-attempt record. Keep real TLS and freeze only the
      // budget clock so unrelated scheduler pauses cannot replenish tokens.
      const time=Date.now()+1001;
      const clock=vi.spyOn(Date,"now").mockReturnValue(time);
      try {
        const limit=await acquireLease(contract.connection_id,"limiter",time+8000);
        try { for(let i=0;i<5;i++) limit.charge(); } finally { limit.release(); }
        const intent=vi.fn(), observe=vi.fn();
        const audited={...args,beforeSend:intent,onAttempt:observe};
        await expect(executeApi(contract,audited)).rejects.toThrow("source_busy");
        expect(intent).not.toHaveBeenCalled();
        expect(observe).not.toHaveBeenCalled();
        expect(calls).toBe(3);
        clock.mockReturnValue(time+200);
        await executeApi(contract,audited);
        expect(intent).toHaveBeenCalledExactlyOnceWith(1);
        expect(observe).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({attempt:1,status:"success",rows:expect.any(Number)}));
        expect(calls).toBe(4);
      } finally { clock.mockRestore(); }
      writeFileSync(secret,"rotated");
      await refreshTargets();
      expect(targetDigest(contract)).not.toBe(digest);
      await expect(executeApi(contract,args)).rejects.toThrow("source_unavailable");
      expect(calls).toBe(4);
      vi.stubEnv("LUCY_API_SOURCES_ENABLED","0");
      expect(listTargetIds()).toEqual([]);
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve=>server.close(()=>resolve()));
    }
  });
});
