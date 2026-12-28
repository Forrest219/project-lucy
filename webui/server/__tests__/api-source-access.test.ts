import { describe, expect, it } from "vitest";
import { apiRefs, compileBranches, revokedApiRefs } from "../modules/api-sources/branches.js";
import { guardMatches } from "../runtime/authorization-write-liveness.js";

const grant = {
  asset_id: "one", contract_digest: "rev", grant_epoch: 1, mode: "B" as const,
  scopes: ["East","West"], fields:["day","amount"], filter_fields:["day"], sort_fields:["day"],
  parameter_domains: {from:{max_days:31},to:{}}
};
const subject = "dual";
describe("REQ-0207 source authorization", () => {
  it("compares each effective scope and mode without collapsing branches", () => {
    const old = compileBranches([grant, {...grant, mode:"A"}]);
    const after = compileBranches([{...grant,scopes:["West"]},{...grant,mode:"A"}]);
    expect(old).toHaveLength(4);
    const missing = revokedApiRefs(subject, old, after);
    expect(missing.map(x=>x.tool).sort()).toEqual(["data_catalog_list","data_query_run","data_schema_get"]);
    for (const branch of old) {
      const ref = apiRefs(subject,[branch],branch.tool)[0];
      expect(guardMatches({affected:missing} as Parameters<typeof guardMatches>[0],ref))
        .toBe(branch.mode==="B" && branch.scope==="East");
    }
    expect(revokedApiRefs(subject,after,old)).toEqual([]);
  });
  it.each([{fields:["day"]},{filter_fields:[]},{sort_fields:[]},{grant_epoch:2},
    {parameter_domains:{from:{max_days:1},to:{}}}])("retiring one dimension invalidates all old refs %o", update=>{
    expect(revokedApiRefs(subject,compileBranches([grant]),compileBranches([{...grant,...update}]))).toHaveLength(6);
  });
  it("suppresses denied and malformed grants, never grants via tools alone",()=>{
    expect(compileBranches([grant],new Set(["lucy_query"]))).toEqual([]);
    expect(compileBranches([{},null,{...grant,fields:[]}])).toEqual([]);
    expect(compileBranches([grant,grant])).toHaveLength(2);
  });
});
