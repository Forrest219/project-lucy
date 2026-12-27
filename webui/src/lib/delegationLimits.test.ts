import { describe, expect, it } from "vitest";
import { isDelegatedTuple } from "../../server/auth/duty-registry";
import { validDuty } from "../../server/auth/duty-policy";
import { blankLimit, buildLimits, writeTasks } from "./delegationLimits";

const order = { connection: "sales", source: "main.orders", field: "data_query_run", values: "" };

describe("owner delegation ceiling", () => {
  it("registers distinct single-action tuples without implicitly granting additional writes", () => {
    const tuples = writeTasks.map(([,capability_id,action,view]) => ({ capability_id, action, view }));
    expect(new Set(tuples.map(t => JSON.stringify(t))).size).toBe(10);
    for (const t of tuples) expect(isDelegatedTuple(t)).toBe(true);
  });
  it("preserves exact pairs across connections and omits unrelated draft values", () => {
    const limits = buildLimits([order, { connection:"crm", source:"main.people", field:"data_table_describe", values:"prior" }], false);
    expect(limits).toEqual({ connection_ids:["sales","crm"], allowed_sources:[
      { connection_id:"sales", source:"main.orders", capability:"data_query_run" },
      { connection_id:"crm", source:"main.people", capability:"data_table_describe" }
    ] });
    expect(validDuty({ capabilities:[{capability_id:"gov_role_apply",action:"update",view:"change"}],
      scope:{ ...limits, object_keys:["sales_reader"],role_ids:["sales_reader"] } })).toBe(true);
  });
  it("keeps column bounds separate, without widening repeated rows", () => {
    const row = { ...order, field:"region", values:" 东区，西区,东区 " };
    expect(buildLimits([row],true)).toEqual({ connection_ids:["sales"], allowed_constraints:[
      { connection_id:"sales", source:"main.orders", column:"region", allowed_values:["东区","西区"] }
    ] });
    expect(buildLimits([row,{...row, values:"南区"}],true)).toBeNull();
    expect(buildLimits([order],true)).toBeNull();
  });
  it("does not silently discard incomplete rows", () => {
    expect(buildLimits([],false)).toBeNull();
    expect(buildLimits([order,blankLimit()],false)).toBeNull();
    expect(buildLimits([order,order],false)).toBeNull();
  });
});
