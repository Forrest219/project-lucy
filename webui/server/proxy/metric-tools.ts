import type { MetricBindingStatus, MetricItem } from "../../shared/metric-schema.js";
import { getMetricHealthMap, hasBrokenLinkIssue } from "../metric-checks.js";
import { loadMetricCatalog } from "../metric-store.js";
import { resolveProjectRoot } from "../project.js";
import type { EffectivePermissions } from "./acl.js";

export const METRIC_SEARCH_TOOL = "lucy_metric_search";
export const METRIC_READ_TOOL = "lucy_metric_read";
export const METRIC_SIDECAR_TOOLS = [METRIC_SEARCH_TOOL, METRIC_READ_TOOL] as const;

export const METRIC_NOT_FOUND_MESSAGE = "未找到可见的已认证指标";

/**
 * Feature Flag: `LUCY_METRICS_MCP_ENABLED` (default `0` / disabled).
 * Enabled only when explicitly set to `"1"` or `"true"` (case-insensitive).
 */
export function isMetricsMcpEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.LUCY_METRICS_MCP_ENABLED?.trim().toLowerCase();
  return raw === "1" || raw === "true";
}

/**
 * Returns true iff the Feature Flag is enabled AND `<contentRoot>/metrics/`
 * contains at least one `certified` metric.
 * Never throws: if `metrics/` is missing or unreadable, returns false so
 * v0.41 baseline `tools/list` is preserved with zero risk.
 */
export async function hasCertifiedMetricsForMcp(projectRootArg?: string): Promise<boolean> {
  if (!isMetricsMcpEnabled()) return false;
  try {
    const projectRoot = projectRootArg ?? (await resolveProjectRoot());
    const catalog = await loadMetricCatalog(projectRoot);
    return catalog.metrics.some((m) => m.governance.status === "certified");
  } catch {
    return false;
  }
}

export function lucyMetricSearchToolDescriptor(): Record<string, unknown> {
  return {
    name: METRIC_SEARCH_TOOL,
    description:
      "Search certified business metrics by name, synonym, domain, or business formula (read-only metadata discovery). Returns only metrics the caller is authorized to see.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Metric name, synonym, business term, or keyword (1-120 characters)."
        },
        domain: {
          type: "string",
          description: "Optional business domain filter (e.g. 'ecommerce', 'finance')."
        },
        limit: {
          type: "integer",
          description: "Optional max results to return (1-20, default 10)."
        }
      },
      required: ["query"]
    }
  };
}

export function lucyMetricReadToolDescriptor(): Record<string, unknown> {
  return {
    name: METRIC_READ_TOOL,
    description:
      "Read full definition, business formula, AI context, semantic binding, and verified queries of a single certified metric by ID (read-only metadata).",
    inputSchema: {
      type: "object",
      properties: {
        id: {
          type: "string",
          description: "Canonical metric ID (e.g. 'ecommerce.gmv')."
        }
      },
      required: ["id"]
    }
  };
}

