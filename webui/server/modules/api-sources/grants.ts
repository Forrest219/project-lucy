import { z } from "zod";
import type { ActiveAsset } from "./store.js";
import { targetScopes } from "./targets.js";

const name = z.string().regex(/^[A-Za-z_][A-Za-z_0-9]{0,63}$/);
const names = z.array(name).max(100);
const domain = z.strictObject({
  values: z.array(z.union([z.string().max(512), z.number().finite(), z.boolean()])).min(1).max(100).optional(),
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
  max_days: z.number().int().min(1).max(31).optional()
});
export const apiGrant = z.strictObject({
  asset_id: z.string().uuid(), contract_digest: z.string().regex(/^[0-9a-f]{64}$/),
  grant_epoch: z.number().int().positive(), mode: z.enum(["A", "B"]),
  scopes: z.array(z.string().min(1).max(128)).min(1).max(128),
  fields: names.min(1), filter_fields: names, sort_fields: names,
  parameter_domains: z.record(name, domain)
});
export type ApiGrant = z.infer<typeof apiGrant>;

export function isValidApiGrant(input: unknown, asset: ActiveAsset): input is ApiGrant {
  const parsed = apiGrant.safeParse(input);
  if (!parsed.success) return false;
  const grant = parsed.data;
  const c = asset.contract;
  if (grant.asset_id !== asset.asset_id || grant.contract_digest !== asset.contract_digest ||
    grant.grant_epoch !== asset.grant_epoch) return false;
  const visible = new Set(c.fields.filter(f => !f.internal).map(f => f.name));
  if ([grant.fields, grant.filter_fields, grant.sort_fields, grant.scopes].some(a => new Set(a).size !== a.length)) return false;
  if ([...grant.fields, ...grant.filter_fields, ...grant.sort_fields].some(f => !visible.has(f))) return false;
  if (grant.mode === "B" && (!c.semantic || !c.semantic.dimensions.every(f => grant.fields.includes(f))
    || !c.semantic.measures.some(f => grant.fields.includes(f)))) return false;
  if (c.semantic && !c.semantic.dimensions.every(f => grant.filter_fields.includes(f))) return false;
  const params = c.parameters.filter(p => p.source === "user");
  if (Object.keys(grant.parameter_domains).length !== params.length) return false;
  for (const param of params) {
    if (!Object.hasOwn(grant.parameter_domains, param.name)) return false;
    const d = grant.parameter_domains[param.name];
    // B only maps the native date interval. An unmappable mandatory
    // input or a domain requiring a supplied value would be unusable.
    if (grant.mode==="B" && param.name!==c.semantic?.from && param.name!==c.semantic?.to &&
        (param.required || Object.keys(d).length>0)) return false;
    if (d.max_days !== undefined && (param.type !== "date" || d.max_days > (c.semantic?.max_days ?? 31))) return false;
    if (d.min !== undefined || d.max !== undefined) {
      if (param.type !== "integer" || (d.min ?? -Infinity) > (d.max ?? Infinity)
        || (d.min !== undefined && (!Number.isSafeInteger(d.min) || d.min < (param.min ?? -Infinity)))
        || (d.max !== undefined && (!Number.isSafeInteger(d.max) || d.max > (param.max ?? Infinity)))) return false;
    }
    for (const value of d.values ?? []) {
      if (param.enum && !param.enum.includes(value)) return false;
      if (param.type === "integer") {
        if (typeof value !== "number" || !Number.isSafeInteger(value) ||
          value < (d.min ?? param.min ?? -Infinity) || value > (d.max ?? param.max ?? Infinity)) return false;
      } else if (param.type === "boolean") {
        if (typeof value !== "boolean") return false;
      } else if (typeof value !== "string" || (param.type === "date" && !z.iso.date().safeParse(value).success)) return false;
    }
  }
  try {
    const scopes = new Set(targetScopes(c));
    return grant.scopes.every(s => s !== c.trial.scope && s !== "*" && scopes.has(s));
  } catch {
    return false;
  }
}
