import { sha256Hex, stableJson } from "../../config-digest.js";
import type { AuthorizationRef } from "../../runtime/authorization-write-liveness.js";
import type { ApiGrant } from "./store.js";

export const API_RUN = "data_api_run";
export const QUERY = "data_query_run";
export const CATALOG = "data_catalog_list";
export const SCHEMA = "data_schema_get";
export type Branch = ApiGrant & { scope: string; digest: string; tool: typeof QUERY | typeof API_RUN };

export function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function stringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every(x => typeof x === "string" && x.length > 0);
}

// Only structural admission here. The same immutable grant must ALSO pass the
// active revision and domain checks in the publication store before use.
function candidate(v: unknown): v is ApiGrant {
  return isObject(v) && (v.mode === "A" || v.mode === "B") &&
    typeof v.asset_id === "string" && typeof v.contract_digest === "string" &&
    Number.isSafeInteger(v.grant_epoch) && stringArray(v.scopes) && v.scopes.length > 0 &&
    stringArray(v.fields) && v.fields.length > 0 && stringArray(v.filter_fields) &&
    stringArray(v.sort_fields) && isObject(v.parameter_domains) && Object.values(v.parameter_domains).every(isObject);
}

export function compileBranches(grants: unknown[], denied: ReadonlySet<string> = new Set()): Branch[] {
  if (["*", SCHEMA, CATALOG, "lucy_read_source", "lucy_catalog"].some(k => denied.has(k))) return [];
  const result = new Map<string, Branch>();
  for (const grant of grants) {
    if (!candidate(grant)) continue;
    const tool = grant.mode === "A" ? API_RUN : QUERY;
    if (denied.has(tool) || (tool === QUERY && denied.has("lucy_query"))) continue;
    for (const scope of grant.scopes) {
      // Array order of output fields is meaningful for the default projection.
      const single = {...grant, scopes:[scope], filter_fields:[...grant.filter_fields].sort(),
        sort_fields:[...grant.sort_fields].sort()};
      const digest = sha256Hex(stableJson(single));
      result.set(digest, {...single, scope, tool, digest});
    }
  }
  return [...result.values()];
}

export function apiRefs(subjectId: string, branches: readonly Branch[], only?: string): AuthorizationRef[] {
  return branches.flatMap(b => [CATALOG, SCHEMA, b.tool].filter(t => !only || t === only).map(tool => ({
    subjectId, tool, sourceKey: "api:" + Buffer.from(JSON.stringify(["api", b.asset_id,b.mode,b.digest])).toString("base64url"),
    rowGrantRef:b.digest
  })));
}

export function revokedApiRefs(subjectId:string, before: Branch[] = [], after: Branch[] = []): AuthorizationRef[] {
  const retained = new Set(after.map(b => b.digest));
  return apiRefs(subjectId, before.filter(b => !retained.has(b.digest)));
}