function normalizeRef(value: string | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

function matchesSourceCandidate(
  candidate: {
    connectionId: string;
    schema?: string;
    sourceName?: string;
    table?: string;
    physicalTable?: string;
  },
  conn: string,
  src: string
): boolean {
  if (normalizeRef(candidate.connectionId) !== conn) return false;
  const sourceName = normalizeRef(candidate.sourceName);
  const physicalTable = normalizeRef(candidate.physicalTable);
  const table = normalizeRef(candidate.table);
  const schemaTable =
    candidate.schema && candidate.table
      ? `${normalizeRef(candidate.schema)}.${normalizeRef(candidate.table)}`
      : "";

  if (src === sourceName || src === physicalTable || (schemaTable && src === schemaTable)) {
    return true;
  }
  if (!src.includes(".") && table && src === table) {
    return true;
  }
  return false;
}

/**
 * Per-metric object ACL check reusing `EffectivePermissions` from `acl.ts`.
 * - `unbound` metrics (Spec 03 O1 Option A): visible to authenticated QA roles (text-only caliber).
 * - `partial` / `bound` metrics: caller MUST hold read permission on `(binding.connection, binding.source)`.
 * Fail-closed on any missing connection/source or unauthorized target.
 */
export function canAccessMetricWithPermissions(
  metric: MetricItem,
  permissions: EffectivePermissions
): boolean {
  if (metric.governance.status !== "certified") return false;

  if (metric.binding.status === "unbound") {
    return true;
  }

  const conn = normalizeRef(metric.binding.connection);
  const src = normalizeRef(metric.binding.source);
  if (!conn || !src) return false;

  const legacyConnectionAllowed = permissions.connections.length === 0 ||
    permissions.connections.includes("*") ||
    permissions.connections.some((candidate) => normalizeRef(candidate) === conn);
  // Legacy capabilities can include tables outside its separate connection
  // allowlist; preserve the data gate's connection restriction before tuples.
  if (permissions.legacyAllow && !legacyConnectionAllowed) return false;

  if (permissions.capabilities.some((cap) => matchesSourceCandidate(cap, conn, src))) {
    return true;
  }

  if (permissions.sources.some((s) => matchesSourceCandidate(s, conn, src))) {
    return true;
  }

  // Role grants are source tuples. Their connection/table union must never
  // manufacture a source that was not granted by any Role.
  if (!permissions.legacyAllow) return false;

  // Legacy direct-allow intentionally retains its existing allowlist semantics.
  // An empty connection list is unrestricted in authorizeAndRewrite as well.
  const tableAllowed =
    permissions.tables.includes("*") ||
    permissions.tables.some((t) => {
      const norm = normalizeRef(t);
      return norm === src || (!src.includes(".") && norm.endsWith(`.${src}`));
    });

  return legacyConnectionAllowed && tableAllowed;
}

function scoreMetricMatch(metric: MetricItem, normalizedQuery: string): number {
  const idNorm = metric.id.toLowerCase();
  const nameNorm = metric.name.toLowerCase();
  if (idNorm === normalizedQuery || nameNorm === normalizedQuery) {
    return 100;
  }

  const displayNorm = metric.display_name.toLowerCase();
  const synNorms = (metric.synonyms ?? []).map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (displayNorm === normalizedQuery || synNorms.some((s) => s === normalizedQuery)) {
    return 80;
  }

  if (
    displayNorm.includes(normalizedQuery) ||
    synNorms.some((s) => s.includes(normalizedQuery)) ||
    idNorm.includes(normalizedQuery) ||
    nameNorm.includes(normalizedQuery)
  ) {
    return 60;
  }

  const descNorm = metric.description.toLowerCase();
  const formulaNorm = (metric.business_formula ?? "").toLowerCase();
  if (descNorm.includes(normalizedQuery) || formulaNorm.includes(normalizedQuery)) {
    return 30;
  }

  return 0;
}

export type MetricSearchResultItem = {
  id: string;
  display_name: string;
  domain: string;
  synonyms: string[];
  description: string;
  business_formula?: string;
  bindingStatus: MetricBindingStatus;
  connection?: string;
  source?: string;
  measure_ref?: string;
  bindingHealth?: "broken_link";
};

export type MetricSearchToolResponse =
  | {
      ok: true;
      data: {
        items: MetricSearchResultItem[];
        totalMatched: number;
      };
    }
  | {
      ok: false;
      error: string;
      message: string;
    };

export async function executeMetricSearch(
  rawArgs: Record<string, unknown> | undefined,
  permissions: EffectivePermissions,
  options: { projectRoot?: string } = {}
): Promise<MetricSearchToolResponse> {
  const rawQuery = typeof rawArgs?.query === "string" ? rawArgs.query.trim() : "";
  if (!rawQuery || rawQuery.length > 120) {
    return {
      ok: false,
      error: "invalid_arguments",
      message: "query 必须为 1 到 120 个字符的非空字符串。"
    };
  }

  const domainFilter =
    typeof rawArgs?.domain === "string" ? rawArgs.domain.trim().toLowerCase() : "";
  const rawLimit = typeof rawArgs?.limit === "number" ? rawArgs.limit : 10;
  const limit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(20, Math.floor(rawLimit)))
    : 10;

  const projectRoot = options.projectRoot ?? (await resolveProjectRoot());
  const [catalog, healthMap] = await Promise.all([
    loadMetricCatalog(projectRoot),
    getMetricHealthMap(projectRoot)
  ]);

  const qNorm = rawQuery.toLowerCase();
  const scored: Array<{ metric: MetricItem; score: number }> = [];

  for (const metric of catalog.metrics) {
    if (metric.governance.status !== "certified") continue;
    if (domainFilter && metric.domain.toLowerCase() !== domainFilter) continue;
    if (!canAccessMetricWithPermissions(metric, permissions)) continue;

    const score = scoreMetricMatch(metric, qNorm);
    if (score <= 0) continue;
    scored.push({ metric, score });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const aBound = a.metric.binding.status === "bound" ? 1 : 0;
    const bBound = b.metric.binding.status === "bound" ? 1 : 0;
    if (bBound !== aBound) return bBound - aBound;
    return a.metric.id.localeCompare(b.metric.id);
  });

  const totalMatched = scored.length;
  const items: MetricSearchResultItem[] = scored.slice(0, limit).map(({ metric }) => {
    const isBoundLike = metric.binding.status !== "unbound";
    const broken = isBoundLike && hasBrokenLinkIssue(healthMap.get(metric.id));
    return {
      id: metric.id,
      display_name: metric.display_name,
      domain: metric.domain,
      synonyms: metric.synonyms ?? [],
      description: metric.description,
      ...(metric.business_formula ? { business_formula: metric.business_formula } : {}),
      bindingStatus: metric.binding.status,
      ...(isBoundLike && metric.binding.connection ? { connection: metric.binding.connection } : {}),
      ...(isBoundLike && metric.binding.source ? { source: metric.binding.source } : {}),
      ...(isBoundLike && metric.binding.measure_ref ? { measure_ref: metric.binding.measure_ref } : {}),
      ...(broken ? { bindingHealth: "broken_link" as const } : {})
    };
  });

  return {
    ok: true,
    data: {
      items,
      totalMatched
    }
  };
}

