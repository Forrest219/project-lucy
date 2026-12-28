import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { isObject } from "./branches.js";
import { QueryError } from "./query.js";

const name = z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/);
const label = z.string().trim().min(1);
const day = z.iso.date();
const days = z.array(day).refine(values => values.every((v,i) => i===0 || values[i-1] < v));
const instant = z.iso.datetime({offset:true});
const apiProofSchema = z.strictObject({
  schema_version:z.literal("api-1"),
  sources:z.array(z.strictObject({
    kind:z.literal("api"), connection_id:name, source:name,
    revision:label.refine(v => !v.includes("://")), display:label
  })).length(1),
  caliber:z.strictObject({
    fields:z.array(name).min(1), grain:name, units:z.record(name,label), scope:label,
    filters:z.array(z.strictObject({field:name,op:z.enum([">=","<="])})), binding_ref:label.nullable()
  }),
  cutoff:z.strictObject({status:z.literal("not_checked"), note:z.literal("Lucy 未独立核验业务水位")}),
  upstream:z.strictObject({
    fetched_at:instant, timezone:label, data_as_of:z.union([day,instant,z.null()]),
    estimated:z.boolean().nullable(), estimated_dates:days, complete:z.boolean().nullable(), missing_dates:days
  })
});

function reject(): never { throw new QueryError("source_contract_changed"); }

// Check the bounded, serialized result before recording "prepared". Neither a
// missing carrier nor a consistent but malformed proof can leave as success.
export function verifyApiDelivery(result:unknown, expected:Record<string,unknown>, traceId:string, daily:boolean) {
  if (!isObject(result) || !Array.isArray(result.content) || result.content.length!==1 ||
      result.content[0]?.type!=="text" || typeof result.content[0].text!=="string" ||
      !isObject(result._meta) || !isObject(result._meta.lucy) || result._meta.lucy.traceId!==traceId ||
      !isDeepStrictEqual(result.structuredContent,expected) ||
      !isDeepStrictEqual(result._meta.lucy.answer_verifiability,expected.answer_verifiability)) reject();
  let text:unknown;
  try { text=JSON.parse(result.content[0].text); } catch { reject(); }
  if (!isDeepStrictEqual(text,expected)) reject();
  const checked=apiProofSchema.safeParse(expected.answer_verifiability);
  if (!checked.success) reject();
  const {sources:[source],caliber,upstream}=checked.data;
  if (source.display!==source.connection_id+"."+source.source ||
      Object.keys(caliber.units).some(k=>!caliber.fields.includes(k))) reject();
  if (daily) {
    if (!day.safeParse(upstream.data_as_of).success ||
        upstream.estimated!==(upstream.estimated_dates.length>0) ||
        upstream.complete!==(upstream.missing_dates.length===0)) reject();
  } else if (upstream.estimated_dates.length || upstream.missing_dates.length ||
      (upstream.data_as_of!==null&&!instant.safeParse(upstream.data_as_of).success)) reject();
}
