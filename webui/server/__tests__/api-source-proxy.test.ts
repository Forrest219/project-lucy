import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash,randomUUID } from "node:crypto";
import { mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { stringify } from "yaml";
import raw from "./fixtures/api-source-daily.json";
import type { ExecuteOptions } from "../modules/api-sources/contract.js";

const servers:Server[]=[];
let root:string;
async function listen(server:Server) {
  servers.push(server);
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  return String((server.address() as AddressInfo).port);
}
afterEach(async()=>{
  for(const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>(resolve=>server.close(()=>resolve()));
  }
  vi.unstubAllEnvs();
  vi.doUnmock("../modules/api-sources/executor.js");
  vi.doUnmock("../modules/api-sources/targets.js");
  if(root) await rm(root,{recursive:true,force:true});
});

describe("REQ-0207 authenticated MCP transport",()=>{
  it("admits API-only roles, keeps legacy frozen, meters requests and suppresses ungranted results",async()=>{
    vi.resetModules();
    let count=0;
    let fallthrough=0;
    const ktx=createServer((req,res)=>{
      let data="";
      req.on("data",b=>data+=b);
      req.on("end",()=>{
        const rpc=JSON.parse(data);
        if(rpc.method==="tools/call") fallthrough++;
        res.writeHead(200,{"content-type":"application/json"});
        res.end(JSON.stringify({jsonrpc:"2.0",id:rpc.id,result:{tools:[]}}));
      });
    });
    root=await mkdtemp(join(tmpdir(),"lucy-api-"));
    const settings={KTX_PROJECT_ROOT:root,LUCY_AUDIT_DB:join(root,"audit.sqlite"),LUCY_CONTENT_ROOT:".",
      LUCY_API_SOURCES_ENABLED:"1",LUCY_API_SOURCES_DB:join(root,"api.sqlite"),KTX_INTERNAL_TOKEN:randomUUID(),
      LUCY_PROXY_UPSTREAM_PORT:await listen(ktx),LUCY_PROXY_UPSTREAM_HOST:"127.0.0.1"};
    for(const [k,v] of Object.entries(settings))vi.stubEnv(k,v);
    await mkdir(join(root,"webui/config"),{recursive:true});
    await mkdir(join(root,"semantic-layer"),{recursive:true});
    await writeFile(join(root,"ktx.yaml"),"connections: {}\n");
    vi.doMock("../modules/api-sources/targets.js",()=>({
      refreshTargets:async()=>{},targetDigest:()=>"current",targetScopes:()=>["East","West"],listTargetIds:()=>["sales"]
    }));
    vi.doMock("../modules/api-sources/executor.js",()=>({
      refreshTargets:async()=>{},targetDigest:()=>"current",targetScopes:()=>["East","West"],
      executeApi:async (_:unknown,o:ExecuteOptions)=>{
        await o.beforeSend(1);
        expect(o.scope).toBe("East");
        count++;
        await o.onAttempt?.({attempt:1,status:"success",bytes:32,elapsedMs:1,rows:1});
        return {rows:[{day:"2026-12-01",net_amount:"1234567890.01"}],
          upstream:{timezone:"Asia/Shanghai",fetched_at:new Date().toISOString(),data_as_of:"2026-12-01",
            estimated:false,estimated_dates:[],complete:true,missing_dates:[]}};
      }
    }));
    const store=await import("../modules/api-sources/store.js");
    const {validateContract}=await import("../modules/api-sources/contract.js");
    const {buildProxy}=await import("../proxy/mcp-proxy.js");
    await store.prepareApiSourceStore();
    const server=buildProxy().server;
    const url="http://127.0.0.1:"+await listen(server)+"/mcp";
    const c=validateContract(raw);
    const a=store.saveDraft(c);
    store.completeTrial(a.asset_id,a.version,"publish","owner",store.deploymentDigest(c));
    const preview=store.previewAsset(a.asset_id,a.version,"publish","owner","impact");
    const op=store.beginCommit(a.asset_id,"owner",preview.preview_id,randomUUID(),"impact",1);
    await store.advanceCommit(op.operation_id,"owner",async apply=>apply("impact"));
    const asset=store.listActiveAssets()[0];
    expect(asset).toBeDefined();
    const access=(mode:string)=>({asset_id:asset.asset_id,contract_digest:asset.contract_digest,
      grant_epoch:asset.grant_epoch,mode,scopes:["East"],fields:["day","net_amount"],filter_fields:["day"],
      sort_fields:[],parameter_domains:{from_date:{},to_date:{}}});
    const more={...asset,contract:{...c,parameters:[...c.parameters,
      {name:"product",type:"string" as const,in:"query" as const,source:"user" as const,required:true}]}};
    const extra=(mode:string,product:object)=>({...access(mode),parameter_domains:{from_date:{},to_date:{},product}});
    expect(store.isValidApiGrant(extra("A",{}),more)).toBe(true);
    expect(store.isValidApiGrant(extra("B",{}),more)).toBe(false);
    more.contract.parameters.at(-1)!.required=false;
    expect(store.isValidApiGrant(extra("B",{}),more)).toBe(true);
    expect(store.isValidApiGrant(extra("B",{values:["X"]}),more)).toBe(false);
    const tokens=[randomUUID(),randomUUID(),randomUUID()];
    const roles={east:{allow:{api_sources:[access("A"),access("B")]}},semantic:{allow:{api_sources:[access("B")]}},
      none:{allow:{api_sources:[]}}};
    const users=Object.keys(roles).map((role,i)=>({id:role,role,enabled:true,tokens:[{label:"test",
      hash:"sha256:"+createHash("sha256").update(tokens[i]).digest("hex")}]}));
    await writeFile(join(root,"webui/config/access.yaml"),stringify({version:2,roles,users,defaults:{deny_tools:[]}}));
    const call=async (i:number,name:string,args:unknown={},legacy=false)=>{
      const response=await fetch(url,{method:"POST",headers:{"content-type":"application/json",
        authorization:"Bearer "+tokens[i],...(legacy?{"X-MCP-Tool-Profile":"legacy"}:{})},
        body:JSON.stringify({jsonrpc:"2.0",id:randomUUID(),method:name?"tools/call":"tools/list",params:name?{name,arguments:args}:{}})});
      const rpc=await response.json();
      expect(rpc.error,JSON.stringify(rpc.error)).toBeUndefined();
      return rpc.result;
    };
    const names=async(i:number,legacy=false)=>(await call(i,"",{},legacy)).tools.map((t:{name:string})=>t.name);
    expect(await names(0)).toEqual(expect.arrayContaining(["data_catalog_list","data_schema_get","data_api_run","data_query_run"]));
    expect(await names(1)).not.toContain("data_api_run");
    expect(await names(1)).not.toContain("data_detail_fetch");
    expect(await names(0,true)).not.toContain("data_api_run");
    expect(await names(2)).not.toContain("data_api_run");
    const target={connection_id:c.connection_id,source:c.source};
    const args={...target,parameters:{from_date:"2026-12-01",to_date:"2026-12-01"}};
    const catalog=await call(0,"data_catalog_list");
    expect(catalog.structuredContent).toMatchObject({total:1,sources:[{kind:"api"}]});
    expect((await call(1,"data_schema_get",target)).structuredContent.sources[0].modes).toEqual(["B"]);
    expect((await call(0,"data_api_run",args,true)).isError).toBe(true);
    expect((await call(1,"data_api_run",args)).isError).toBe(true);
    expect((await call(0,"data_api_run",{...args,fields:["region"]})).isError).toBe(true);
    expect(count).toBe(0);
    const result=await call(0,"data_api_run",args);
    expect(result,JSON.stringify(result)).toHaveProperty("structuredContent.rows.0.net_amount","1234567890.01");
    expect(JSON.parse(result.content[0].text).answer_verifiability).toEqual(result._meta.lucy.answer_verifiability);
    const b=await call(1,"data_query_run",{...target,dimensions:[{field:"daily_net.day"}],measures:["daily_net.net_amount"],
      filters:[">=","<="].map(op=>({op,value:"2026-12-01",field:"daily_net.day"}))});
    expect(b.structuredContent?.rows,JSON.stringify(b)).toEqual(result.structuredContent.rows);
    expect(count).toBe(2);
    expect(fallthrough).toBe(0);
    const {getAuditDatabase}=await import("../proxy/audit.js");
    const db=await getAuditDatabase();
    expect(db.prepare("SELECT COUNT(*) AS n FROM api_source_delivery WHERE state='written'").get()).toMatchObject({n:2});
    expect(db.prepare("SELECT COUNT(*) AS n FROM api_source_attempt WHERE category='success'").get()).toMatchObject({n:2});
    expect(db.prepare("SELECT asset_id,cutoff_status FROM api_source_delivery LIMIT 1").get())
      .toEqual({asset_id:asset.asset_id,cutoff_status:"not_checked"});
    expect(db.prepare("SELECT SUM(row_count) AS n FROM api_source_attempt").get()).toEqual({n:2});
    expect(JSON.stringify(db.prepare("SELECT * FROM access_log").all())).not.toContain("1234567890.01");
  },30000);
});
