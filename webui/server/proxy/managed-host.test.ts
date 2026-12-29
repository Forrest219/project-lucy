import { expect, it, vi } from "vitest";
import { makeRegistration, makeArgs } from "../modules/data-modeling/__tests__/managed-fixtures.js";
import { readPhysical } from "./managed-host.js";

const fixture = vi.hoisted(()=>({ driver: "mysql", deferred: false }));
vi.mock("../project.js",()=>({
  resolveProjectRoot:async()=>"/test",
  readConnections:async()=>[{id:"c1",driver:fixture.driver}]
}));
vi.mock("../schema-structure.js",()=>({
  readSchemaColumns: async (_root:string,_id:string,_schema:string,opts:{tables:string[];readConnectionsImpl:(root:string)=>Promise<unknown>})=>({
    configs: await opts.readConnectionsImpl(_root),
    status:"ok", deferred:fixture.deferred ? opts.tables : [],
    columns: opts.tables.map(table=>({ table, column:"sku", dataType:"int", nullable:false }))
  })
}));

it("uses physical type evidence for the agreed wire contract and refuses partial reads or driver drift",async()=>{
  const registration=makeRegistration();
  const actual=await readPhysical(registration);
  expect(actual.target.views[0].columns).toEqual(registration.contract.views[0].columns);
  expect(actual.target.engine).toBe(makeArgs().bundle.target_storage.engine);
  expect(actual.sources[0].columns[0].name).toBe("sku");
  fixture.deferred=true;
  await expect(readPhysical(registration)).rejects.toThrow();
  fixture.deferred=false;
  fixture.driver="sqlite";
  await expect(readPhysical(registration)).rejects.toThrow();
});
