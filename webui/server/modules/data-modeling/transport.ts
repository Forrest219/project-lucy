import type { Identity } from "../../proxy/identity.js";
import { executeGovStagingSubmit, type ExecuteGovStagingSubmitOptions } from "./staging.js";
import { GOV_STAGING_SUBMIT_TOOL } from "./config.js";

// Only called after syntactic JSON validation. Match complete strings so braces
// and escaped quotes in YAML, Markdown or descriptions never act as delimiters.
export function repeatedFields(raw: string): boolean {
  const objects: Set<string>[] = [];
  for (const match of raw.matchAll(/"(?:\\.|[^"\\])*"(?:\s*:)?|[{}]/g)) {
    const token = match[0];
    if (token === "{") objects.push(new Set());
    else if (token === "}") objects.pop();
    else if (token.endsWith(":")) {
      const name = JSON.parse(token.slice(0, -1));
      const keys = objects.at(-1);
      if (!keys || keys.has(name)) return true;
      keys.add(name);
    }
  }
  return false;
}

// Adapter boundary only. The host authenticates the service identity before
// calling this function. No route, alternate credentials or failover is installed.
export async function submitAdapter(identity: Identity, raw: string, header: string | undefined,
    options: ExecuteGovStagingSubmitOptions = {}) {
  const body = JSON.parse(raw);
  if (!header || body?.channel !== GOV_STAGING_SUBMIT_TOOL || body.idempotency_key !== header ||
      repeatedFields(raw)) return {ok:false,reason:"invalid_adapter_request"};
  const result = await executeGovStagingSubmit(identity, {
    idempotency_key: body.idempotency_key, bundle: body.publish, overlays: body.overlays,
    wiki_contents: body.wiki_files
  }, {...options,transportKey:header});
  if (!result.ok) return result;
  return {ok:true,status:result.status,publish_id:result.publishId,batch_id:result.batchId,
    deduplicated:result.deduplicated,idempotency_key:result.idempotencyKey};
}
