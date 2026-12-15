export const queryKeys = {
  project: ["project"] as const,
  sources: ["sources"] as const,
  source: (conn: string, schema: string, table: string) => ["sources", conn, schema, table] as const,
  sourceVersions: (conn: string, schema: string, table: string) =>
    ["sources", conn, schema, table, "versions"] as const,
  sourceVersion: (conn: string, schema: string, table: string, versionId: string) =>
    ["sources", conn, schema, table, "versions", versionId] as const,
  diff: ["diff"] as const,
  /**
   * REQ-0150 — the overview's light pending summary. Nested under `diff` so
   * the existing `invalidateQueries({ queryKey: queryKeys.diff })` calls
   * (publish confirm, wiki writes) still refresh the overview count.
   */
  diffSummary: ["diff", "summary"] as const,
  helpHandbook: ["help", "handbook"] as const,
  helpNav: ["help", "nav"] as const,
  helpPage: (pageId: string) => ["help", "page", pageId] as const,
  helpSearch: (q: string) => ["help", "search", q] as const,
  wiki: ["wiki"] as const,
  wikiPage: (key: string) => ["wiki", key] as const,
  wikiVersions: (key: string) => ["wiki", "versions", key] as const,
  /**
   * Spec 193 §6.2 — the full per-document authorization summary (Role channel
   * effects + affected Agent ids). The aggregate list keeps using
   * `queryKeys.wiki`; POST previews are mutations and get no cache key.
   */
  wikiAccess: (key: string) => ["wiki", "access", key] as const,
  /** Spec 193 §7.4 — a durable bulk authorization result, queryable by operation id. */
  wikiBatchAccess: (operationId: string) => ["wiki", "access", "batch", operationId] as const,
  joinCandidates: ["joins", "candidates"] as const,
  connections: ["connections"] as const,
  connectionTables: (connId: string) => ["connections", connId, "tables"] as const,
  connectionLiveSchemas: (connId: string) => ["connections", connId, "live-schemas"] as const,
  /** Spec 190: Schema-level live table list (`GET .../live-tables`). */
  connectionLiveTables: (connId: string, schema: string) =>
    ["connections", connId, "live-tables", schema] as const,
  /** Spec 190: continuous discovery status (`GET .../discovery`). */
  connectionDiscovery: (connId: string) => ["connections", connId, "discovery"] as const,
  /** Spec 190: reconciliation state and change events (`GET .../table-diff`). */
  connectionTableDiff: (connId: string) => ["connections", connId, "table-diff"] as const,
  /** Spec 108: per-connection connectivity probe (`POST .../test`). */
  connectionHealth: (connId: string) => ["connections", connId, "health"] as const,
  mcpRuntime: ["admin", "mcp-runtime"] as const,
  /** Agent list (dynamic stats; staleTime 0). Spec 174: one key for every consumer / invalidation. */
  adminAgents: ["admin", "agents"] as const,
  // M13 Ingest sidecar (`.ktx-ui/ingest-runs.json`) — kept for the deprecated
  // `/api/connections/:connId/ingest` alias. New UI surfaces should not use it.
  ingestRuns: ["connections", "ingest-runs"] as const,
  // M14 static catalog reload sidecar (`.ktx-ui/catalog-reloads.json`).
  catalogReloads: ["catalog", "reloads"] as const,
  // M17 controlled YAML asset upload history (`.ktx-ui/catalog-asset-uploads.json`).
  catalogAssetUploads: ["catalog", "asset-uploads"] as const,
  catalogSchemaManifest: (connId: string, schema: string) =>
    ["catalog", "schema-manifest", connId, schema] as const,
  // M19 self-service publish and sanitized export.
  semanticAssetReleases: ["semantic-assets", "releases"] as const,
  /**
   * Spec 20261030 §6 — the workbench's "最近发布" summary is a DIFFERENT query
   * from the full history page: it filters the maintenance runs on the server
   * and takes only the newest five business batches. The filter is part of the
   * cache key, so a filtered summary can never serve an unfiltered result.
   * It stays under `semanticAssetReleases`, so one invalidation clears both.
   */
  semanticAssetRecentReleases: (businessChangesOnly: boolean) =>
    ["semantic-assets", "releases", "recent", { businessChangesOnly }] as const,
  semanticAssetRelease: (releaseId: string) =>
    ["semantic-assets", "releases", releaseId] as const,
  /** REQ-0212 · workbench effective-progress zone (always guidanceVersion=2). */
  detailPublicationGuidance: ["semantic-assets", "publish-authority", "guidance", 2] as const,
  // Spec 144 read-only 业务 Skill assets (`GET /api/skills`).
  skills: ["skills"] as const,
  skill: (domain: string, name: string) => ["skills", domain, name] as const,
  // M36 Data Agent Ops Platform. The Onboarding page aggregates multiple
  // existing endpoints; we keep a dedicated cache key so the dashboard
  // sections can be invalidated independently from per-module queries.
  opsDashboard: ["ops", "dashboard"] as const
};
