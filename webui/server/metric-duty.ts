import { matchesDuty, type DutyPolicy } from "./auth/duty-policy.js";
import type { MetricItem } from "../shared/metric-schema.js";
import type { MetricCatalogLoadResult } from "./metric-store.js";
import { isTelemetryConnectionId } from "./metric-telemetry.js";
import type { SourceMapState } from "./proxy/acl.js";

type Duty = { uid: string; policy: DutyPolicy };
// Interpret the metrics/ namespace only when both domain and leaf slots
// exist. A legacy domain named "metrics" must never become a global grant.
export function metricGrants(policy:DutyPolicy) {
  return policy.duty_grants.map(g => ({ ...g, scope:{ ...g.scope,
    object_keys:g.scope.object_keys?.map(k => /^metrics\/[^/]+\/[^/]*$/.test(k) ? k.slice(8) : k)
  }}));
}

type Action = "get" | "list" | "health";
function metricTuple(action: Action) {
  return { capability_id: "metric.read", action, view: action === "health" ? "summary" : "dictionary" };
}

export function hasMetricChannel({ policy, uid }: Duty, action: Action) {
  const t = metricTuple(action);
  return policy.duty_grants.some(g => g.subject_account_uid === uid && g.scope.object_keys?.length &&
    g.capabilities.some(c => c.capability_id === t.capability_id && c.action === action && c.view === t.view));
}

export function canReadMetric({ policy, uid }: Duty, action: Action, item: { domain: string; name: string }) {
  return matchesDuty(metricGrants(policy), uid, { ...metricTuple(action), object_key: item.domain + "/" + item.name });
}

// Only resolve a binding if the published source identity and its connection
// are both present. A source name on a different connection is never enough.
export function metadataRights({ policy, uid }: Duty, map: SourceMapState | null) {
  const entries = new Map<string, string>();
  if (map && !map.compileError) {
    for (const {connectionId, schema, sourceName, physicalTable} of map.forward.values()) {
      if (isTelemetryConnectionId(connectionId)) continue;
      const parts = [connectionId,schema,sourceName,physicalTable];
      if (parts.some(p => !p || /[|/]/.test(p))) continue;
      const key = JSON.stringify([connectionId, schema + "." + sourceName]);
      // Reject ambiguous display keys. A grant must not follow a renamed
      // physical table even when the displayed schema/alias is unchanged.
      entries.set(key, entries.has(key) ? "" : parts.join("|"));
    }
  }
  const allows = (connection?: string, source?: string, action: "list" | "read" = "read", physical?: string) => {
    if (!connection || !source) return false;
    const canonical = entries.get(JSON.stringify([connection, source]));
    if (!canonical || physical !== undefined && canonical.split("|")[3] !== physical.trim().toLowerCase()) return false;
    return policy.duty_grants.some(g => g.subject_account_uid === uid &&
      g.scope.object_keys?.includes(canonical) && matchesDuty([g],uid,{
        capability_id:"source.metadata",action,view:"metric_binding",connection_id:connection,object_key:canonical
      }));
  };
  // Resolve only named, granted manifests. Never walk all semantic assets
  // to answer a scoped request, even when the actor has no source grants.
  function catalog(list: boolean) {
    const connections = new Map<string, Set<string>>();
    for (const key of entries.values()) {
      if (!key) continue;
      const [conn,schema,source] = key.split("|");
      if ([conn,schema,source].some(p => p.startsWith(".") || p.includes("\\"))) continue;
      if (!allows(conn,schema+"."+source) || (list && !allows(conn,schema+"."+source,"list"))) continue;
      if (!connections.has(conn)) connections.set(conn,new Set());
      connections.get(conn)!.add(schema+".yaml");
    }
    return connections;
  }
  return Object.assign(allows, { catalog });
}

export function projectMetric(item: MetricItem, canRead: ReturnType<typeof metadataRights>): MetricItem & { binding_restricted?: true } {
  if (canRead(item.binding.connection, item.binding.source)) return item;
  const { verified_queries, binding, ...rest } = item;
  const restricted = binding.status !== "unbound" || !!binding.source || !!binding.expression || !!binding.connection;
  return { ...rest, binding: { status: binding.status }, ...(restricted ? { binding_restricted: true } : {}) };
}

export function projectCatalog(catalog: MetricCatalogLoadResult, duty: Duty, action: Action,
  canRead: ReturnType<typeof metadataRights>): MetricCatalogLoadResult {
  const metrics = catalog.metrics.filter(m => canReadMetric(duty, action, m)).map(m => projectMetric(m, canRead));
  const counts = new Map<string, number>();
  for (const m of metrics) counts.set(m.domain, (counts.get(m.domain) ?? 0) + 1);
  const domains = catalog.domains.flatMap(d => {
    const count = counts.get(d.domain);
    return count ? [{ domain: d.domain, display_name: d.display_name, count }] : [];
  });
  return { metrics, domains, errors: [] };
}
