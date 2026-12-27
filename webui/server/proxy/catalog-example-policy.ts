/**
 * REQ-0331 / P1-C — authorization- and profile-aware catalog example guidance.
 *
 * Pure helpers used by `lucyCatalog` / `cachedLucyCatalog`. Examples never
 * mention a read-source tool the current identity cannot call, and the wire
 * name always follows the session tool profile (canonical `data_*` names or
 * the legacy `lucy_*` names).
 */
import { formatToolNameForSession, resolveToolOrAlias, type ToolProfile } from "../mcp/tool-registry.js";

export type CatalogExampleToolNames = {
  readToolName?: string;
  queryToolName?: string;
  catalogToolName?: string;
};

function canonicalToolName(name: string): string {
  return resolveToolOrAlias(name)?.entry.canonicalName ?? name;
}

export function catalogExampleToolNames(
  visibleTools: readonly string[],
  profile: ToolProfile
): CatalogExampleToolNames {
  // Preserve handler identity until display. Sibling handlers share a wire name.
  const visible = new Set(visibleTools);
  const has = (name: string) => visible.has(name) || visible.has(canonicalToolName(name));
  const display = (name: string) => formatToolNameForSession(name, profile);
  const catalogInternal = has("lucy_catalog")
    ? "lucy_catalog"
    : has("kx_catalog") ? "kx_catalog" : undefined;
  return {
    ...(has("lucy_read_source") ? { readToolName: display("lucy_read_source") } : {}),
    ...(has("lucy_query") ? { queryToolName: display("lucy_query") } : {}),
    ...(catalogInternal ? { catalogToolName: display(catalogInternal) } : {})
  };
}

export function formatReadSourceGuide(
  source: { connectionId: string; sourceName: string },
  readToolName: string
): string {
  return `Call ${readToolName} with ${JSON.stringify({ connectionId: source.connectionId, sourceName: source.sourceName })} before choosing fields.`;
}

export function formatCatalogSafeGuide(tools: CatalogExampleToolNames): string | null {
  if (tools.queryToolName && tools.catalogToolName) {
    return `Use ${tools.catalogToolName} to review the visible sources, then call ${tools.queryToolName} with an explicit connectionId and sourceName from the visible catalog.`;
  }
  if (tools.queryToolName) {
    return `Call ${tools.queryToolName} with an explicit connectionId and sourceName from the visible sources.`;
  }
  if (tools.catalogToolName) {
    return `Use ${tools.catalogToolName} to review the visible sources before querying.`;
  }
  return null;
}

export function buildCatalogQueryExample(input: {
  connectionId: string;
  sourceName: string;
  measure: string;
  dimension?: string;
  queryToolName: string;
}): string[] {
  const example: Record<string, unknown> = {
    connectionId: input.connectionId,
    measures: [`${input.sourceName}.${input.measure}`],
    limit: 20
  };
  if (input.dimension) example.dimensions = [{ field: `${input.sourceName}.${input.dimension}` }];
  return [
    `For questions about ${input.sourceName}, call ${input.queryToolName} with exactly this shape: ${JSON.stringify(example)}.`,
    "Do not rewrite semantic keys to short names; ACL requires explicit source-qualified keys."
  ];
}
