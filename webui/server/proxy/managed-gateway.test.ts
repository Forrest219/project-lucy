import { it,expect } from "vitest";
import { managedSessions } from "./managed-session.js";
import { managedSubmission, type ManagedHost } from "./managed-gateway.js";
import { makeArgs,makeRegistry,makeActualRead,makeSpi,KEY,makeSession } from "../modules/data-modeling/__tests__/managed-fixtures";

const identity={userId:"svc1",tokenLabel:"service",tokenHashPrefix:"synthetic",actorKind:"automation" as const,workloadClass:"integration" as const};
const host: ManagedHost={registry:makeRegistry(),intake:true,spi:makeSpi().spi,
  capabilities:async()=>makeSession().spiCapabilities,read:async()=>makeActualRead(),reviewers:[]};

it("combines session, real header, service, product and target; missing evidence never downgrades",async()=>{
  const raw=makeArgs();
  const resolve=(sid:string,key:string,args:unknown,user=identity)=>managedSubmission(host,sid,key)
    .resolveSubmission({identity:user,rawArgs:args,header:KEY,key:KEY});
  expect(await resolve("a",KEY,raw)).toMatchObject({kind:"deny"});
  managedSessions.offer(identity,"a",makeSession().clientCapabilities,host.registry,true);
  managedSessions.list(identity,"a",[{name:"gov_staging_submit"}],host.registry);
  expect(await resolve("a","wrong",raw)).toMatchObject({kind:"deny"});
  expect(await resolve("a",KEY,raw)).toMatchObject({kind:"managed"});
  const other={...identity,userId:"other"};
  const stripped={bundle:{product:raw.bundle.product,target_storage:raw.bundle.target_storage}};
  expect(await resolve("a",KEY,stripped,other)).toMatchObject({kind:"deny"});
  expect(await resolve("a",KEY,{bundle:{target_storage:{connection_id:"C1"}}},other)).toMatchObject({kind:"deny"});
  expect(await resolve("a",KEY,{bundle:{product:{id:"ordinary"}}},other)).toEqual({kind:"none"});
});
