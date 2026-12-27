import { describe, expect, it } from "vitest";
import { verifyApiDelivery } from "../modules/api-sources/delivery.js";

const proof = {
  schema_version: "api-1",
  sources: [{kind:"api", connection_id:"sales", source:"status", revision:"r1", display:"sales.status"}],
  caliber: {fields:["status"], grain:"order", units:{}, scope:"east", filters:[], binding_ref:null},
  cutoff: {status:"not_checked", note:"Lucy 未独立核验业务水位"},
  upstream: {fetched_at:"2026-12-27T00:00:00Z", timezone:"Asia/Shanghai", data_as_of:null,
    estimated:null, estimated_dates:[], complete:true, missing_dates:[]}
};
const data = { rows:[{status:"done"}], answer_verifiability:proof };
const envelope = {
  content:[{type:"text",text:JSON.stringify(data)}],
  structuredContent:data,
  _meta:{lucy:{answer_verifiability:proof,traceId:"trace"}}
};

describe("API last-mile proof checks", () => {
  it("retains a valid order and a null cutoff", () => {
    expect(() => verifyApiDelivery(envelope, data, "trace", false)).not.toThrow();
  });
  it.each(["text", "structured", "metadata", "trace", "rows", "all"])("withholds on corrupted %s", field => {
    const changed = JSON.parse(JSON.stringify(envelope));
    if (field==="text") changed.content[0].text="{}";
    if (field==="structured") delete changed.structuredContent.answer_verifiability;
    if (field==="metadata") changed._meta.lucy.answer_verifiability.caliber.scope="west";
    if (field==="trace") delete changed._meta.lucy.traceId;
    if (field==="rows") changed.structuredContent.rows[0].private=true;
    if (field==="all") {
      const bad = {...proof,upstream:{...proof.upstream,estimated:"true"}};
      changed.structuredContent.answer_verifiability=bad;
      changed.content[0].text=JSON.stringify(changed.structuredContent);
      changed._meta.lucy.answer_verifiability=bad;
    }
    expect(() => verifyApiDelivery(changed,changed.structuredContent,"trace",false)).toThrow("source_contract_changed");
  });
});
