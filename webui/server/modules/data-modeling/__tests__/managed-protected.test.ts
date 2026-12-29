import Database from "better-sqlite3";
import { expect, it, vi } from "vitest";
import { makePrincipal, makeSpi, makeVerifyInput, protectedFixture } from "./managed-fixtures";
import { executeGovStagingSubmit, InMemoryStagingStore } from "../staging";
import { ManagedSwitch } from "../managed/switch";
import { managedQueryPort, type ManagedMetric } from "../managed/logical-query";
import { compileScope, managedRowSelector } from "../managed/row-scope";
import { digest } from "../managed-batch";

it("binds preserved rows to explicit roles and discards changed policy or membership", async () => {
  const db = new Database(":memory:");
  try {
    const store = new InMemoryStagingStore();
    const f = protectedFixture();
    const evidence = async () => makeVerifyInput({
      raw:f.args, registry:{principals:[makePrincipal()],registrations:[f.registration]},
      actualRead:f.actual, spi:makeSpi(async () => ({ok:true as const,data:f.proof})).spi
    });
    const input = await evidence();
    const result = await executeGovStagingSubmit(
      {userId:"svc1",tokenLabel:"integration",tokenHashPrefix:"test"}, input.raw,
      {config:{modules:{data_modeling:{enabled:true,managed_batch_v1:{enabled:true}}}} as never,
       deps:{store, checkToolChannel:async()=>({allowed:true}),recordConfigChange:async()=>1,
             managedBatch:{resolveSubmission:()=>({kind:"managed",context:input})}}});
    if(!result.ok) throw Error("failed to stage");
    const id=result.batchId;
    let region="east";
    let roles=["directory","reader"];
    let denied=false;
    const scopes=()=>[{role:"reader",source:"s1",policy:"restricted1",equals:{region}}];
    const controller=new ManagedSwitch(db,store,{
      evidence, current:async()=>true,
      approval:async()=>({roles:["reader","directory"],config:"1",grants:scopes()}),
      access:async()=>({roles,version:"1",denied,grants:scopes()}),
      prepare:async (_b,b)=>({proxyGeneration:1,executionGeneration:1,authorizedRead:true,
        unauthorizedDenied:true,scopeDigest:digest(b.scope),outsideScopeDenied:true})
    });
    expect((await controller.review(id,"reviewer")).roles).toEqual(["reader"]);
    await expect(controller.approve(id,"reviewer",["directory"],0)).rejects.toThrow();
    const active=await controller.approve(id,"reviewer",["reader"],0);
    expect(active.scope).toEqual([{view:"v_x1",predicates:[{field:"region",op:"eq",value:"east"}]}]);
    const read=()=>controller.read("o1","sample","member",async (_b,b)=>b.scope);
    expect(await read()).toEqual(active.scope);
    expect(await controller.loaded(id)).toBe(true);
    const metric: ManagedMetric = {
      org:"o1",product:"sample",connectionId:"reporting",logicalId:"items",measure:"quantity",
      unit:"件",precision:0, latest:async()=>null,
      execute:async()=>({value:"50",source:"v_x1",generation:active.generation,scopeDigest:digest(active.scope)})
    };
    const args={connectionId:"reporting",measures:[{field:"items.quantity"}]};
    const port=managedQueryPort(controller,[metric]);
    expect(await port("member",args)).toMatchObject({rows:[["50"]],source:"items",latest_attempt:{known:false}});
    for (const invalid of [
      {...args, filters:[]}, {...args,measures:[{field:"v_x1.quantity"}]},
      {...args,measures:[{field:"items.quantity",sql:"1"}]}, {...args,connectionId:"elsewhere"}
    ]) await expect(port("member",invalid)).rejects.toThrow();
    for (const changes of [{source:"other"},{generation:0},{scopeDigest:undefined},{value:"3.14"}]) {
      const invalid=managedQueryPort(controller,[{...metric,execute:async(subject,b,binding)=>({
        ...await metric.execute(subject,b,binding),...changes
      })}]);
      await expect(invalid("member",args)).rejects.toThrow();
    }
    expect(()=>managedQueryPort(controller,[metric,metric])).toThrow();
    const batch=(await store.getBatch(id))!;
    const compile=(grants:ReturnType<typeof scopes>)=>compileScope(batch,f.registration.sources,["reader"],grants);
    expect(()=>compile([])).toThrow();
    expect(()=>compile([...scopes(),...scopes()])).toThrow();
    expect(()=>compileScope(batch,f.registration.sources,["reader","second"],
      [...scopes(),{...scopes()[0],role:"second",equals:{region:"west"}}])).toThrow();
    expect(()=>managedRowSelector("conn","db","v_x1",["absent"],active.scope!)).toThrow();
    expect(managedRowSelector("conn","db","v_x1",["region"],active.scope!).row_access).toBe("scoped");
    const { restoreManagedBatchMonitors, managedStagedRequest } = await import("../managed-batch-wiring");
    const probe = vi.fn(async () => ({...await evidence(),raw:managedStagedRequest(batch)}));
    const watches = await restoreManagedBatchMonitors(store, {buildProbe:probe});
    try {
      const remote = vi.fn(evidence);
      let valid = true;
      const local = new ManagedSwitch(db, store, {
        evidence:remote, current:async()=>true, approval:vi.fn(), prepare:vi.fn(),
        access:async()=>({ roles, version:"1", grants:scopes() })
      }, receipt=>valid ? watches.snapshot(receipt) : undefined);
      const query = () => local.read("o1","sample","member",async()=>50);
      await vi.waitFor(()=>expect(watches.valid(batch.managedBatch!.receipt_id)).toBe(true));
      for (let i=0;i<20;i++) expect(await query()).toBe(50);
      expect(remote).not.toHaveBeenCalled();
      expect(probe).toHaveBeenCalledTimes(1);
      await expect(local.read("o1","sample","member",async()=>{valid=false;return 50;})).rejects.toThrow();
      await expect(query()).rejects.toThrow();
      valid=true;
      const modified=structuredClone(batch);
      modified.bundle.product.name+=" changed";
      await store.updateBatch(modified);
      await expect(query()).rejects.toThrow();
      await store.updateBatch(batch);
      expect(await query()).toBe(50);
      watches.stop();
      await expect(query()).rejects.toThrow();
      expect(remote).not.toHaveBeenCalled();
    } finally { watches.stop(); }
    roles=["directory"];
    await expect(port("member",args)).rejects.toThrow();
    await expect(read()).rejects.toThrow();
    roles=["reader"];
    denied=true;
    await expect(read()).rejects.toThrow();
    denied=false;
    await expect(controller.read("o1","sample","member",async()=>{region="west";return 1;})).rejects.toThrow();
    await expect(read()).rejects.toThrow();
    region="east";
    expect(await read()).toEqual(active.scope);
  } finally { db.close(); }
});
