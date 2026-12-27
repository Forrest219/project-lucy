import { metricActionNames, metricActionTuple } from "../../shared/metric-actions.js";
import { dutyInventory } from "./duty-inventory.js";

export type DutyTuple = { capability_id: string; action: string; view: string };
type Channel = keyof typeof dutyInventory;
export type DutyEndpoint = DutyTuple & { method: string; route: string; scope_kind: Channel | "wiki" | "runtime" };
const special: Record<string, [string, string, string, DutyEndpoint["scope_kind"]]> = {
  "GET /api/admin/mcp-runtime/status": ["system.runtime", "status", "summary", "instance"],
  "POST /api/admin/mcp-runtime/canary": ["system.runtime", "canary", "change", "runtime"],
  "POST /api/admin/mcp-runtime/reload": ["system.runtime", "reload", "change", "runtime"],
  "GET /api/admin/diagnostics/runtime-summary": ["system.diagnostics", "read", "summary", "instance"],
  "GET /api/wiki": ["wiki.content", "read", "document", "wiki"],
  "GET /api/wiki/:key": ["wiki.content", "read", "document", "wiki"],
  "GET /api/wiki/:key/raw": ["wiki.content", "read", "document", "wiki"],
  "GET /api/wiki/:key/versions": ["wiki.content", "versions", "history", "wiki"],
  "GET /api/wiki/:key/versions/:versionId": ["wiki.content", "versions", "history", "wiki"],
  "PUT /api/wiki/:key": ["wiki.content", "update", "change", "wiki"],
  "GET /api/metrics": ["metric.read", "list", "dictionary", "metric"],
  "GET /api/metrics/:id": ["metric.read", "get", "dictionary", "metric"],
  "GET /api/metrics/health": ["metric.read", "health", "summary", "metric"],
  "GET /api/metrics/binding-options": ["source.metadata", "list", "metric_binding", "metric"]
};

export const dutyEndpoints = new Map<string, DutyEndpoint>();
for (const [kind, paths] of Object.entries(dutyInventory)) {
  for (const key of paths) {
    const [method, route] = key.split(" ");
    const [capability_id, action, view, scope_kind] = special[key] ??
      ["webui." + route.slice(5).replaceAll("/", "."), method.toLowerCase(), method === "GET" ? "full" : "change", kind as Channel];
    dutyEndpoints.set(key, { method, route, capability_id, action, view, scope_kind });
  }
}

const delegated: Record<string, string[]> = {
  "semantic.publish": ["consume"],
  gov_role_apply: ["create", "update", "delete"],
  gov_row_policy_apply: ["create", "update", "delete", "bind", "unbind"],
  gov_agent_apply: ["create", "update", "delete", "bind", "unbind", "toggle", "constraints"],
  gov_token_apply: ["issue", "renew", "revoke"]
};
export function isDelegatedTuple({ capability_id, action, view }: DutyTuple) {
  if (view === "metadata" && action === "read")
    return ["gov_agent_read", "gov_role_read", "gov_row_policy_read", "gov_token_read"].includes(capability_id);
  return view === "change" && Object.hasOwn(delegated, capability_id) && delegated[capability_id].includes(action);
}
export function sameTuple(a: DutyTuple, b: DutyTuple) {
  return a.capability_id === b.capability_id && a.action === b.action && a.view === b.view;
}
export function tupleKind(tuple: DutyTuple) {
  if (isDelegatedTuple(tuple)) return "mcp";
  if (metricActionNames.some(k => sameTuple(metricActionTuple(k), tuple))) return "metric";
  if (sameTuple(tuple, { capability_id: "source.metadata", action: "read", view: "metric_binding" })) return "metric";
  for (const e of dutyEndpoints.values()) {
    if (!sameTuple(e, tuple)) continue;
    if (["instance", "connection", "runtime", "wiki"].includes(e.scope_kind)) return e.scope_kind;
    if (e.scope_kind === "metric" && e.method === "GET") return "metric";
  }
  return undefined;
}
