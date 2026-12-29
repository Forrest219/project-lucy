import { expect, it } from "vitest";
import { ManagedSessions } from "./managed-session.js";
import { makeRegistry } from "../modules/data-modeling/__tests__/managed-fixtures.js";
const service = {userId:"svc1",actorKind:"automation" as const,workloadClass:"integration" as const,
  tokenLabel:"synthetic",tokenHashPrefix:"fixture"};
const client = {experimental:{managed_batch_v1:true}};
const tools = [{name:"gov_staging_submit"}];
const registry=makeRegistry();

it("binds negotiation to the authenticated service and both visible tools",()=>{
  const s=new ManagedSessions();
  expect(s.offer(service,"s",client,registry,true)).toBe(true);
  expect(s.canSubmit(service,"s")).toBe(false);
  expect(s.list(service,"s",tools,registry)).toHaveLength(2);
  expect(s.canSubmit(service,"s")).toBe(true);
  expect(s.canSubmit({...service,tokenHashPrefix:"other"},"s")).toBe(false);
  expect(s.canSubmit(service,"different")).toBe(false);
  expect(s.list(service,"s",[],registry)).toEqual([]);
  expect(s.canSubmit(service,"s")).toBe(false);
  expect(s.offer(service,"s",{},registry,true)).toBe(false);
  expect(s.list(service,"s",tools,registry)).toEqual(tools);
});
it("requires both grants and keeps read-only status when intake closes",()=>{
  const s=new ManagedSessions();
  expect(s.offer({...service,actorKind:"person"},"s",client,registry,true)).toBe(false);
  const less=makeRegistry({principal:{grants:["data_modeling_publisher"]}});
  expect(s.offer(service,"s",client,less,true)).toBe(false);
  expect(s.offer(service,"s",client,registry,false)).toBe(false);
  expect(s.list(service,"s",tools,registry).map(t=>t.name)).toContain("gov_staging_status");
  expect(s.canSubmit(service,"s")).toBe(false);
  expect(s.list(service,"s",tools,less)).toEqual(tools);
  expect(s.list(service,"s",tools,registry)).toEqual(tools);
});
