import { matchesDuty, type DutyPolicy } from "./auth/duty-policy.js";
import type { MetricItem } from "../shared/metric-schema.js";
import type { MetricCatalogLoadResult } from "./metric-store.js";
import { isTelemetryConnectionId } from "./metric-telemetry.js";
import type { SourceMapState } from "./proxy/acl.js";

type Duty = { uid: string; policy: DutyPolicy };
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
  return matchesDuty(policy.duty_grants, uid, { ...metricTuple(action), object_key: item.domain + "/" + item.name });
}

// Only resolve a binding if the published source identity and its connection
// are both present. A source name on a different connection is never enough.
export function metadataRights({ policy, uid }: Duty, map: SourceMapState | null) {
  const keys = new Set<string>();
  if (map && !map.compileError) {
    for (const entry of map.forward.values()) {
      if (isTelemetryConnectionId(entry.connectionId)) continue;
      keys.add(JSON.stringify([entry.connectionId, entry.physicalTable]));
    }
  }
  return (connection?: string, source?: string, action: "list" | "read" = "read") =>
    !!connection && !!source && keys.has(JSON.stringify([connection, source])) &&
      matchesDuty(policy.duty_grants, uid, {
        capability_id: "source.metadata", action, view: "metric_binding", connection_id: connection, object_key: source
      });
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
