import { createServer } from "node:http";
import { it, expect, vi } from "vitest";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { makeRegistry, makeSession, makeSpi, makeVerifyInput, protectedFixture } from "../modules/data-modeling/__tests__/managed-fixtures.js";
import type { ManagedInstallation } from "./managed-service.js";

it("starts the managed reader only with a registered installation and drains it with the primary proxy", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "managed-start-")));
  const config = join(root,"registry.json");
  const fixture = protectedFixture();
  const registry = makeRegistry({registration:fixture.registration});
  const token = randomUUID();
  const grants = [{role:"reader",source:"s1",policy:"restricted1",equals:{region:"east"}}];
  const access = async () => ({roles:["reader"], version:"1", grants});
  await mkdir(join(root, "webui", "config"), {recursive:true});
  await writeFile(join(root,"ktx.yaml"),JSON.stringify({project:"test", connections:{
    reporting:{driver:"mysql",schemas:["logical"],readonly:true,enabled_tables:["logical.items"],
      host:"127.0.0.1",port:1,database:"logical"}
  }}));
  const cat = join(root,"semantic-layer","reporting");
  await mkdir(join(cat,"_schema"),{recursive:true});
  const sem = {name:"items",grain:["value"],table:"logical.items",columns:{value:{type:"decimal"}}};
  await writeFile(join(cat,"_schema","logical.yaml"),JSON.stringify({tables:{items:sem}}));
  await writeFile(join(cat,"items.yaml"),JSON.stringify(sem));
  await writeFile(join(root,"webui","config","access.yaml"),JSON.stringify({
    roles:{reader:{permission_model_version:2,description:"logical",allow:{
      connections:["reporting"],tools:["lucy_query"],
      tableSelectors:[{connection:"reporting",schema:"logical",names:["items"],row_access:"all"}]
    }}},
    users:[{id:"member",name:"member",enabled:true,roles:["reader"],tokens:[{
      label:"test",hash:"sha256:"+createHash("sha256").update(token).digest("hex"),created:"2026-12-29"
    }]}]
  }));
  await writeFile(config, JSON.stringify({registry, intake:false, reviewers:[]}), {mode:0o600});
  for (const [key, value] of Object.entries({
    KTX_PROJECT_ROOT:root, LUCY_CONTENT_ROOT:".", LUCY_AUDIT_DB:join(root,"audit.sqlite"),
    LUCY_MODULE_DATA_MODELING_ENABLED:"true", LUCY_MODULE_DATA_MODELING_TOKEN:randomUUID(),
    LUCY_MODULE_DATA_MODELING_ENDPOINT:"https://127.0.0.1:1", LUCY_MANAGED_BATCH_REGISTRY:config,
    LUCY_PROXY_HOST:"127.0.0.1", LUCY_PROXY_PORT:"0", LUCY_WEBUI_HOST:"127.0.0.1", LUCY_WEBUI_PORT:"0"
  })) vi.stubEnv(key, value);
  const metric = {
    connectionId:"reporting", org:"o1", product:"sample", logicalId:"items",
    measure:"quantity", unit:"件", precision:0, execute:vi.fn(), latest:vi.fn()
  };
  const managed: ManagedInstallation = {
    metrics:[metric], readerPort:0, access, preview:vi.fn(),
    resolveProduct:()=>({directory:root,approvalRoles:vi.fn(),probe:vi.fn()})
  };
  const allowed = randomUUID();
  const denied = randomUUID();
  await writeFile(join(root,"reader.token"),allowed,{mode:0o600});
  await writeFile(join(root,"denied.token"),denied,{mode:0o600});
  const reads:string[] = [];
  let reason = "table_forbidden";
  const peerServer = createServer(async(req,res)=>{
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const {method,params,id} = JSON.parse(raw);
    if (!id) {res.writeHead(202).end(); return;}
    const send = (result:unknown)=>res.end(JSON.stringify({jsonrpc:"2.0",id,result}));
    if (method === "initialize") {send({capabilities:{}}); return;}
    const args = params.arguments;
    const negative = req.headers.authorization === "Bearer "+denied;
    if ((!negative && req.headers.authorization !== "Bearer "+allowed) ||
        args.connectionId !== "local" || args.measures[0] !== "v_x1.sum_quantity") {
      res.writeHead(403).end(); return;
    }
    const outside = args.filters?.[0]?.value === "west";
    reads.push(negative?"denied":outside?"outside":"allowed");
    const text = negative ? "该身份未获授权" : JSON.stringify({headers:["sum_quantity"],rows:outside?[]:[["50"]],
      answer_verifiability:{sources:[{sourceName:"v_x1"}]}});
    send({isError:negative,...(negative ? {data:{reason}} : {}),content:[{type:"text",text}]});
  });
  await new Promise<void>(resolve=>peerServer.listen(0,"127.0.0.1",resolve));
  let service: Awaited<ReturnType<typeof import("../index.js").startServer>> | undefined;
  try {
    const { prepareManagedService } = await import("./managed-service.js");
    await expect(prepareManagedService({...managed, metrics:[{...metric,product:"unknown"}]}))
      .rejects.toThrow("managed_metric_unregistered");
    const { startServer } = await import("../index.js");
    const { defaultManagedInstallation } = await import("./managed-default.js");
    expect(await defaultManagedInstallation()).toBeUndefined();
    const holder = createServer();
    await new Promise<void>(resolve=>holder.listen(0,"127.0.0.1",resolve));
    const readerPort = (holder.address() as AddressInfo).port;
    await new Promise<void>(resolve=>holder.close(()=>resolve()));
    const product = {org:"o1",product:"sample",directory:root,queryPort:(peerServer.address() as AddressInfo).port,
      connection:"local",roles:["reader"],grants,outside:{region:"west"},
      metrics:[{connectionId:"reporting",logicalId:"items",measure:"quantity",aggregate:"sum_quantity",unit:"件",precision:0}]};
    const consumption = {readerPort,products:[product]};
    const install = (products = [product])=>writeFile(config,JSON.stringify({registry,intake:false,
      reviewers:[],consumption:{...consumption,products}}));
    await install([product,product]);
    await expect(defaultManagedInstallation()).rejects.toThrow("managed_installation_invalid");
    await install();
    const defaults = (await defaultManagedInstallation())!;
    await expect(defaults.resolveProduct("o1","sample").approvalRoles("unlisted")).rejects.toThrow();
    service = await startServer({displayPrewarm:false});
    const reader = service.managedProxy!;
    const addr = reader.address() as AddressInfo;
    expect(addr.port).toBe(readerPort);
    expect(addr.address).toBe("127.0.0.1");
    expect(addr.port).not.toBe((service.proxy.address() as AddressInfo).port);
    const result = await fetch("http://127.0.0.1:"+addr.port+"/mcp",{
      method:"POST", headers:{"content-type":"application/json",accept:"application/json, text/event-stream"},
      body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list",params:{}})
    });
    expect(result.status).toBe(401);
    await result.text();
    expect(metric.execute).not.toHaveBeenCalled();
    const { getOpsDatabase } = await import("../ops/ops-idempotency.js");
    const { createDefaultStagingStore, executeGovStagingSubmit } = await import("../modules/data-modeling/staging.js");
    const { ManagedSwitch } = await import("../modules/data-modeling/managed/switch.js");
    const { digest } = await import("../modules/data-modeling/managed-batch.js");
    const store = await createDefaultStagingStore();
    const input = makeVerifyInput({raw:fixture.args, registry, actualRead:fixture.actual,
      spi:makeSpi(async()=>({ok:true as const,data:fixture.proof})).spi});
    const submitted = await executeGovStagingSubmit(
      {userId:"svc1",tokenLabel:"test",tokenHashPrefix:"test"},input.raw,{
        config:{modules:{data_modeling:{enabled:true,managed_batch_v1:{enabled:true}}}},
        deps:{store,checkToolChannel:async()=>({allowed:true}),recordConfigChange:async()=>1,
          managedBatch:{resolveSubmission:()=>({kind:"managed",context:input})}}
      });
    if (!submitted.ok) throw Error("stage failed");
    // The fixture writer shares only the durable store and journal with the running service.
    const writer = new ManagedSwitch(await getOpsDatabase(),store,{
      access, evidence:async()=>input, current:async()=>true,
      approval:async()=>({roles:["reader"],config:"1",grants}),
      prepare:async(_,binding)=>({proxyGeneration:1,executionGeneration:1,
        authorizedRead:true,unauthorizedDenied:true,outsideScopeDenied:true,scopeDigest:digest(binding.scope)})
    });
    const binding = await writer.approve(submitted.batchId,"reviewer",["reader"],0);
    const m = (await store.getBatch(binding.batchId))!.managedBatch!;
    const views = m.views.map(v=>v.name);
    const request = {scope:binding.scope,org:m.org_id,product:m.product_id,generation:1,views,
      fingerprint:digest([m.org_id,m.product_id,m.revision_id,m.output_digest,views,binding]),nonce:randomUUID()};
    await writeFile(join(root,"request.json"),JSON.stringify(request));
    for (const layer of ["execution","proxy"]) await writeFile(join(root,layer+".json"),
      JSON.stringify({...request,ready:true,layer,scopeDigest:digest(binding.scope)}));
    const query = async () => {
      const response = await fetch("http://127.0.0.1:"+addr.port+"/mcp",{
        method:"POST",headers:{"content-type":"application/json",accept:"application/json, text/event-stream",
          authorization:"Bearer "+token},body:JSON.stringify({jsonrpc:"2.0",id:2,method:"tools/call",
            params:{name:"data_query_run",arguments:{connectionId:"reporting",measures:[{field:"items.quantity"}]}}})
      });
      expect(response.status).toBe(200);
      return (await response.json() as {result:{isError?:boolean;content:{text:string}[]}}).result;
    };
    expect((await query()).isError).toBe(true);
    const gateway = await import("./managed-gateway.js");
    const hosts = await import("./managed-host.js");
    const peer = await hosts.loadManagedHost();
    const timestamp = (offset:number) => new Date(Date.now()+offset).toISOString().split(".")[0]+"Z";
    const { spi } = makeSpi(async()=>({ok:true as const,data:{...fixture.proof,
      issued_at:timestamp(0),expires_at:timestamp(59000)}}));
    vi.spyOn(hosts,"loadManagedHost").mockResolvedValue({...peer!,spi,read:async()=>fixture.actual,
      capabilities:async()=>makeSession().spiCapabilities});
    await gateway.reopenManagedReceipts();
    await vi.waitFor(()=>expect(gateway.hasCurrentReceipt(m.receipt_id)).toBe(true));
    const probe = defaults.resolveProduct("o1","sample").probe;
    const batch = (await store.getBatch(binding.batchId))!;
    expect(await probe(batch,binding)).toMatchObject({outsideScopeDenied:true});
    expect(reads).toEqual(["allowed","denied","outside"]);
    reason = "upstream_unavailable";
    await expect(probe(batch,binding)).rejects.toThrow();
    reason = "tool_forbidden";
    expect(await probe(batch,binding)).toMatchObject({unauthorizedDenied:true});
    reads.length = 0;
    expect(JSON.parse((await query()).content[0].text)).toMatchObject({rows:[["50"]],source:"items"});
    await install([{...product,roles:["other"]}]);
    expect((await query()).isError).toBe(true);
    await install();
    gateway.stopManagedReceipts();
    expect((await query()).isError).toBe(true);
    expect(reads).toEqual(["allowed"]);
    expect(spi.getReceipt).toHaveBeenCalledTimes(1);
    service.proxy.close();
    await vi.waitFor(()=>expect(reader.listening).toBe(false));
  } finally {
    peerServer.close();
    peerServer.closeAllConnections();
    service?.proxy.close();
    service?.managedProxy?.close();
    await service?.app.close();
    const { readAuditWriteHealth } = await import("./audit-write-health.js");
    await vi.waitFor(() => expect(readAuditWriteHealth().pendingWrites).toBe(0));
    (await import("./audit.js")).closeAuditDb();
    (await import("../security/instance.js")).closeSecurityStore();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await rm(root,{recursive:true,force:true,maxRetries:3});
  }
}, 30000);