export type MetricReadToolResponse =
  | {
      ok: true;
      data: {
        id: string;
        name: string;
        display_name: string;
        domain: string;
        synonyms: string[];
        description: string;
        business_formula?: string;
        unit?: string;
        ai_context?: MetricItem["ai_context"];
        governance?: Pick<MetricItem["governance"], "status" | "owner">;
        binding?: MetricItem["binding"];
        verified_queries?: MetricItem["verified_queries"];
        bindingHealth?: "broken_link";
      };
    }
  | {
      ok: false;
      error: "metric_not_found" | "invalid_arguments";
      message: string;
    };

export async function executeMetricRead(
  rawArgs: Record<string, unknown> | undefined,
  permissions: EffectivePermissions,
  options: { projectRoot?: string } = {}
): Promise<MetricReadToolResponse> {
  const id = typeof rawArgs?.id === "string" ? rawArgs.id.trim() : "";
  if (!id) {
    return {
      ok: false,
      error: "invalid_arguments",
      message: "id 必须为非空字符串。"
    };
  }

  const projectRoot = options.projectRoot ?? (await resolveProjectRoot());
  const [catalog, healthMap] = await Promise.all([
    loadMetricCatalog(projectRoot),
    getMetricHealthMap(projectRoot)
  ]);

  const metric = catalog.metrics.find((m) => m.id === id);
  // Zero side-channel: non-existent, draft/deprecated, and unauthorized all return the exact same error.
  if (!metric || !canAccessMetricWithPermissions(metric, permissions)) {
    return {
      ok: false,
      error: "metric_not_found",
      message: METRIC_NOT_FOUND_MESSAGE
    };
  }

  const isBoundLike = metric.binding.status !== "unbound";
  const broken = isBoundLike && hasBrokenLinkIssue(healthMap.get(metric.id));

  const businessFields = {
    id: metric.id,
    name: metric.name,
    display_name: metric.display_name,
    domain: metric.domain,
    synonyms: metric.synonyms ?? [],
    description: metric.description,
    ...(metric.business_formula ? { business_formula: metric.business_formula } : {}),
    ...(metric.unit ? { unit: metric.unit } : {})
  };

  if (!isBoundLike) {
    // O1: a pure business dictionary is visible without a source grant. Use a
    // whitelist: residual binding/SQL, AI instructions and verified-query
    // implementation details are not authorized by that dictionary visibility.
    return {
      ok: true,
      data: {
        ...businessFields,
        governance: { status: metric.governance.status, owner: metric.governance.owner },
        ...(metric.verified_queries?.length
          ? { verified_queries: metric.verified_queries.map(({ question }) => ({ question })) }
          : {})
      }
    };
  }

  return {
    ok: true,
    data: {
      ...businessFields,
      ...(metric.ai_context ? { ai_context: metric.ai_context } : {}),
      binding: metric.binding,
      ...(metric.verified_queries && metric.verified_queries.length > 0
        ? { verified_queries: metric.verified_queries }
        : {}),
      ...(broken ? { bindingHealth: "broken_link" as const } : {})
    }
  };
}
