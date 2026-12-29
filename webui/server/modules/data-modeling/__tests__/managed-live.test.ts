import { expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { managedLiveRuntime } from "../managed/live.js";
import type { StagedBatchRecord } from "../staging.js";

it("correlates both runtime observations, rejecting stale acknowledgements and mixed views", async () => {
  const directory = await mkdtemp(join(tmpdir(), "managed-channel-"));
  const batch = { batchId: "a", managedBatch: {
    org_id: "o1", product_id:"p1", environment:"prod", views:[{name:"v1"}],
    request_digest:"req", revision_id:"rev", output_digest:"out", receipt_id:"r"
  }} as StagedBatchRecord;
  const binding = {batchId:"a", request:"req", receipt:"r", generation:2, roles:["reader"]};
  const probe = vi.fn(async () => ({ authorizedRead:true, unauthorizedDenied:true }));
  const runtime = managedLiveRuntime({
    evidence:vi.fn(), access:vi.fn()
  }, (org,product) => {
    expect([org,product]).toEqual(["o1","p1"]);
    return {directory, approvalRoles:vi.fn(),probe};
  }, 1200);
  try {
    const pending = runtime.prepare(batch,binding);
    const request = await vi.waitFor(async () => JSON.parse(await readFile(join(directory,"request.json"),"utf8")));
    const ack = (layer:string, change:object={}) => writeFile(join(directory,layer+".json"),JSON.stringify({
      ...request,layer,ready:true,...change
    }));
    await ack("execution");
    await ack("proxy",{nonce:"old"});
    await expect(runtime.current(batch,binding)).rejects.toThrow();
    expect(probe).not.toHaveBeenCalled();
    await ack("proxy");
    await expect(pending).resolves.toMatchObject({proxyGeneration:2,executionGeneration:2,authorizedRead:true,unauthorizedDenied:true});
    await ack("execution",{views:["another"]});
    await expect(runtime.current(batch,binding)).rejects.toThrow();
    await ack("execution",{generation:3});
    await expect(runtime.current(batch,binding)).rejects.toThrow();
  } finally {
    await rm(directory,{recursive:true,force:true});
  }
});
