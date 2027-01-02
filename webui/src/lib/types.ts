import type { TraceCallSummaryBlock } from "./audit-inquiry-trace-contract";

export type CompletionStatus = "not_started" | "partial" | "done" | "validation_failed";

export type AuthoredText = {
  db?: string;
  ai?: string;
  human?: string;
};

export type Column = {
  name: string;
  type: "string" | "number" | "time" | "boolean";
  pk?: boolean;
  nullable?: boolean;
  descriptions: AuthoredText;
};

export type Join = {
  to: string;
  on: string;
  relationship: "many_to_one" | "one_to_many" | "one_to_one";
  alias?: string;
  source?: "formal" | "manual" | "candidate";
};

export type Measure = {
  name: string;
  expr: string;
  filter?: string;
  description?: string;
};

export type Segment = {
  name: string;
  expr: string;
  description?: string;
};

export type TableModel = {
  conn: string;
  schema: string;
  table: string;
  qualifiedName?: string;
  filePath: string;
  descriptions: AuthoredText;
  grain?: string[];
  columns: Column[];
  measures?: Measure[];
  segments?: Segment[];
  joins?: Join[];
  unknownKeys?: string[];
};

export type SourceSummary = {
  conn: string;
  schema: string;
  table: string;
  /** Physical `schema.table` used to match `ktx.yaml` `enabled_tables`. */
  qualifiedName: string;
  filePath: string;
  columnCount: number;
  columnNames: string[];
  hasTableDesc: boolean;
  hasGrain: boolean;
  measureCount: number;
  joinCount: number;
  wikiRefCount: number;
  completion: CompletionStatus;
  mtime: string;
  /**
   * Whether this table appears in the connection's `enabled_tables`.
   * Semantic coverage / Catalog default scope use this flag (Spec 104).
   */
  enabled: boolean;
  /**
   * Number of enabled Agents whose effective permissions include this source.
   * See `webui/server/semantic-layer.ts` for the matching rule.
   */
  authorizedAgentCount: number;
  /**
   * Latest mtime between the Schema Manifest and the table's semantic overlay
   * YAML (when present). ISO 8601.
   */
  semanticUpdatedAt: string;
  semanticUpdatedAtSource: "manifest" | "overlay";
};

export type ManifestSchemaSummary = {
  conn: string;
  schema: string;
  filePath: string;
  tableCount: number;
  mtime: string;
};

export type ConnectionInfo = {
  id: string;
  origin?: "hive" | "ktx";
  driver?: string;
  engine?: string;
  wireProtocol?: "mysql" | "postgres" | "sqlserver" | "oracle" | "clickhouse" | "duckdb" | "native" | "unknown";
  r1Target?: boolean;
  readOnlyExpected?: boolean;
  encrypt?: boolean;
  trustServerCertificate?: boolean;
  ssl?: boolean;
  passwordSource?: "file" | "inline" | "env";
  host?: string;
  port?: string;
  database?: string;
  schemas: string[];
  enabledTables: string[];
  transport?: "tcp" | "http";
  authKind?: string;
  partitionSummary?: { partitioned: number; unpartitioned: number; unknown: number };
};

// ─── MCP Public Endpoint Runtime (M18) ────────────────────────────────────────
//
// Mirrors the backend `McpEndpointInfo`. Frontend pages must read the
// endpoint from the `mcpEndpoint` field returned by `GET /api/project` and
// must not infer the endpoint from `window.location`, `Host`, or other
// browser-derived signals. The runtime state is set by the backend from
// `LUCY_PUBLIC_MCP_URL` (or the local development fallback).

export type McpEndpointStatus = "configured" | "fallback" | "invalid";

export type McpEndpointDiagnosticCode =
  | "MISSING_PUBLIC_MCP_URL"
  | "INVALID_PUBLIC_MCP_URL"
  | "UNSUPPORTED_PUBLIC_MCP_PROTOCOL"
  | "MCP_PATH_RECOMMENDED";

export type McpEndpointDiagnostic = {
  code: McpEndpointDiagnosticCode;
  message: string;
};

export type McpEndpointInfo = {
  url: string | null;
  status: McpEndpointStatus;
  source: "env" | "fallback";
  configured: boolean;
  diagnostics: McpEndpointDiagnostic[];
};

export type ProjectInfo = {
  root: string;
  connections: ConnectionInfo[];
  ktxAvailable: boolean;
  mcpEndpoint: McpEndpointInfo;
};

export type ConnectionsResponse = {
  connections: ConnectionInfo[];
};

export type ConnectionTablesResponse = {
  tables: string[];
  /** 逻辑名 → Manifest `table:` 物理名。保存启用表时以物理名为准。 */
  physicalNames?: Record<string, string>;
};

export type IngestResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

export type ConnectionTestResult = {
  status: "ok" | "error";
  latencyMs?: number;
  detail?: string;
  reason?: string;
  command: string;
  args: string[];
  exitCode: number | null;
  stdout: string;
  stderr: string;
};

export type AddSchemaPreview = {
  diff: string;
  proposedYaml: string;
  oldSchemas: string[];
  newSchemas: string[];
};

export type AddSchemaResult = {
  written: true;
  auditId?: number;
  oldSchemas: string[];
  newSchemas: string[];
};

/** Optional pre-create connectivity probe; never writes the real project. */
export type ProbeConnectionResult = {
  status: "ok" | "error";
  latencyMs?: number;
  message: string;
};

/** Spec 124: dryRun preview for POST /api/connections. */
export type CreateConnectionPreview = {
  diff: string;
  proposedYaml: string;
  secretRelPath: string;
  connection: ConnectionInfo;
};

/** Spec 124: committed create result. */
export type CreateConnectionResult = {
  written: true;
  auditId?: number;
  secretRelPath: string;
  connection: ConnectionInfo;
  test: {
    status: "ok" | "error";
    message?: string;
    durationMs?: number;
  };
  /** Spec 191 / connection-create plan: three-layer ack after write. */
  policyRuntimeAck?: boolean;
  /** Spec 14 §0.3 / P1-64 D9 — Policy ack alias; UI success requires === true. */
  runtimeAck?: boolean;
  /** P1-64 D9 — Policy degrade / Source Map issues from commitEffectivePolicy. */
  policyRuntimeIssues?: Array<{ agentId?: string; reason?: string }>;
  catalogRuntimeAck?: boolean;
  executionRuntimeAck?: boolean;
  executionRuntimeStatus?: ExecutionRuntimeStatus;
  executionDecisionReason?: string;
  executionRuntimeError?: string;
  executionRuntimePending?: boolean;
};

export type RemoveSchemaImpact = {
  hasManifest: boolean;
  manifestPath: string | null;
  overlayPaths: string[];
  wikiRefCount: number;
  wikiSamplePaths: string[];
};

export type RemoveSchemaPreview = {
  diff: string;
  proposedYaml: string;
  oldSchemas: string[];
  newSchemas: string[];
  removedEnabledTables: string[];
  impact: RemoveSchemaImpact;
};

export type RemoveSchemaResult = {
  written: true;
  auditId?: number;
  oldSchemas: string[];
  newSchemas: string[];
  removedEnabledTables: string[];
  deletedFiles: string[];
};

/** Spec 179: one remaining reference that can block connection deletion. */
export type ConnectionDeleteBlockerKind =
  | "role_connection"
  | "role_selector"
  | "identity"
  | "wiki"
  | "semantic_asset";

export type ConnectionDeleteBlocker = {
  kind: ConnectionDeleteBlockerKind;
  id: string;
};

/** Spec 127 + Spec 179: dryRun preview for POST /api/connections/:connId/remove. */
export type DeleteConnectionImpact = {
  canDeleteSecret: boolean;
  secretRelPath: string | null;
  yamlAssetPaths: string[];
  aclRoleIds: string[];
  wikiRefCount: number;
  wikiSamplePaths: string[];
  /** Spec 179. Absent only on previews from before the guard. */
  blockers?: ConnectionDeleteBlocker[];
  blocked?: boolean;
};

export type DeleteConnectionPreview = {
  diff: string;
  proposedYaml: string;
  connectionId: string;
  schemas: string[];
  enabledTables: string[];
  /** Spec 179. Mirrors `impact.blocked` when the server sends it. */
  blocked?: boolean;
  impact: DeleteConnectionImpact;
};

export type DeleteConnectionResult = {
  written: true;
  auditId?: number;
  connectionId: string;
  deletedFiles: string[];
};

/** Spec 107: one schema row from live DB catalog discovery. */
export type LiveSchemaSummary = {
  schema: string;
  tableCount: number;
};

/** Spec 107: GET /api/connections/:connId/live-schemas payload. */
export type LiveSchemasResponse = {
  status: "ok" | "error";
  connectionId: string;
  schemas: LiveSchemaSummary[];
  fetchedAt: string;
  cached: boolean;
  latencyMs?: number;
  reason?: string;
  wireProtocol?: "mysql" | "postgres" | "sqlserver" | "oracle" | "clickhouse" | "duckdb" | "unknown";
};

/** REQ-0293 D1 — Closed object type union; UNKNOWN never folds into BASE TABLE. */
export type LiveObjectType = "BASE TABLE" | "VIEW" | "MATERIALIZED VIEW" | "UNKNOWN";

export type ObjectTypeEvidence = {
  source: "catalog" | "ddl" | "runtime_probe" | "unknown";
  confidence: "high" | "low";
  observedAt: string;
  detail?: string;
};

/** Spec 190 §7.1 / REQ-0293 — one entry of the Schema-level live table list. */
export type LiveTableEntry = {
  table: string;
  tableType: LiveObjectType;
  columnCount: number;
  tableComment?: string;
  objectTypeEvidence?: ObjectTypeEvidence;
};

/** Spec 190 §7.1 — GET /api/connections/:connId/live-tables payload. */
export type LiveTablesResponse = {
  status: "ok" | "error";
  connectionId: string;
  schema: string;
  tables: LiveTableEntry[];
  fetchedAt: string;
  cached: boolean;
  latencyMs?: number;
  reason?: string;
  wireProtocol: "mysql" | "postgres" | "sqlserver" | "clickhouse" | "duckdb" | "unknown";
};

/** Spec 190 §7.5 — GET /api/connections/:connId/discovery payload. */
export type DiscoveryStatusResponse = {
  connectionId: string;
  enabled: boolean;
  intervalMs: number;
  generation: number;
  status: "ok" | "partial" | "error" | "paused" | "never_run";
  lastAttemptAt: string | null;
  lastCompletedAt: string | null;
  /** Reason of the connection-level aggregate (added for the paused notice). */
  lastReason?: string | null;
  schemas: Array<{
    schema: string;
    status: "ok" | "error" | "paused";
    lastAttemptAt: string;
    lastCompletedAt: string | null;
    lastReason: string | null;
    consecutiveFailures: number;
    nextAttemptAt: string | null;
  }>;
  diffCount: { added: number; missing: number; columnCountChanged: number };
};

/** Spec 190 §7.3 / REQ-0293 — GET /api/connections/:connId/table-diff payload. */
export type TableDiffResponse = {
  connectionId: string;
  generation: number;
  computedAt: string;
  schemas: Array<{
    schema: string;
    reconciliation: {
      discoveredInLibrary: string[];
      missingInManifest: string[];
      missingInEnabled: string[];
      notInLibrary: string[];
      unknownObjects?: Array<{ table: string; reason: string }>;
      objectStates?: Record<string, { state: "exists" | "missing" | "unknown"; reason?: string }>;
    };
    listDiff: {
      added: string[];
      missing: string[];
      columnCountChanged: Array<{ table: string; before: number; after: number }>;
      unknown?: string[];
    };
    snapshotAt: string | null;
  }>;
  events?: Array<{
    connectionId: string;
    schema: string;
    generation: number;
    at: string;
    kind: "added" | "missing" | "column_count_changed";
    tables: string[];
    provider: "ktx_sql" | "ktx_scan";
  }>;
  eventCount: number;
};

/** Spec 174 §3.3 — display snapshot metadata; counts are unknown unless state is ok. */
export type SourcesDisplayMeta = {
  snapshotVersion: string;
  generatedAt: string;
  authorizedCountsState: "ok" | "partial" | "unavailable";
  runtimeConsistency: "matched" | "unconfirmed";
};

export type SourcesResponse = {
  tables: SourceSummary[];
  manifestSchemas?: ManifestSchemaSummary[];
  meta?: SourcesDisplayMeta;
};

export type SourceDetail = {
  model: TableModel;
  rawYaml: string;
  completion: CompletionStatus;
};

export type TablePatch = {
  tableDescription?: string;
  grain?: string[];
  measures?: Measure[];
  segments?: Segment[];
  joins?: Join[];
  columns?: Array<{
    name: string;
    description?: string;
  }>;
};

import type {
  CapacityAssessment,
  MultiYamlCapacityAssessment
} from "../../shared/context-capacity";

export type SourcePreview = {
  diff: string;
  proposedYaml: string;
  files: Array<{
    filePath: string;
    diff: string;
    proposedYaml: string;
  }>;
  capacity?: CapacityAssessment | MultiYamlCapacityAssessment;
};

export type ValidationResult = {
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  issues?: Array<{ message: string }>;
};

export type ChangedFile = {
  filePath: string;
  status: string;
  diff: string;
};

export type SourceSaveResponse = {
  /** P1-89 D1 — 诚实化：零写入时为 false（旧版恒为 true 属假成功）。 */
  written: boolean;
  /** P1-89 D7 — true 表示本次保存零写入（无实际变更），未落任何文件。 */
  noChanges?: boolean;
  /** P1-89 D4 — 本请求实际写入的仓库相对路径列表（与 changedFiles 的工作树脏文件列表区分）。 */
  writtenFiles?: string[];
  validation: ValidationResult;
  changedFiles: ChangedFile[];
  version?: TableYamlVersionSummary | null;
};

export type TableYamlVersionOperation = "save" | "import" | "restore";

export type TableYamlVersionSummary = {
  versionId: string;
  key: string;
  createdAt: string;
  operation: TableYamlVersionOperation;
  contentHash: string;
  sourceFileName?: string;
  restoredFromVersionId?: string;
  affectedFiles: string[];
};

export type TableYamlVersionDetail = TableYamlVersionSummary & {
  rawYaml: string;
  diffFromCurrent: string;
};

export type TableYamlVersionListResponse = {
  key: string;
  retentionLimit: number;
  versions: TableYamlVersionSummary[];
};

export type TableYamlVersionRestoreResult = {
  key: string;
  restoredFromVersionId: string;
  rawYaml: string;
  diff: string;
};

/**
 * REQ-0150 — light pending summary for the /overview "待处理事项" region.
 * Count + digest only; never carries per-file `diff` bodies. The publish
 * workbench keeps using the full `ChangedFilesResponse` from `/api/diff`.
 */
export type PendingSummaryResponse = {
  pendingFileCount: number;
  pendingDigest: string;
  /**
   * False when the scan was truncated / had read failures or the baseline
   * needs verification — the count is then NOT trustworthy and the client
   * must refuse to show a fabricated zero.
   */
  complete: boolean;
  baselineState: PublishBaselineState;
};

export type ChangedFilesResponse = {
  files: ChangedFile[];
  /** Semantic YAML present only in the ktx mirror (Spec 180). Empty when there is no separate mirror. */
  mirrorOnlySemanticFiles?: string[];
  mirrorDriftTruncated?: boolean;
  /**
   * Spec `lucy-20261030-publish-workbench-three-column-spec.md` §6 — the
   * version of the content snapshot this list was derived from. The list, the
   * validation, the confirmation and the submission all reference it.
   */
  pendingDigest?: string;
  /** Whether the proven-consumed baseline is usable, absent, or needs a check. */
  baselineState?: PublishBaselineState;
  /** The monotonic baseline generation this snapshot was taken against. */
  baselineGeneration?: number;
  /** The server-computed impact of this batch — never re-derived in the browser. */
  impact?: PublishImpact;
  /** REQ-030-025 O3 — real Eval domain ids mapped on the server (never raw table names). */
  evalDomains?: string[];
};

/**
 * Spec `lucy-20261030-publish-workbench-three-column-spec.md` §5.1.
 *
 * - `ready`: a proven baseline exists and the pending range is trustworthy.
 * - `uninitialized`: there is no baseline yet. The current content is pending
 *   as a FIRST VERIFICATION — never as "already published".
 * - `needs_verification`: the baseline is damaged or bound to another content
 *   root. The range cannot be submitted until it is resolved.
 */
export type PublishBaselineState = "ready" | "uninitialized" | "needs_verification";

export type PublishImpactReasonKind =
  | "overlay_change"
  | "manifest_table_change"
  | "first_verification";

/** How the table entered this batch — not a business motive, not a modifier's intent. */
export type PublishImpactSource = "staged_candidate" | "pending_disk_change";

export type PublishImpactReason = {
  kind: PublishImpactReasonKind;
  /** Evidence-supported reason for including this table. */
  summary: string;
  source: PublishImpactSource;
  /** The logical, content-root relative path the reason comes from. */
  filePath: string;
  /** A server-constrained reference into the SAME snapshot. */
  evidenceRef: string;
};

export type PublishImpactTable = {
  identity: SemanticTableIdentity;
  reasons: PublishImpactReason[];
};

export type PublishImpactWikiChange = {
  filePath: string;
  title?: string;
  changeType: string;
};

export type PublishImpactSchemaChange = {
  connectionId: string;
  schema: string;
  evidenceRef: string;
};

export type PublishImpactRelatedScope = {
  identity: SemanticTableIdentity;
  relationKind: string;
  evidenceRef: string;
};

export type PublishImpactOtherChange = {
  filePath: string;
  changeType: string;
};

export type PublishImpactUnresolved = {
  filePath: string;
  reason: string;
  /** True when the missing evidence makes the synced range unknowable. */
  blocking: boolean;
};

export type PublishImpact = {
  pendingDigest: string;
  planDigest?: string;
  /** False when the synced range could not be fully resolved. */
  complete: boolean;
  counts: { files: number; tables: number; manifests: number; wikiPages: number };
  tables: PublishImpactTable[];
  wikiChanges: PublishImpactWikiChange[];
  schemaChanges: PublishImpactSchemaChange[];
  relatedScope: PublishImpactRelatedScope[];
  otherChanges: PublishImpactOtherChange[];
  unresolved: PublishImpactUnresolved[];
};

export type PublishEvidenceResponse = {
  kind: "diff" | "snapshot" | "baseline";
  logicalPath: string;
  content: string;
};

export type ValidateChangedResponse = {
  results: Array<{
    conn: string;
    schema: string;
    table: string;
    validation: ValidationResult;
  }>;
  /** The content version this validation was derived from. */
  pendingDigest?: string;
  baselineState?: PublishBaselineState;
};

export type WikiFrontmatter = {
  summary?: string;
  tags?: string[];
  sl_refs?: string[];
  refs?: string[];
  usage_mode?: string;
  /** Object ACL (Spec §4.1): the only Wiki authorization field. Absent / [] means no one. */
  allowed_roles?: string[];
};

export type WikiAclState =
  | { state: "missing" }
  | { state: "empty" }
  | { state: "all" }
  | { state: "roles"; roles: string[] }
  | { state: "corrupt"; detail: string };

/**
 * Spec 193 §4.3 — the direction of an authorization change, computed on the
 * normalized runtime set (not on YAML text or Role order).
 */
export type WikiAccessDirection = "narrow" | "widen" | "neutral";

/**
 * Spec 193 §4.2 — one declared Role's channel effect.
 *
 * `known=false` means the Role id does not exist any more: it matches no Agent
 * and is never remapped to a newly created same-name Role.
 */
export type WikiAccessRoleEffect = {
  role_id: string;
  known: boolean;
  /** The Role grants `wiki_search`. */
  discover_enabled: boolean;
  /** The Role grants `wiki_read`. */
  read_enabled: boolean;
  /** Enabled Agents that actually bind this formal Role. */
  assigned_agent_count: number;
  assigned_agent_ids: string[];
};

/** Spec 193 §6.2 — a pending / unresolved widening blocks every write on that key. */
export type WikiAccessPendingChange = {
  operation_id: string;
  state: "pending" | "needs_review";
};

/**
 * Spec 193 §10.1 — the per-document authorization summary.
 *
 * `declared_role_count` is `null` for `all` / `corrupt`, `0` for
 * `missing` / `empty`, and the declared Role count for `roles`.
 */
export type WikiAccessSummary = {
  key: string;
  file_version: string;
  acl: WikiAclState;
  declared_role_count: number | null;
  role_effects: WikiAccessRoleEffect[];
  declared_without_discover: number;
  declared_without_read: number;
  role_channel_version: string;
  pending_change?: WikiAccessPendingChange;
};

/**
 * Spec 193 §6.1 — the aggregate list entry. The list never embeds the body,
 * the full Agent id list or the per-Role effect detail.
 */
export type WikiAccessListEntry = {
  file_version: string;
  acl: WikiAclState;
  declared_role_count: number | null;
  declared_without_discover: number;
  declared_without_read: number;
  pending_change?: WikiAccessPendingChange;
};

/** Spec 193 §5.4 — the explicit upload authorization selection. */
export type WikiUploadAccessSelection =
  | { mode: "preserve_current" }
  | { mode: "use_uploaded" }
  | { mode: "set"; allowed_roles: string[] };

/** Spec 193 §7.2 — the two supported bulk authorization actions. */
export type WikiBatchAccessAction =
  | { mode: "add"; role_ids: string[] }
  | { mode: "replace"; allowed_roles: string[] };

/** Spec 193 §7.3 — one item of a bulk authorization plan. */
export type WikiBatchAccessPlanItem = {
  key: string;
  title?: string;
  file_version: string;
  current_acl: WikiAclState;
  next_acl: WikiAclState;
  direction: WikiAccessDirection;
  noop: boolean;
  issues: WikiAccessIssue[];
};

/** Spec 193 §7.3 — a per-document problem found while planning. */
export type WikiAccessIssue = {
  code: string;
  message: string;
  blocking: boolean;
};

/** Spec 193 §7.3 — the bulk plan summary. */
export type WikiBatchAccessPlanSummary = {
  total: number;
  widening: number;
  narrowing: number;
  unchanged: number;
  corrupt: number;
  missing_channel: number;
  affected_agent_count: number;
  blocking: number;
};

/** Spec 193 §7.3 — the bulk authorization preview. */
export type WikiBatchAccessPlan = {
  operation_id: string;
  plan_digest: string;
  action: WikiBatchAccessAction;
  role_channel_version: string;
  items: WikiBatchAccessPlanItem[];
  summary: WikiBatchAccessPlanSummary;
  blocking: boolean;
};

/** Spec 193 §7.4 — the per-document result of a bulk authorization run. */
export type WikiBatchItemStatus =
  | "pending"
  | "applied"
  | "noop"
  | "conflict"
  | "failed"
  | "not_run"
  | "needs_review";

/** Spec 193 §7.4 — one per-document result row. */
export type WikiBatchAccessResultItem = {
  key: string;
  title?: string;
  status: WikiBatchItemStatus;
  file_version?: string;
  current_acl?: WikiAclState;
  next_acl?: WikiAclState;
  direction?: WikiAccessDirection;
  error_code?: string;
  error_message?: string;
};

/** Spec 193 §7.4 — the durable bulk authorization result. */
export type WikiBatchAccessResult = {
  operation_id: string;
  plan_digest: string;
  action: WikiBatchAccessAction;
  role_channel_version: string;
  status: "pending" | "completed" | "failed";
  items: WikiBatchAccessResultItem[];
  summary: WikiBatchAccessPlanSummary;
  created_at: string;
  updated_at: string;
};

/** Spec 193 §6.2 — the request body of the single-document access preview. */
export type WikiAccessPreviewRequest = {
  allowed_roles: string[];
  expected_version: string;
};

/** Spec 193 §6.2 — the request body of the single-document access save. */
export type WikiAccessSaveRequest = {
  allowed_roles: string[];
  expected_version: string;
  preview_digest: string;
};

/** Spec 193 §6.2 — the single-document access preview response. */
export type WikiAccessPreview = {
  key: string;
  file_version: string;
  current_acl: WikiAclState;
  next_acl: WikiAclState;
  direction: WikiAccessDirection;
  noop: boolean;
  role_effects: WikiAccessRoleEffect[];
  declared_role_count: number | null;
  declared_without_discover: number;
  declared_without_read: number;
  role_channel_version: string;
  preview_digest: string;
};

/** Spec 193 §6.2 — the single-document access save response. */
export type WikiAccessSaveResult = {
  status: "applied" | "noop";
  key: string;
  file_version: string;
  acl: WikiAclState;
  direction: WikiAccessDirection;
  role_effects: WikiAccessRoleEffect[];
  role_channel_version: string;
};

/** Spec 193 §5.4 — the upload commit request body. */
export type WikiUploadCommitRequest = {
  key: string;
  /** The ORIGINAL selected file text. The preflight's proposed markdown is never the source. */
  markdown: string;
  mode: WikiUploadMode;
  sourceFileName?: string;
  access: WikiUploadAccessSelection;
  confirmed_empty?: boolean;
  confirmed_all?: boolean;
  expected_version?: string;
  preview_digest: string;
};

/** Spec 193 §7.3 — the bulk preview request body. */
export type WikiBatchAccessPreviewRequest = {
  items: Array<{ key: string; expected_version: string }>;
  action: WikiBatchAccessAction;
};

/** Spec 193 §7.4 — the bulk commit request body. */
export type WikiBatchAccessCommitRequest = {
  operation_id: string;
  plan_digest: string;
  idempotency_key: string;
  items: Array<{ key: string; expected_version: string }>;
  action: WikiBatchAccessAction;
  confirmed_empty?: boolean;
  confirmed_all?: boolean;
};

export type WikiSummary = {
  key: string;
  summary?: string;
  tags: string[];
  slRefs: string[];
  /** Spec 193 §6.1 — authorization status for this row, from one aggregate response. */
  access: WikiAccessListEntry;
  /** Present for Agent visibility notice helpers that read the ACL state directly. */
  acl?: WikiAclState;
};

export type WikiDirectorySummary = {
  path: string;
  name: string;
  documentCount: number;
  explicit: boolean;
  empty: boolean;
  createdAt?: string;
  updatedAt?: string;
};

export type WikiDirectoryCreateInput = {
  path?: string;
  parent?: string;
  name?: string;
};

export type WikiDirectoryCreateResult = {
  directory: WikiDirectorySummary;
  created: boolean;
  filePath: string;
};

export type WikiDirectoryDeleteResult = {
  path: string;
  deleted: boolean;
  filePath: string;
};

export type WikiDocumentDeleteResult = {
  key: string;
  deleted: boolean;
  filePath: string;
};

export type WikiDirectoryRenameInput = {
  sourcePath: string;
  newName: string;
};

export type WikiDirectoryRenamePreview = {
  sourcePath: string;
  targetPath: string;
  newName: string;
  documentCount: number;
  directoryCount: number;
  documents: Array<{ sourceKey: string; targetKey: string }>;
  directories: Array<{ sourcePath: string; targetPath: string }>;
  conflicts: string[];
  warnings: string[];
};

export type WikiDirectoryRenameResult = {
  sourcePath: string;
  targetPath: string;
  renamedDocuments: number;
  renamedDirectories: number;
  writtenFiles: string[];
};

export type WikiMoveInput = {
  targetDirectory: string;
  overwrite?: boolean;
};

export type WikiListResponse = {
  pages: WikiSummary[];
  directories?: WikiDirectorySummary[];
  /** Spec 193 §6.1 — the global Role / channel / Agent binding version behind the list. */
  role_channel_version?: string;
};

export type WikiPage = {
  key: string;
  frontmatter: WikiFrontmatter;
  content: string;
  rawMarkdown: string;
  /** Send back as `expected_version` when saving (428 if missing, 409 if stale). */
  file_version: string;
  acl: WikiAclState;
};

export type WikiPreview = {
  key: string;
  filePath: string;
  /** `file_version` currently stored for the page, or `null` when it does not exist yet. */
  currentFileVersion?: string | null;
  diff: string;
  proposedMarkdown: string;
  capacity?: CapacityAssessment;
};

export type WikiUploadMode = "create" | "replace";

/**
 * Spec 193 §5.4 — the authorization facts the upload preflight reports.
 *
 * `current_acl` is `null` when the target does not exist yet; `uploaded_acl`
 * is the declaration inside the uploaded file.
 */
export type WikiUploadAccessPreview = {
  current_acl: WikiAclState | null;
  uploaded_acl: WikiAclState;
  /** The authorization that will be written when the current selection commits. */
  final_acl: WikiAclState;
  /** The selection the server suggests for the current target state. */
  suggested_selection: WikiUploadAccessSelection;
  direction: WikiAccessDirection;
  role_effects: WikiAccessRoleEffect[];
  declared_role_count: number | null;
  declared_without_discover: number;
  declared_without_read: number;
  role_channel_version: string;
  /** Binding digest of target key + mode + content hash + version + selection + role version. */
  preview_digest: string;
  /** Blocking problems — a commit is refused while any of them is present. */
  issues: WikiAccessIssue[];
};

export type WikiUploadPreview = WikiPreview & {
  exists: boolean;
  mode: WikiUploadMode;
  /** Local filename the user picked in the browser (basename only). */
  sourceFileName: string;
  /** Wiki key after applying the user's chosen target directory. */
  targetKey: string;
  /** Title currently persisted for the target document, or `null` when creating. */
  existingTitle: string | null;
  /** Title that will be written after the upload commits. */
  targetTitle: string;
  /** Legacy alias for `targetTitle` kept for downstream compatibility. */
  title: string;
  slRefs: string[];
  warnings: string[];
  /** Spec 193 §5.1 — the authorization section, rendered before the diff. */
  access: WikiUploadAccessPreview;
};

export type WikiMovePreview = WikiPreview & {
  sourceKey: string;
  targetKey: string;
  targetDirectory: string;
  exists: boolean;
  title: string;
  /** `true` when the basename of the source and target keys differs. */
  basenameChanged: boolean;
  warnings: string[];
};

export type WikiMoveResult = {
  sourceKey: string;
  key: string;
  targetDirectory: string;
  previousKey: string;
  newVersionId: string;
  filePath: string;
};

export type WikiVersionOperation =
  | "create"
  | "edit_save"
  | "upload_create"
  | "upload_replace"
  | "restore"
  | "move"
  | "rename"
  | "delete"
  /** Spec 193 §6.2 — an authorization-only change written by the access drawer. */
  | "access_update";

export type WikiVersionSummary = {
  versionId: string;
  key: string;
  createdAt: string;
  operation: WikiVersionOperation;
  title?: string;
  summary?: string;
  sourceFileName?: string;
  previousKey?: string;
  restoredFromVersionId?: string;
  contentHash: string;
};

export type WikiVersionDetail = WikiVersionSummary & {
  rawMarkdown: string;
  diffFromCurrent: string;
};

export type WikiVersionListResponse = {
  key: string;
  retentionLimit: number;
  versions: WikiVersionSummary[];
};

export type WikiVersionRestorePreview = {
  currentFileVersion: string;
  key: string;
  versionId: string;
  targetTitle: string;
  diff: string;
};

export type WikiVersionRestoreResult = {
  key: string;
  restoredFromVersionId: string;
  newVersionId: string;
  filePath: string;
};

export type HelpTocItem = {
  id: string;
  level: 2 | 3 | 4;
  title: string;
};

export type HelpHandbook = {
  id: "system-handbook";
  title: string;
  headerTitle?: string;
  sourcePath: string;
  updatedAt: string;
  etag: string;
  toc: HelpTocItem[];
  markdown: string;
  /**
   * Legacy section id → current section id. The backend ships it together
   * with the handbook so old deep links (`?section=<old id>`) keep
   * resolving after a section id migration. Optional: older servers do not
   * send it, and the UI then falls back to the raw id.
   */
  legacySectionMap?: Record<string, string>;
};

export type HelpPageHeading = {
  id: string;
  level: 2 | 3 | 4;
  title: string;
};

export type HelpPageLink = {
  id: string;
  title: string;
};

export type HelpPage = {
  id: string;
  title: string;
  groupId: string;
  groupTitle: string;
  description: string;
  descriptionDuplicatesLead?: boolean;
  markdown: string;
  headings: HelpPageHeading[];
  prev: HelpPageLink | null;
  next: HelpPageLink | null;
  canonicalPath: string;
  markdownUrl: string;
  updatedAt: string;
  etag: string;
};

export type HelpNavPageItem = {
  id: string;
  title: string;
  description: string;
  markdownUrl: string;
};

export type HelpNavGroup = {
  id: string;
  title: string;
  items: HelpNavPageItem[];
};

export type HelpSectionTarget = {
  pageId: string;
  anchorId: string;
};

export type HelpNavResponse = {
  id: "system-handbook";
  title: string;
  headerTitle?: string;
  sourcePath: string;
  updatedAt: string;
  etag: string;
  defaultPageId: string;
  groups: HelpNavGroup[];
  sectionToPage: Record<string, HelpSectionTarget>;
  legacySectionMap: Record<string, string>;
};

export type HelpSearchItem = {
  sectionId: string;
  title: string;
  snippet: string;
  pageId?: string;
  groupTitle?: string;
};

export type HelpSearchResult = {
  query: string;
  items: HelpSearchItem[];
};

export type JoinCandidate = {
  conn: string;
  schema: string;
  fromTable: string;
  join: Join;
  confidence: "candidate" | "rejected";
  note?: string;
};

export type JoinCandidatesResponse = {
  version: 1;
  candidates: JoinCandidate[];
};

/** Spec 100 — Agent Constraints config (Admin editor / access.yaml users[].constraints). */
export type AgentConstraintsConfig = {
  sources: Array<{
    connection: string;
    schema?: string;
    names: string[];
    predicates: RoleRowPolicyPredicate[];
  }>;
};

export type Agent = {
  id: string;
  name: string;
  note?: string;
  enabled: boolean;
  /** Resolved role set. Empty when unbound or when `role` and `roles` were both declared. */
  roles?: string[];
  /** Present only when the resolved set has exactly one role. */
  role?: string;
  roleResolutionError?: string;
  declaredRole?: string;
  declaredRoles?: string[];
  createdAt?: string;
  configUpdatedAt?: string;
  tokens: TokenSummary[];
  allow?: { tables: string[] | ["*"]; tools: string[] | ["*"]; connections?: string[] };
  /** Spec 100 — 个人行限制（constraints）；缺省表示 Constraints≡TRUE。 */
  constraints?: AgentConstraintsConfig;
  effectivePermissions?: EffectivePermissionsPreview;
  permissionWarnings?: string[];
  stats?: AgentStats;
};

export type Role = {
  id: string;
  description?: string;
  source?: "yaml" | "template";
  tools: string[];
  connections: string[];
  /** Spec 131 — present when Role uses catalog_bound. */
  source_scope?: "catalog_bound";
  /** REQ-0161 — 行携带控制面授权（allow.ops）；复制入口仅所有者可用（服务端为最终口径）。 */
  carriesOps?: boolean;
  /** REQ-0145 v1.1 — list rows omit sourceNames (server-side table filtering instead); detail responses keep the full inventory. */
  sourceNames?: string[];
  sourceCount: number;
  /** REQ-0145 v1.1 — list rows carry the count only. */
  sourceNameCount?: number;
  invalid: boolean;
  warnings: string[];
  usageCount?: number;
  users?: Array<{ id: string; name: string; enabled: boolean; tokenCount: number }>;
  /** ISO-8601 from access.yaml mtime; null for reference templates */
  configUpdatedAt?: string | null;
};

export type RoleUserReference = {
  id: string;
  name: string;
  enabled: boolean;
  tokenCount: number;
};

/** Spec 99 + REQ-0273 — Role Admin / access.yaml selector row_policy predicate. */
export type RoleRowPolicyPredicate = {
  field: string;
  op: "eq" | "in" | "not_in";
  value?: string | number | boolean;
  values?: Array<string | number | boolean>;
};

export type RoleRowPolicyV2Group = {
  all_of: RoleRowPolicyPredicate[];
};

export type RoleRowPolicy = {
  template?: string;
  predicates?: RoleRowPolicyPredicate[];
  version?: 2;
  any_of?: RoleRowPolicyV2Group[];
  sql_condition?: string;
};

export type RoleSelector =
  | {
      connection?: string;
      schema: string;
      names: string[];
      row_access?: "all" | "scoped";
      row_policy?: RoleRowPolicy;
    }
  | {
      connection?: string;
      schema: string;
      prefix: string;
      row_access?: "all" | "scoped";
      row_policy?: RoleRowPolicy;
    };

export type RoleAllowConfig = {
  connections?: string[];
  /** Spec 131 — when `catalog_bound`, omit tableSelectors; sources = enabled catalog. */
  source_scope?: "catalog_bound";
  tableSelectors?: RoleSelector[];
  tools?: string[];
  /** REQ-0161 — 控制面授权（配置运维 Role 使用）；详情响应原样回传。 */
  ops?: RoleOpsGrant[];
};

/** L25-16 / REQ-0161 — `allow.ops[]` 单条 grant 的线上形状。 */
export type RoleOpsGrant = {
  actions?: string[];
  wiki_keys?: string[];
  wiki_path_prefixes?: string[];
  allowed_target_roles?: string[];
  wiki_initial_readers?: { roles: string[]; version?: string; approved_by?: string; expires_at?: string };
  tools: string[];
  asset_kinds: string[];
  connections?: string[];
  instance_scope?: "read_only";
};

export type RoleDetail = Role & {
  version?: string;
  /** P1-59 RACS — serialized object version at read time. */
  baseObjectVersion?: string;
  usageCount: number;
  users: RoleUserReference[];
  role: {
    description?: string;
    allow: RoleAllowConfig;
  };
  /**
   * REQ-0389 SC-04/E7 — 服务端基于角色原件 `allow.tools` 给出的历史未分类工具
   * 名单（去重保序）。优先于前端按 `/api/admin/mcp-tools` 目录投影推断；旧端缺省
   * 该字段时前端保留兼容回退。
   */
  unclassifiedTools?: string[];
  effectivePermissions?: EffectivePermissionsPreview;
  skillAccess?: {
    discoverEnabled: boolean;
    readEnabled: boolean;
    declared: string[];
    discoverable: string[];
    readable: string[];
    declaredWithoutChannel: string[];
  };
  /** Spec §4.3 — read-only Wiki discover/read effect of this Role (edited on the Wiki page, not here). */
  wikiAccess?: {
    discoverEnabled: boolean;
    readEnabled: boolean;
    declared: string[];
    discoverable: string[];
    readable: string[];
    declaredWithoutChannel: string[];
  };
  contextPolicyVersion?: string;
};

/** Spec 99 §8 — TRUE / all, or scoped digest (Role API may also include predicates). */
export type EffectiveRowGrantPreview =
  | true
  | "all"
  | { kind: "all" }
  | { kind: "scoped"; digest: string; predicates?: unknown; orArms?: unknown };

export type EffectiveCapabilityPreview = {
  tool: string;
  connectionId: string;
  schema: string;
  sourceName: string;
  physicalTable: string;
  sourceKey: string;
  /** Spec 99 — EffectiveRowGrant (Role OR). */
  rowGrant: EffectiveRowGrantPreview;
  /** Spec 100 — FinalRows after Constraints AND; digest / protected for Admin preview. */
  finalRows?: EffectiveRowGrantPreview;
  /** FinalRows ≠ TRUE → 受保护源（编译态；不表示上游已注入生效）。 */
  protected?: boolean;
  /** AgentConstraints 摘要（无约束时缺省）。 */
  constraintsSummary?: string;
};

export type EffectivePermissionsPreview = {
  roleIds: string[];
  snapshotHash: string;
  sourceMapVersion?: string;
  tools: string[];
  connections: string[];
  sources: Array<{
    connectionId: string;
    schema: string;
    sourceName: string;
    table: string;
  }>;
  legacyAllow: boolean;
  /** Spec 98 §5 — capability digest for audit correlation. */
  capabilityDigest?: string;
  /**
   * REQ-0172 Day-0 / Batch-0 — total Tools×Sources tuple count. Present even
   * when the server omits the `capabilities` array for wide Roles (to keep the
   * control-plane reply inside the RSS budget).
   */
  capabilityCount?: number;
  /** Spec 14/15 — Data Capability Preview (tool × canonical source key). */
  capabilities?: EffectiveCapabilityPreview[];
};

export type PolicyRuntimeStatus = {
  mcpProxyCircuitOpen?: boolean;
  policyVersion: string;
  degradedGlobal: boolean;
  degradedAgents: string[];
  /** Spec 177 — machine reason plus the compile diagnostic for each degraded identity. */
  issues?: Array<{
    agentId: string;
    reason: string;
    diagnostic?: {
      declaredRoleIds: string[];
      failedRoleId?: string;
      steps: Array<{ roleId: string; ordinal: number; status: "compiled" | "failed" | "not_run"; code?: string }>;
    };
  }>;
  accessConfigDigest: string;
  sourceMapVersion: string;
  enabledTablesDigest?: string;
  healthy: boolean;
};

export type AccessWriteAck = {
  written: boolean;
  persisted?: boolean;
  policyRev?: number;
  policyVersion?: string;
  policyRuntimeAck?: boolean;
  runtimeAck?: boolean;
  /**
   * Spec §14.3.2 — the terminal state of an access-configuration write.
   *
   * Only `committed` is a success: a `rolled_back` write reverted the change and
   * a `recovery_required` write left the affected reads and the subsequent
   * writes blocked. The UI must not derive success from the HTTP status alone.
   */
  status?: "committed" | "rolled_back" | "recovery_required";
  /** The recovery gate is closed: the affected reads and the writes are blocked. */
  recoveryRequired?: boolean;
  /** The durable audit record id — the intent id of this write. */
  auditId?: number;
  /** P1-59 RACS — client operation id when object-version protocol was used. */
  operationId?: string;
  baseObjectVersion?: string;
};

export type ExecutionRuntimeStatus = "unknown" | "ok" | "stale" | "unavailable" | "error";

/**
 * Spec 191 §5 — three orthogonal facts about the execution layer.
 * `activation` is the configuration state, `reload` is the last operation and
 * `verification` is the evidence state. They must never be merged.
 */
export type ExecutionRuntimeActivation = "current" | "reload_required" | "unknown";
export type ExecutionRuntimeReloadState = "idle" | "running" | "succeeded" | "failed";
export type ExecutionRuntimeVerificationState = "unverified" | "verifying" | "verified" | "failed";

export type McpRuntimeReloadResult = {
  requestId: string;
  reloadStatus: "succeeded" | "failed" | "already_running" | "unsupported";
  configVerification: "verified" | "failed" | "unverified";
  mcpReachable?: "reachable" | "unavailable" | "error";
  requestedDigest: string;
  actualDigest?: string;
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
  detail?: string;
};

export type RuntimeAcks = Omit<AccessWriteAck, "policyRuntimeAck"> & {
  policyRuntimeAck: boolean;
  catalogRuntimeAck?: boolean;
  executionRuntimeAck?: boolean;
  executionRuntimeStatus?: ExecutionRuntimeStatus;
  executionRuntimeError?: string;
  executionDecisionReason?: string;
};

export type McpRuntimeStatus = {
  summaryOnly?: boolean;
  correlationId?: string;
  scopedActions?: { canary:string[]; reload:string[] };
  endpoint: {
    publicUrl?: string;
    upstreamHost: string;
    upstreamPort: number;
  };
  config: {
    projectRoot: string;
    ktxYamlDigest: string;
    connectionIds: string[];
    updatedAt: string;
  };
  catalog: {
    lastReloadId?: string;
    lastReloadAt?: string;
    connectionIds: string[];
    lastByConnection: Record<string, {
      id: string;
      status: "success" | "failed";
      finishedAt: string;
    }>;
  };
  policy: PolicyRuntimeStatus;
  execution: {
    status: ExecutionRuntimeStatus;
    lastCheckedAt: string;
    loadedConnectionIds?: string[];
    missingConnections?: string[];
    unknownConnections?: string[];
    lastError?: string;
    /** Spec 191 — the configuration activation state. */
    activation?: ExecutionRuntimeActivation;
    /** Spec 191 — the state of the last reload operation. */
    reload?: {
      state: ExecutionRuntimeReloadState;
      requestId?: string;
      digest?: string;
      startedAt?: string;
      finishedAt?: string;
      detail?: string;
    };
    /** Spec 191 — the connection level evidence state. */
    verification?: {
      state: ExecutionRuntimeVerificationState;
      digest?: string;
      checkedAt?: string;
      detail?: string;
    };
  };
};

export type McpRuntimeCanaryResult = {
  connectionId: string;
  agentId?: string;
  status: "pass" | "fail" | "blocked";
  checks: Array<{
    name: string;
    status: "pass" | "fail" | "blocked";
    detail: string;
    durationMs?: number;
  }>;
  executionRuntimeAck: boolean;
  decisionReason: string;
  remediation?: { label: string; detail: string };
  durationMs?: number;
};

export type TokenSummary = {
  hash: string;
  label: string;
  created: string;
  expires_at?: string | null;
  device_name?: string | null;
  last_used?: string | null;
  last_tool?: string | null;
  last_outcome?: string | null;
  last_ip?: string | null;
  last_user_agent?: string | null;
  last_client?: string | null;
  last_client_version?: string | null;
  last_device_name_seen?: string | null;
  distinct_ips_7d?: number;
  revoked?: boolean;
  revoked_at?: string;
  revoke_reason?: string;
  protocols?: readonly ("mcp" | "data_api")[];
  protocols_corrupted?: boolean;
};

export type AgentStats = {
  /** Spec 128 HR-1: null when metricsState=unavailable; do not coerce to 0 */
  callsLast7d: number | null;
  /** Windowed non-protocol calls; drives Agent activity. */
  businessCallsLast7d?: number | null;
  /** Windowed MCP handshake/discovery requests. */
  protocolCallsLast7d?: number | null;
  /**
   * Spec 189 §5.2 — windowed Default Usage Calls (business calls minus the
   * default-view-excluded eval probes). This is the metric business activity
   * and business call volume must read.
   */
  usageCallsLast7d?: number | null;
  /**
   * Spec 189 §5.2 — windowed eval probes excluded from the default usage
   * view. Reconciliation aid: `businessCallsLast7d = usageCallsLast7d + evalProbeCallsLast7d`.
   */
  evalProbeCallsLast7d?: number | null;
  /** Spec 128 HR-1: null when metricsState=unavailable */
  deniedLast7d: number | null;
  lastSeen?: string;
  /** All-time latest non-protocol call. */
  lastBusinessSeen?: string;
  /**
   * Distinct tokens that have appeared in `access_log` for this user
   * inside the last 7 days. May be `undefined` for legacy backends
   * (pre-M55) that do not emit the metric; callers must fall back to
   * `token.last_used` based bookkeeping in that case.
   * Spec 128 HR-1: null when metricsState=unavailable.
   */
  activeTokensLast7d?: number | null;
  /** Explicit replacement name for activeTokensLast7d. */
  usedCredentialsLast7d?: number | null;
  /**
   * Number of token rows still present in `access.yaml` for this agent
   * (regardless of expiry). Mirrors `Agent.tokens.length`.
   */
  configuredTokens?: number;
  availableTokens?: number;
  credentialMetricsState?: "ok" | "partial" | "unavailable";
  credentialMetricsReason?: "token_prefix_collision" | "audit_unavailable";
  /** Spec 128 §3.1: ok or unavailable */
  metricsState?: "ok" | "unavailable";
  topTables: Array<{ table: string; calls: number }>;
};

/**
 * Aggregate metrics returned by `GET /api/admin/agents` so the
 * AgentList header does not have to re-derive counts from per-row data.
 * Older backends may omit `summary`; the front-end must compute a
 * fallback from `agents[]` in that case.
 */
export type AgentsResponseSummary = {
  agentCount: number;
  enabledAgentCount: number;
  activeAgentCountLast7d?: number | null;
  businessActiveAgentCountLast7d?: number | null;
  configuredTokenCount: number;
  availableTokenCount?: number;
  /** Spec 128 HR-1: null when metricsState=unavailable */
  activeTokenCountLast7d: number | null;
  usedCredentialCountLast7d?: number | null;
  usedCredentialState?: "ok" | "partial" | "unavailable";
  usedCredentialReason?: "token_prefix_collision" | "audit_unavailable";
  /** Spec 128 HR-1: null when metricsState=unavailable */
  callsLast7d: number | null;
  businessCallsLast7d?: number | null;
  protocolCallsLast7d?: number | null;
  /**
   * Spec 189 §5.2 — windowed Default Usage Calls across the current
   * configured Agents. Authoritative server-side value.
   */
  usageCallsLast7d?: number | null;
  /**
   * Spec 189 §5.2 — windowed eval probes excluded from the default usage view.
   */
  evalProbeCallsLast7d?: number | null;
  /**
   * Spec 189 §5.2 — current configured Agents with at least one default usage
   * business call. The frontend `summarizeAgents` is only a compatibility
   * path for legacy responses that carry no summary.
   */
  usageActiveAgentCountLast7d?: number | null;
  /** Spec 128 HR-1: null when metricsState=unavailable */
  deniedLast7d: number | null;
  /** Spec 128 §3.1: ok or unavailable */
  metricsState?: "ok" | "unavailable";
  windowStart?: string;
  windowEnd?: string;
  /** Selected stats window; `callsLast7d` etc. are counts inside this window. */
  range?: "7d" | "14d" | "30d";
  auditCompleteness?: {
    state: "ok" | "partial" | "unavailable";
    scope: "current_process";
    observedSince: string;
    pendingWrites: number;
    failedWrites: number;
    successfulWrites: number;
    lastSuccessfulWriteAt?: string;
    lastFailureAt?: string;
  };
};

/** P1-66: deliberately excludes tokens[], constraints and complete permissions. */
export type AgentRosterSummaryRow = Pick<Agent, "id" | "name" | "note" | "enabled" | "roles" | "role" | "roleResolutionError" | "declaredRole" | "declaredRoles" | "createdAt" | "configUpdatedAt"> & {
  legacyWildcard: boolean;
  credentialSummary: { state: "ok" | "unavailable"; configured: number | null; available: number | null; evaluatedAt: string | null };
  permissionSummary: { state: "ok" | "unavailable"; sourceCount: number | null; connectionCount: number | null;
    toolCount: number | null; capabilityCount: number | null; snapshotHash: string | null; sourceMapVersion: string | null };
  permissionWarnings: string[];
};
export type AgentsRosterSummaryResponse = {
  agents: AgentRosterSummaryRow[];
  version: string;
  meta: { projection: "summary"; projectionVersion: 1; snapshotVersion: string; generatedAt: string;
    permissionsState: "ok" | "partial" | "unavailable"; runtimeConsistency: "matched" | "unconfirmed" };
};
export type AgentRosterRead = {
  kind: "summary-v1" | "legacy-roster" | "legacy-full";
  /** Client-only capability-probe scope; never a server version or observation timestamp. */
  legacyReadContext?: number;
  agents: AgentRosterSummaryRow[];
  version?: string;
  meta?: { snapshotVersion?: string; generatedAt?: string; runtimeConsistency?: "matched" | "unconfirmed" };
  inlineStatistics?: { agents: Array<{id: string; stats?: AgentStats}>; summary: AgentsResponseSummary };
};

/** P1-58 — `GET /api/admin/agents?view=roster` (no audit statistics). */
export type AgentsRosterResponse = {
  agents: Agent[];
  version: string;
  meta?: {
    snapshotVersion?: string;
    generatedAt?: string;
    permissionsState?: "ok" | "partial" | "unavailable";
    runtimeConsistency?: "matched" | "unconfirmed";
  };
};

/** P1-58 — `GET /api/admin/agents/statistics` partition. */
export type AgentsStatisticsResponse = {
  version: string;
  range: "7d" | "14d" | "30d";
  agents: Array<{ id: string; stats: AgentStats }>;
  summary: AgentsResponseSummary;
  meta: {
    statisticsAsOf: string;
    generatedAt: string;
    snapshotVersion: string;
    configVersion: string;
    cache?: "hit" | "miss" | "bypass";
  };
};

export type AgentPatch = {
  name?: string;
  note?: string;
  enabled?: boolean;
  /** @deprecated Single-role input. The admin UI sends `roles`. */
  role?: string;
  roles?: string[];
  /** Spec 100 — set constraints; `null` clears the YAML key. */
  constraints?: AgentConstraintsConfig | null;
};

export type CreateAgentBody = {
  id: string;
  name: string;
  note?: string;
  roles?: string[];
  /** @deprecated Single-role input. The admin UI sends `roles`. */
  role?: string;
};

export type CreateTokenBody = { label: string; device_name?: string | null; expires_at: string };

export type TokenProtocol = "mcp" | "data_api";

export type DataApiDeploymentStatusView = {
  enabled: boolean;
  reason: string;
  message?: string;
};

export type TokenIssuanceView = {
  operationId: string;
  agentId: string;
  label: string;
  protocols: readonly TokenProtocol[];
  status: "reserved" | "pending" | "active" | "revoked" | "expired" | "credential_expired";
  expiresAt: string;
  credentialExpiresAt: string | null;
  policyRev: number | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
};

export type CreateTokenResponse = {
  token: string;
  hash: string;
  label: string;
  device_name?: string | null;
  created: string;
  expires_at: string;
  protocols?: readonly TokenProtocol[];
  operationId?: string;
  replayed?: boolean;
  /** Spec 14 §0.3 — the token is ready to use only when this is exactly `true`. */
  runtimeAck?: boolean;
  partialDelivery?: { mcpConfigFailed: true; message: string };
  dataApiExamples?: {
    baseUrl: string;
    openApiUrl: string;
    catalogUrl: string;
    queryUrl: string;
  };
};

export type TokenInventoryItem = {
  hashPrefix: string;
  /** Spec lucy-20261102-token-display-hint — human核对片段；缺失为 null。 */
  tokenHint: string | null;
  label: string;
  created: string;
  expires_at: string | null;
  device_name: string | null;
  protocols?: readonly TokenProtocol[];
  protocols_corrupted?: boolean;
  agent: {
    id: string;
    name: string;
    enabled: boolean;
    roles: string[];
  };
  /** 最近 MCP 访问 — any access_log row for this token. */
  last_used?: string;
  /**
   * Spec 189 §6 — 最近业务使用: the latest Default Usage Call of this token.
   * Protocol traffic and default-view-excluded eval probes do not update it.
   */
  last_business_use?: string;
  last_tool?: string;
  last_outcome?: string;
  last_ip?: string | null;
  last_user_agent?: string | null;
  last_client?: string | null;
  last_client_version?: string | null;
  last_device_name_seen?: string | null;
  distinct_ips_7d?: number;
  status: "available" | "expired" | "agent_disabled";
};

export type TokenInventoryStats = {
  totalTokens: number;
  availableTokens: number;
  activeLast7dTokens: number;
  expiringSoonTokens: number;
  expiredTokens: number;
};

export type TokensResponse = {
  tokens: TokenInventoryItem[];
  stats: TokenInventoryStats;
  dataApiStatus?: DataApiDeploymentStatusView;
  page?: { page: number; pageSize: number; total: number };
};

/**
 * B27 八桶汇总主状态（`primary_status`）。历史行 NULL → `unknown`。
 * 与后端 `webui/server/proxy/audit-derivation.ts` 的 `PRIMARY_STATUSES` 同值域。
 */
export type AuditPrimaryStatus =
  | "succeeded"
  | "failed"
  | "denied"
  | "budget_stopped"
  | "cancelled"
  | "timeout"
  | "indeterminate"
  | "unknown";

/** 执行轴（五值）。 */
export type AuditExecutionStatus =
  | "succeeded"
  | "failed"
  | "not_executed"
  | "interrupted"
  | "unknown";

/** 授权轴（四值）。 */
export type AuditAuthorizationStatus = "allowed" | "denied" | "not_evaluated" | "unknown";

/** 关联轴（五态）。 */
export type AuditAssociationStatus =
  | "confirmed"
  | "candidate"
  | "unassigned"
  | "conflict"
  | "legacy_unverified";

/** 送达状态（本期写入值域）。 */
export type AuditDeliveryStatus = "prepared" | "sent" | "acknowledged" | "unknown";

/** 六值空值原因（U2 冻结枚举）。历史空白 → `unknown`，**不得**推定为 `not_collected`。 */
export type AuditNullReason =
  | "not_applicable"
  | "not_collected"
  | "redacted"
  | "parse_failed"
  | "unknown"
  | "not_supported";

export type AuditLogEntry = {
  id: number;
  /**
   * SC-21：调用流水与 auth_failure_log 合表时带事件类型。
   * 缺省按 call 处理；auth_failure 行没有 tool / durationMs 等调用字段。
   */
  eventType?: "call" | "auth_failure";
  /** auth_failure 行的拒绝原因（如 token_unrecognized）。 */
  reason?: string;
  ts: string;
  userId?: string;
  tokenLabel?: string;
  tokenHashPrefix?: string;
  lucySessionId?: string;
  lucyTurnId?: string;
  /** Present when lucyTurnId is empty and an inferred turn currently links this call. */
  inferredTurnId?: string;
  /** Instance inquiry serial. Empty when the call is not linked to an inquiry. */
  inquiryNo?: number;
  /** Exclusive access grade from accessGrade(tool). */
  accessGrade?: "connect" | "browse" | "prepare" | "ask" | "query" | "control" | "unclassified";
  turnAttributionMode?: "explicit" | "session_bound" | "identity_inferred" | "unassigned";
  turnAttributionConfidence?: "high" | "low" | "none";
  turnAttributionReason?: "turn_attribution_rejected" | "attribution_evidence_conflict" | "session_missing";
  lucyPlatform?: string;
  client?: string;
  clientVersion?: string;
  clientIp?: string;
  userAgent?: string;
  deviceName?: string;
  /** 调用行必有；auth_failure 合表行可缺。 */
  tool?: string;
  /**
   * REQ-0378 F04/F05 — additive read projection of the tool name evidence
   * (canonical display name, recorded `tool`, actual requested name). The raw
   * `tool` value stays verbatim. Older servers omit this field.
   */
  toolDisplay?: ToolDisplayProjection;
  tables?: string[];
  argsSummary?: Record<string, unknown>;
  queryHash?: string;
  queryLength?: number;
  queryOperation?: string;
  queryPreview?: string;
  queryArtifactRef?: string;
  generatedSql?: string;
  outcome?: "ok" | "error" | "denied";
  errorDetail?: string;
  durationMs?: number;
  responseBytes?: number;
  responseRowCount?: number;
  responseColumnCount?: number;
  responseTruncated?: boolean;
  requestId?: string | number;
  traceId?: string;
  roleIds?: string[];
  permissionSnapshotHash?: string;
  effectiveTablesCount?: number;
  decisionReason?: string;
  policyVersion?: string;
  capabilityDigest?: string;
  skillUri?: string;
  skillVersion?: string;
  skillFileVersion?: string;
  skillAction?: "discover" | "read";
  skillRolesAllowed?: string[];
  matchedRoleId?: string;
  /** Spec 162 SC-20b. Stored `is_slow_call` on the calls list, not the P95 `isSlowCall`. */
  usageSlowCall?: boolean;
  /**
   * B27 八桶汇总主状态（历史行 NULL → `unknown`，不重解释历史数据）。
   * 旧 `outcome` 只是 legacy 直方图，**不是**执行状态。
   */
  primaryStatus?: AuditPrimaryStatus;
  /**
   * 三条**独立**判断轴（20261019 §5）。各读各的列，互不推导：
   * 执行成功不自动使关联或证据覆盖显示为绿色已完成。
   */
  executionStatus?: AuditExecutionStatus;
  authorizationStatus?: AuditAuthorizationStatus;
  associationStatus?: AuditAssociationStatus;
  deliveryStatus?: AuditDeliveryStatus;
  /** 六值空值原因（U2 冻结枚举）；历史空白 → `unknown`。 */
  nullReason?: AuditNullReason;
  /** 结果可用性（usable / empty / partial / metadata_missing / not_applicable / unknown）。 */
  usabilityStatus?: string;
  /** 受控客户端 observation 事件 ID；有值才可显示「客户端已采集」。 */
  clientEventId?: string;
  /** 已提交 received 事件的入口事件 ID。 */
  ingressEventId?: string;
  /** 凭证主体 ID（与「Agent」产品含义并列展示，不替代它）。 */
  credentialPrincipalId?: string;
};

export type AuditQuery = {
  user?: string;
  tokenHashPrefix?: string;
  tool?: string;
  outcome?: "ok" | "error" | "denied";
  since?: string;
  until?: string;
  tableSearch?: string;
  sessionId?: string;
  turnId?: string;
  platform?: string;
  clientIp?: string;
  deviceName?: string;
  includeProtocol?: boolean;
  /** Prefix match on decision_reason (e.g. capability_forbidden). */
  decisionReasonPrefix?: string;
  limit?: number;
  offset?: number;
};

export type ConfigAuditWriteStatus = "committed" | "failed" | "pending" | "rolled_back" | "all";

export type ConfigAuditEntry = {
  id: number;
  ts: string;
  actor: string;
  actorType: "ui_admin" | "batch_job" | "system" | "mcp_control_plane";
  source?: string;
  sessionId?: string;
  filePath: string;
  assetKind: "governance" | "semantic" | "wiki" | "eval" | "publish";
  changeType: string;
  operation?: string;
  targetId?: string;
  oldSummary?: unknown;
  newSummary?: unknown;
  diff?: string;
  requestId?: string;
  writeStatus: "pending" | "committed" | "failed" | "rolled_back";
  /** 脱敏后的写入失败原因（仅 failed/rolled_back 态时存在）。 */
  errorReason?: string;
};

export type ConfigAuditResponse = {
  total: number;
  actorMode: "single_local_admin";
  actorNotice: string;
  entries: ConfigAuditEntry[];
  /** 服务端实际使用的 writeStatus 过滤值（回显）。 */
  writeStatus?: ConfigAuditWriteStatus;
};

/** 运行时黑匣子摘要（diagnostics/runtime-summary）。 */
export type RuntimeDiagnosticsSummary = {
  processRunId: string;
  startedAt: string;
  uptimeS: number;
  window: { since: string; until: string; hours: number };
  lastUncleanExit: null | {
    detectedAt: string;
    prevRunId: string;
    lastHeartbeatAt: string;
    lastRssMb: number;
    cgroupMemoryLimitMb: number | null;
    memoryUtilizationRatio: number | null;
    lastEventLoopMaxMs: number;
    inFlightCount: number;
    topInFlightRoute: string | null;
    topInFlightElapsedMs: number | null;
  };
  lastProcessExit: null | {
    ts: string;
    signal: string | null;
    uptimeS: number;
    rssMb: number;
  };
  eventLoopStalls: {
    count: number;
    maxStallMs: number;
    latestAt: string | null;
  };
  accessLog: {
    entries5xx: number;
    clientAborted: number;
    writeErrors?: number;
    dropped?: number;
  };
};

export type AuditSourcesResponse = {
  connections: Array<{ connection: string; calls: number }>;
  schemas: Array<{ schema: string; calls: number }>;
  topTables: Array<{ table: string; calls: number; denied: number }>;
  deniedTables: Array<{ table: string; calls: number; denied: number }>;
};

/**
 * 审计投影状态（`runProjection` 的结果）。
 * `delayMs` = 最老未投影事件的滞留时长 = 顶部元条的「审计同步延迟」。
 */
export type AuditProjectionStatus = {
  complete: boolean;
  cursor: number;
  latestSeq: number;
  lag: number;
  delayMs: number;
  reason?: string;
};

export type AuditResponse = {
  total: number;
  /** REQ-0314：总数是否精确（有界流式扫描时为 false）。 */
  totalExact?: boolean;
  /** REQ-0314：本次查询是否触达单次扫描预算（有界降级结果）。 */
  partialScan?: boolean;
  /** REQ-0314：是否还有下一页（有界扫描下优先于 total 判断）。 */
  hasMore?: boolean;
  /** REQ-0314：有界扫描已读行数。 */
  scannedRows?: number;
  /** 独立鉴权失败记录总数（当时间线合表包含 auth_failure 时由后端返回）。 */
  authFailureCount?: number;
  entries: AuditLogEntry[];
  /** 审计投影状态（同步延迟 / 是否追平账本上界）。 */
  projection?: AuditProjectionStatus;
  /** REQ-0378 F05 / R2-04 — tool filter echo. Older servers omit it. */
  toolQueryMeta?: ToolQueryMeta;
  supportedToolModes?: ToolSearchMode[];
  mappingVersion?: string;
  /**
   * 服务端实际生效的时间窗（总是存在）。
   * defaulted=true 表示调用方未传 since/until，服务端自动套用默认 24h。
   */
  effectiveWindow?: { since: string; until: string; defaulted: boolean };
  /**
   * 当 includeSummary=1 的重聚合超时降级时为 true。
   * 此时 summary 为 null，前端须顶部展示降级通知。
   */
  summaryDegraded?: boolean;
  summary?: {
    protocolCalls: number;
    businessCalls: number;
    deniedCalls: number;
    dataBearingCalls: number;
    /** B27：八桶主状态汇总（与列表 / CSV / v2 导出同源同函数）。 */
    primaryStatus?: Record<AuditPrimaryStatus, number>;
    /** 闭合断言：八桶之和 == 集合总数。 */
    primaryStatusClosed?: boolean;
    /** 旧 outcome 直方图，单列，不作为新执行状态。 */
    legacyOutcome?: Record<string, number>;
  };
};

export type AuditTurnOutcomeSummary = {
  ok: number;
  denied: number;
  error: number;
  budgetStop?: number;
};

export type AuditInquiryKind = "real" | "unreported_query" | "session_visit";

export type AuditTurnEntry = {
  id: string;
  source: "inferred" | "reported";
  inquiryNo?: number;
  correlationKey?: string;
  inquiryKind?: AuditInquiryKind;
  userId: string;
  client?: string;
  sessionId?: string;
  startedAt: string;
  endedAt: string;
  businessCallCount: number;
  /** All linked non-protocol calls; ok + denied + error equals this count. */
  linkedCallCount: number;
  questionSummary?: string;
  questionPreview?: string;
  confidence: string;
  tools: string[];
  sources: Array<{ connectionId?: string; schema?: string; sourceName?: string; physicalTable: string }>;
  turnSpanMs?: number;
  totalCallDurationMs?: number;
  maxCallDurationMs?: number;
  slowCallCount?: number;
  outcomeSummary?: AuditTurnOutcomeSummary;
  /**
   * B27 八桶主状态汇总（该问询下所有关联调用）。
   * 与列表 / CSV / v2 导出**同源同函数**（`countPrimaryStatuses`）。
   */
  primaryStatusSummary?: Record<AuditPrimaryStatus, number>;
};

export type AuditTurnReferenceLatency = {
  windowHours: 24 | 168;
  p95Ms: number;
  totalCallsInWindow: number;
  slowCallsInFilter: number;
};

export type AuditTurnsResponse = {
  total: number;
  /** REQ-0314: exactness / bounded-scan metadata (optional). */
  totalExact?: boolean;
  partialScan?: boolean;
  hasMore?: boolean;
  scannedRows?: number;
  entries: AuditTurnEntry[];
  referenceLatency: AuditTurnReferenceLatency;
  /** 审计投影状态（同步延迟 / 是否追平账本上界）。 */
  projection?: AuditProjectionStatus;
  /** REQ-0378 F05 / R2-04 — tool filter echo. Older servers omit it. */
  toolQueryMeta?: ToolQueryMeta;
  supportedToolModes?: ToolSearchMode[];
  mappingVersion?: string;
  summary: {
    reportedCount: number;
    inferredCount: number;
    reportedShare: number;
  };
  kindCounts?: {
    real: number;
    unreportedQuery: number;
    sessionVisit: number;
  };
};

export type AuditTurnCallLog = {
  id: number;
  ts: string;
  tool: string;
  outcome: string;
  decisionReason?: string;
  durationMs: number;
  isSlowCall: boolean;
  traceId?: string;
  tables?: string[];
  connectionId?: string;
  /** Spec lucy-20261104-audit-call-storyline */
  accessGrade?: AuditLogEntry["accessGrade"];
  argsSummary?: Record<string, unknown>;
  errorDetail?: string;
  generatedSql?: string;
  responseRowCount?: number;
  responseColumnCount?: number;
  responseBytes?: number;
  /** REQ-0220 Appendix A call trace summary */
  trace?: TraceCallSummaryBlock;
};

export type AuditTurnDetailResponse = {
  id: string;
  source: "inferred" | "reported";
  inquiryNo?: number;
  correlationKey?: string;
  inquiryKind?: AuditInquiryKind;
  userId: string;
  client?: string;
  sessionId?: string;
  startedAt?: string;
  endedAt?: string;
  createdAt?: string;
  businessCallCount?: number;
  linkedCallCount?: number;
  questionSummary?: string | null;
  questionPreview?: string | null;
  confidence?: string;
  accessLogs: AuditTurnCallLog[];
  sources?: unknown[];
  referenceLatency: { windowHours: 24 | 168; p95Ms: number };
};

export type McpToolInfo = {
  name: string;
  description?: string;
  globalDenied: boolean;
  canonicalName?: string;
  capabilityId?: string;
  domain?: "data" | "context" | "governance" | "observe" | "self";
  legacyAliases?: string[];
  /** Additive metadata when the server includes it on tool entries. */
  title?: string;
  toolClass?: string;
};

/** REQ-0378 Batch A — server capability projection from `/api/admin/mcp-tools`. */
export type CapabilityProjection = {
  capabilityId: string;
  canonicalName: string;
  title: string;
  domain: string;
  toolClass: string;
  legacyAliases: string[];
  allKnownNames: string[];
};

/** REQ-0378 F05 — tools filter/search mode shared by audit, monitor and reconciliation. */
export type ToolSearchMode = "capability" | "request" | "record";

/**
 * REQ-0378 F04 — mirror of the server `AuditToolDisplayProjection`.
 * Display-only: never used for authorization, grants or save payloads.
 */
export type ToolDisplayProjection = {
  isMcpTool: boolean;
  displayName: string;
  canonicalName: string | null;
  capabilityId: string | null;
  recordedTool: string | null;
  requestedName: string | null;
  requestedNameKnown: boolean;
  executionName: string | null;
  mappingVersion: string | null;
  evidenceState: "verified" | "legacy_mapped" | "unmapped" | "protocol" | "non_mcp" | "unknown";
};

/** REQ-0378 F05 — mirror of the server `ToolQueryMeta` echoed on list responses. */
export type ToolQueryMeta = {
  explicitMode: boolean;
  mode: ToolSearchMode | null;
  input: string | null;
  mapped: boolean;
  capabilityId: string | null;
  canonicalName: string | null;
  fallbackToRecordWithinMcp: boolean;
  mappingVersion: string;
  channelScope: "mcp" | "all" | null;
  supportedToolModes: ToolSearchMode[];
};

/** Additive response shape of `GET /api/admin/mcp-tools`. */
export type McpToolsResponse = {
  tools: McpToolInfo[];
  mappingVersion?: string;
  supportedToolModes?: ToolSearchMode[];
  capabilities?: CapabilityProjection[];
};

// ─── Eval types ──────────────────────────────────────────────────────────────

export type EvalDomainInfo = {
  domain: string;
  filePath: string;
  caseCount: number;
  metadata?: Record<string, unknown>;
  lastRun?: {
    runId: number;
    passRate: number;
    startedAt: string;
  };
};

export type SqlAssertion = {
  type: "measure_lineage" | "required_ast" | "forbidden_ast" | "required_sql_pattern";
  value: string;
  normalize?: boolean;
  reason: string;
};

export type ResultAssertion = {
  value_type: "scalar" | "dataframe" | "text" | "empty_result";
  compare_mode?: string;
  data?: unknown;
  numeric_tolerance?: number;
  check_schema?: boolean;
  check_row_count?: boolean;
  key_columns?: string[];
};

export type EvalCase = {
  id: string;
  case_type: string;
  question?: string;
  turns?: unknown[];
  domain: string;
  skill_version?: string;
  semantic_version?: string;
  model_id?: string;
  expected_source?: string;
  expected_measures?: string[];
  /** REQ-030-025 O2 — the only prompt candidate input. */
  candidate_sources?: string[];
  linked_quiz_questions?: string[];
  sql_assertions?: SqlAssertion[];
  tool_assertions?: ToolAssertion[];
  result_assertions?: ResultAssertion[];
  context_assertions?: unknown;
  snapshot_date?: string;
  coverage?: string;
  notes?: string;
  review_status?: "active" | "needs_review";
  semantic_version_seen?: string;
  as_of_binding?: EvalSuiteCase["as_of_binding"];
  executable?: EvalExecutable;
};

export type EvalRunStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export type CaseSelection =
  | { mode: "all" }
  | { mode: "ids"; ids: string[] }
  | { mode: "coverage"; coverage: string }
  | { mode: "failed_in_last" };

export type EvalRun = {
  id: number;
  domain: string;
  status: EvalRunStatus;
  startedAt: string;
  finishedAt?: string;
  triggeredBy: string;
  trigger: string;
  triggerReason?: string;
  ktxMcpUrl: string;
  caseSelection: CaseSelection;
  totalCases: number;
  passCount: number;
  failCount: number;
  passRate?: number;
  suiteId?: string;
  suiteHash?: string;
  runnerMetadata?: unknown;
  importSource?: string;
  hashStatus?: EvalResultHashStatus;
  resultVersion?: number;
  notAnsweredCount?: number;
  asOf?: string;
  roleId?: string;
};

export type EvalRunWithResults = EvalRun & {
  results: Array<{
    caseId: string;
    status: "PASS" | "FAIL" | "SKIPPED" | "ERROR";
    drift?: string;
    exitCode?: number;
    durationMs?: number;
    sql?: string;
    resultRaw?: unknown;
    expected?: unknown;
    actual?: unknown;
    failedAssertions?: string[];
    errorMessage?: string;
    finalText?: string;
    outcome?: EvalAnswerOutcome;
    reason?: string;
    policyStatus?: "compliant" | "noncompliant" | "unchecked";
    window?: { start: string; end: string } | null;
  }>;
};

export type EvalRunResult = {
  runId: number;
  passed: number;
  failed: number;
  total: number;
  passRate: number;
  cases: Array<{
    id: string;
    passed: boolean;
    failedAssertions?: string[];
    errorMessage?: string;
    durationMs?: number;
  }>;
};

export type EvalRunCompare = {
  left: { runId: number };
  right: { runId: number };
  byCase: Array<{
    caseId: string;
    left?: "PASS" | "FAIL";
    right?: "PASS" | "FAIL";
    delta: "regressed" | "fixed" | "unchanged" | "added" | "removed";
  }>;
  summary: {
    regressed: number;
    fixed: number;
    unchanged: number;
  };
};

// ─── Eval Suite canonical (M43) ───────────────────────────────────────────────
// Lucy-recognized canonical Eval YAML protocol. See
// `webui/docs/46-eval-yaml-exchange-and-result-archive-spec.md` §5.

export const EVAL_SUITE_SCHEMA_VERSION = 1 as const;
export const EVAL_SUITE_SCHEMA_VERSIONS = [1, 2] as const;
/** REQ-0262 Wave P0-B — canonical (neutral) Eval protocol keys and values. */
export const EVAL_SUITE_SCHEMA_KEY = "eval_schema_version" as const;
export const EVAL_SUITE_SCHEMA_LEGACY_KEY = "lucy_eval_schema_version" as const;
export const EVAL_SUITE_KIND = "eval_suite" as const;
export const EVAL_SUITE_KIND_LEGACY = "lucy_eval_suite" as const;
export const EVAL_RESULT_VERSION = 1 as const;
export const EVAL_RESULT_VERSIONS = [1, 2] as const;
export const EVAL_RESULT_VERSION_KEY = "eval_result_version" as const;
export const EVAL_RESULT_VERSION_LEGACY_KEY = "lucy_eval_result_version" as const;
export const OFFLINE_BATCH_RUNNER_KIND = "offline_batch" as const;
export const OFFLINE_BATCH_RUNNER_KIND_LEGACY = "lucy_offline_batch" as const;

export type EvalSuiteSnapshot = {
  mode: "live_readonly" | "snapshot";
  /** YYYY-MM-DD */
  snapshot_date: string;
};

export type EvalRunnerHints = {
  default_mcp_endpoint?: string;
  supported_runners: string[];
};

export type ToolAssertionType =
  | "required_tool"
  | "forbidden_tool"
  | "required_tool_input_regex"
  | "forbidden_tool_input_regex"
  | "max_total_tool_calls"
  | "max_tool_calls"
  | "max_repeated_tool_input"
  | "max_tool_calls_by_input";

export type ToolAssertion = {
  type: ToolAssertionType;
  /** Tool name or regex against tool input. Use `|` to separate multiple tools. */
  value?: string | number;
  reason: string;
  tool?: string;
  input_path?: string;
  max?: number;
  max_per_value?: number;
};

export type ContextAssertion = {
  inherit_measures?: string[];
  inherit_filters?: string[];
  inherit_dimensions?: string[];
  inherit_time_grain?: string;
  sql_assertions?: SqlAssertion[];
  tool_assertions?: ToolAssertion[];
};

export type EvalSuiteCaseTurn = {
  user: string;
  expected_measures?: string[];
  result_assertions?: ResultAssertion[];
  context_assertions?: ContextAssertion;
};

export type EvalSuiteCase = {
  id: string;
  case_type: "single_turn" | "multi_turn";
  question?: string;
  turns?: EvalSuiteCaseTurn[];
  expected_source: "semantic_layer" | "raw_sql_fallback" | "manual_debug_only";
  expected_measures?: string[];
  /** REQ-030-025 O2 — candidate sources are the only prompt candidate input. */
  candidate_sources?: string[];
  model_id?: string;
  skill_version?: string;
  semantic_version?: string;
  sql_assertions?: SqlAssertion[];
  tool_assertions?: ToolAssertion[];
  result_assertions?: ResultAssertion[];
  context_assertions?: ContextAssertion;
  snapshot_date?: string;
  linked_quiz_questions?: string[];
  coverage?: string;
  notes?: string;
  review_status?: "active" | "needs_review";
  semantic_version_seen?: string;
  as_of_binding?: {
    kind: "yesterday" | "this_month" | "business_period";
    period?: string;
  };
  executable?: EvalExecutable;
};

export type EvalExecutableFilter = {
  field: string;
  bind: "as_of_window" | "case_value";
  value?: string;
};

export type EvalExecutable = {
  required_measures: string[];
  grain: string[];
  required_columns: string[];
  required_filters: EvalExecutableFilter[];
  reconciliation?: Array<{
    id: string;
    left: { measures: string[]; grain: string[] };
    right: { measures: string[]; grain: string[] };
    relation: "sum_equals";
    tolerance_abs?: number;
  }>;
};

export type EvalSuite = {
  eval_schema_version: 1 | 2;
  kind: "eval_suite";
  /** Globally stable ID, matches `[a-z0-9][a-z0-9_-]*`. */
  suite_id: string;
  domain: string;
  title: string;
  snapshot?: EvalSuiteSnapshot;
  runner_hints?: EvalRunnerHints;
  cases: EvalSuiteCase[];
  /** Computed (sha256 over canonical JSON). Empty before first hash. */
  suite_hash?: string;
};

// ─── Eval Result JSON (M43) ──────────────────────────────────────────────────
// Optional archive of locally-run evaluation results. See spec §6.

export type EvalResultStatus = "PASS" | "FAIL" | "SKIPPED" | "ERROR";

export type EvalResultCase = {
  case_id: string;
  status: EvalResultStatus;
  duration_ms?: number;
  sql?: string;
  actual?: Record<string, unknown>;
  expected?: Record<string, unknown>;
  failures?: string[];
  final_text?: string;
  error_message?: string;
  outcome?: EvalAnswerOutcome;
  reason?: string;
  policy_status?: "compliant" | "noncompliant" | "unchecked";
  window?: { start: string; end: string } | null;
};

export type EvalResultRunner = {
  kind: string;
  version?: string;
  model?: string;
  host?: string;
};

export type EvalAnswerOutcome = "answered_ok" | "answered_wrong" | "not_answered";

export type EvalResultImport = {
  eval_result_version: 1 | 2;
  complete?: boolean;
  role_id?: string;
  as_of?: string;
  suite_id: string;
  /** sha256:hex */
  suite_hash: string;
  domain: string;
  runner: EvalResultRunner;
  /** ISO 8601 */
  started_at: string;
  /** ISO 8601 */
  finished_at: string;
  results: EvalResultCase[];
};

export type EvalResultHashStatus = "matched" | "mismatch" | "suite_missing";

export type EvalSuiteImportDiff = {
  suiteId?: string;
  suiteHash?: string;
  added: Array<{ id: string }>;
  modified: Array<{ id: string; reason?: string }>;
  removed: Array<{ id: string }>;
  conflicts: Array<{ id?: string; code: string; path: string; message: string }>;
};

export type EvalResultImportPreview = {
  runId?: number;
  domain?: string;
  totalCases?: number;
  passCount?: number;
  failCount?: number;
  skippedCount?: number;
  errorCount?: number;
  suiteHashMatched?: boolean;
  hashStatus?: EvalResultHashStatus;
  unknownCaseIds: string[];
  unknownSuiteId?: boolean;
  warnings: string[];
};

export type EvalDriftDistribution = {
  items: Array<{
    drift: string;
    count: number;
  }>;
};

export type EvalTrendPoint = {
  date: string;
  passRate: number | null;
  runs?: number;
  lowestPassRate?: number;
  totalRuns: number;
  notAnsweredCount?: number;
  formulaLabel?: string;
};

export type EvalThreshold = {
  domain: string;
  minPassRate: number;
};

export type MonitorConfig = {
  domains: Record<string, {
    passRateYellow: number;
    passRateRed: number;
    consecutiveFailThreshold: number;
    roleIds?: string[];
  }>;
};

// ─── Catalog Reload (M14) ──────────────────────────────────────────────────────
// Static YAML-only catalog reload. No CLI subprocesses; no LLM dependency.
// The deprecated `/api/connections/:connId/ingest` alias route still
// exists for compatibility, but UI pages must use CatalogReloadRun instead of
// the M13 IngestRun shape.

/** `deferred` = Manifest 已写入但本请求跳过 catalog reload（REQ-0162 中间批）。 */
export type CatalogReloadStatus = "success" | "failed" | "deferred";

export type CatalogReloadWarning = {
  code:
    | "SCHEMA_MANIFEST_MISSING"
    | "SCHEMA_MANIFEST_EMPTY"
    | "ENABLED_TABLE_NOT_SCANNED"
    | "MANIFEST_PARSE_FAILED";
  connectionId: string;
  schema?: string;
  table?: string;
  filePath?: string;
  message: string;
};

export type CatalogReloadRun = {
  id: string;
  status: CatalogReloadStatus;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  requestedConnectionId?: string;
  requestedSchema?: string;
  connections: number;
  connectionIds: string[];
  configuredSchemas: number;
  manifestSchemas: number;
  tables: number;
  enabledTables: number;
  warnings: CatalogReloadWarning[];
  source: "static-yaml";
  deprecatedIngestAlias?: boolean;
};

export type CatalogReloadsResponse = {
  runs: CatalogReloadRun[];
  last: CatalogReloadRun | null;
  lastByConnection: Record<string, CatalogReloadRun>;
};

// ─── M17 Catalog Asset Upload (controlled YAML manifest) ───────────────────
// Self-service schema manifest upload that the analyst can run from the WebUI
// instead of handing the file to ops. The backend pins the target path to
// `semantic-layer/<connection>/_schema/<schema>.yaml`; the client never picks
// the file location. Records are stored in a bounded sidecar; YAML content
// itself is never written into the sidecar.

export type CatalogAssetKind = "schema_manifest";
export type LegacyCatalogAssetType = "schemaManifest";
export type CatalogAssetType = LegacyCatalogAssetType;

export type CatalogAssetWarningCode =
  | "EMPTY_MANIFEST"
  | "TARGET_EXISTS"
  | "TABLE_SCHEMA_MISMATCH"
  | "UNKNOWN_MANIFEST_SHAPE"
  | "PREEXISTING_SOURCE_NAME_CONFLICT";

export type CatalogAssetWarning = {
  code: CatalogAssetWarningCode;
  message: string;
  table?: string;
};

export type CatalogAssetErrorCode =
  | "UNKNOWN_CONNECTION"
  | "SCHEMA_NOT_CONFIGURED"
  | "ASSET_KIND_REQUIRED"
  | "ASSET_KIND_UNSUPPORTED"
  | "ASSET_KIND_ROUTE_MISMATCH"
  | "INVALID_ASSET_TYPE"
  | "INVALID_FILENAME"
  | "FILE_TOO_LARGE"
  | "YAML_PARSE_FAILED"
  | "INVALID_MANIFEST"
  | "SCHEMA_MANIFEST_EXPECTED"
  | "SEMANTIC_OVERLAY_EXPECTED"
  | "OVERLAY_FIELD_IN_MANIFEST"
  | "MANIFEST_SHAPE_IN_OVERLAY"
  | "PATH_NOT_ALLOWED"
  | "ASSET_NOT_FOUND"
  | "DUPLICATE_SOURCE_NAME";

export type CatalogAssetError = {
  code: CatalogAssetErrorCode;
  message: string;
};

/** P1-64 — final-set sourceName conflict object from catalog validate. */
export type CatalogAssetSourceNameConflictEntry = {
  targetPath: string;
  schema: string;
  physicalTable: string;
  sourceName: string;
};

export type CatalogAssetSourceNameConflict = {
  sourceName: string;
  entries: CatalogAssetSourceNameConflictEntry[];
  involvesCandidate: boolean;
  suggestedSourceName?: string;
};

export type CatalogAssetValidateRequest = {
  connectionId: string;
  schema: string;
  assetKind?: CatalogAssetKind;
  assetType?: LegacyCatalogAssetType;
  filename: string;
  content: string;
};

export type CatalogAssetValidateResponse = {
  valid: boolean;
  connectionId: string;
  schema: string;
  assetKind: CatalogAssetKind;
  assetType: CatalogAssetType;
  targetPath: string;
  exists: boolean;
  originalFilename: string;
  sizeBytes: number;
  sha256: string;
  tables: number;
  tableNames: string[];
  warnings: CatalogAssetWarning[];
  errors: CatalogAssetError[];
  /** P1-64 — empty array when no conflicts; includes unrelated old conflicts as diagnostics. */
  sourceNameConflicts: CatalogAssetSourceNameConflict[];
};

export type CatalogAssetUploadRequest = CatalogAssetValidateRequest & {
  confirmOverwrite?: boolean;
  /** REQ-0162：为 true 时写盘后跳过 reloadCatalog，reload.status=deferred。 */
  deferCatalogReload?: boolean;
};

export type CatalogAssetUploadRecord = {
  id: string;
  createdAt: string;
  connectionId: string;
  schema: string;
  assetKind: CatalogAssetKind;
  assetType: CatalogAssetType;
  targetPath: string;
  originalFilename: string;
  sizeBytes: number;
  sha256: string;
  tables: number;
  overwritten: boolean;
  warnings: CatalogAssetWarning[];
  reloadRunId?: string;
};

export type CatalogAssetUploadResponse = {
  uploaded: true;
  record: CatalogAssetUploadRecord;
  validation: CatalogAssetValidateResponse;
  reload: CatalogReloadRun;
};

export type CatalogAssetUploadsResponse = {
  records: CatalogAssetUploadRecord[];
  lastBySchema: Record<string, CatalogAssetUploadRecord>;
};

export type CatalogSchemaManifestReadResponse = {
  connectionId: string;
  schema: string;
  assetKind: CatalogAssetKind;
  assetType: CatalogAssetType;
  targetPath: string;
  filename: string;
  content: string;
  sizeBytes: number;
  sha256: string;
};

// ─── M19 Semantic Asset Self-Service Publish And Export ────────────────────
// Analyst-driven upload of multi-file semantic asset packages: schema
// manifests (`semantic-layer/<conn>/_schema/<schema>.yaml`) and semantic
// source overlays (`semantic-layer/<conn>/<source>.yaml`). The backend
// computes every target path, refuses paths from the client, and the
// publish pipeline never shells out before a staging-validate gate passes.

export type SemanticAssetKind =
  | "schemaManifest"
  | "semanticSource"
  | "wiki"
  | "eval"
  | "caliberBinding"
  /** REQ-030-012 — Source 级字段暴露台账 */
  | "fieldExposure";

export type SemanticAssetWarningCode =
  | "TARGET_EXISTS"
  | "EMPTY_MANIFEST"
  | "TABLE_SCHEMA_MISMATCH"
  | "UNKNOWN_MANIFEST_SHAPE"
  | "PUBLISH_LOCKED"
  | "STRIPPED_MANIFEST_COLUMN_KEYS"
  /** P1-91 D2 — semanticSource 的 sourceName 命中既有 Schema Manifest 表键。 */
  | "MANIFEST_SHADOW"
  | "QUERY_BIND_REF_UNKNOWN"
  | "QUERY_BIND_MANIFEST_EXPR"
  | "QUERY_BIND_DIALECT_HINT"
  | "QUERY_BIND_IMPORT_DROPPED"
  | "QUERY_BIND_TABLE_MISSING"
  | "QUERY_BIND_COLUMN_MISSING";

/** REQ-0126 — structured query-bind exposure on validate / publish snapshot。 */
export type QueryBindRisk = {
  code: SemanticAssetWarningCode;
  message: string;
  connectionId: string;
  sourceName: string;
  schema?: string;
  physicalTable?: string;
};

export type SemanticAssetErrorCode =
  | "UNKNOWN_CONNECTION"
  | "SCHEMA_NOT_CONFIGURED"
  | "DUPLICATE_FILENAME"
  | "INVALID_FILENAME"
  | "FILE_TOO_LARGE"
  | "PACKAGE_PARSE_FAILED"
  | "YAML_PARSE_FAILED"
  | "INVALID_MANIFEST"
  | "UNSAFE_SOURCE_NAME"
  | "OVERLAY_MISSING_TABLE"
  | "UNKNOWN_SHAPE"
  | "PATH_NOT_ALLOWED"
  | "VALIDATION_SNAPSHOT_NOT_FOUND"
  | "VALIDATION_GATE_FAILED"
  /**
   * P1-91 D2 — semanticSource 的 sourceName 与 Schema Manifest 表同名：
   * 落盘将整体替换 manifest 定义（standalone shadow），未带 allowManifestShadow 确认时阻断。
   */
  | "OVERLAY_MANIFEST_CONFLICT"
  /** REQ-0126 D4 — query-bind 风险未确认。 */
  | "QUERY_BIND_ACK_REQUIRED"
  | "PUBLISH_IN_PROGRESS";

export type SemanticAssetWarning = {
  code: SemanticAssetWarningCode;
  message: string;
  filePath?: string;
};

export type SemanticAssetError = {
  code: SemanticAssetErrorCode;
  message: string;
  filePath?: string;
  line?: number;
  column?: number;
};

export type SemanticAssetFilePreview = {
  originalFilename: string;
  kind: SemanticAssetKind;
  targetPath: string;
  exists: boolean;
  sizeBytes: number;
  sha256: string;
  connectionId?: string;
  schema?: string;
  sourceName?: string;
  physicalTable?: string;
  warnings: SemanticAssetWarning[];
};

export type SemanticAssetChangedSource = {
  connectionId: string;
  sourceName: string;
};

export type SemanticAssetValidateRequest = {
  files: Array<{ filename: string; content: string }>;
  packages?: Array<{ filename: string; contentBase64: string }>;
  defaultConnectionId?: string;
  defaultSchema?: string;
};

export type SemanticAssetValidateResponse = {
  valid: boolean;
  validationId: string;
  files: SemanticAssetFilePreview[];
  changedSources: SemanticAssetChangedSource[];
  diff: string;
  warnings: SemanticAssetWarning[];
  errors: SemanticAssetError[];
  /** REQ-0126 — machine-readable query-bind 摘要（与 warning 同族，可单独消费）。 */
  queryBindRisks?: QueryBindRisk[];
  riskDigest?: string;
};

export type SemanticAssetReleaseStatus =
  | "blocked"
  | "promoting"
  | "promote_failed"
  | "reindexing"
  | "published"
  | "reindex_failed";

export type SemanticAssetReleaseFile = {
  targetPath: string;
  kind: SemanticAssetKind;
  sha256: string;
  overwritten: boolean;
};

export type SemanticAssetValidationRow = {
  connectionId: string;
  sourceName: string;
  ok: boolean;
  exitCode: number;
  stdout?: string;
  stderr?: string;
  issues: Array<{ message: string; filePath?: string; line?: number; column?: number }>;
};

export type SemanticAssetReindexRecord = {
  ok: boolean;
  exitCode: number;
  stdout?: string;
  stderr?: string;
};

export type SemanticAssetReleaseTrigger = "webui_publish" | "webui_manual_reindex" | "webui_restore" | "mcp_publish";

export type SemanticAssetReleaseRecord = {
  id: string;
  createdAt: string;
  actor: string;
  status: SemanticAssetReleaseStatus;
  trigger?: SemanticAssetReleaseTrigger;
  connectionIds: string[];
  files: SemanticAssetReleaseFile[];
  changedSources: SemanticAssetChangedSource[];
  diff?: string;
  validation: {
    ok: boolean;
    results: SemanticAssetValidationRow[];
  };
  reindex?: SemanticAssetReindexRecord;
  /** Spec 162 SC-24 — contract violations that blocked the release. */
  contractGate?: {
    blocking?: Array<{
      checkId: string;
      filePath?: string;
      message: string;
    }>;
  };
  /** Lucy v0.25 L25-11 §7.1 — a recovery obligation is open for this release. */
  recoveryRequired?: boolean;
  /**
   * Lucy v0.25 L25-11 §7.1 — whether the activation is CONFIRMED.
   * A legacy `published` record is never upgraded to `confirmed`.
   */
  activationStatus?: "unconfirmed" | "confirmed" | "unknown";
  /** The index attempt that produced the current status. */
  attemptId?: string;
  /** The plan digest the confirmation was bound to. */
  planDigest?: string;
  /**
   * P1-91 D2 — 同名覆盖（allowManifestShadow）确认放行后随响应返回的
   * shadow 警示，含删除端点清理指引。
   */
  shadowWarnings?: Array<{ code: string; message: string; filePath?: string }>;
  /** The batch this release came from. */
  batchId?: string;
  /** The scope snapshot this release came from. */
  scopeId?: string;
  /** L25-15 — this batch's pre-write snapshot. Missing means unknown. */
  snapshotId?: string;
  restoreOfReleaseId?: string;
  restoreSourceSnapshotId?: string;
  restorePlanDigest?: string;
  /** When true, public copy must say 生效待确认. */
  terminalAuditPending?: boolean;
  /**
   * REQ-0148 — 问数面装载状态，与 activationStatus 并列。缺字段读作
   * unknown（对外显示问数面未核验）。
   */
  executionRecoveryPending?: boolean;
  semanticExecutionStatus?: "unconfirmed" | "confirmed" | "failed" | "unknown";
  /** REQ-0148 — 问数面装载结算的窗口与确认集事实。缺省表示旧记录。 */
  semanticExecution?: {
    revision?: string;
    results?: Record<string,{status:"confirmed"|"retired"|"pending"|"failed";reason?:string}>;

    changedSources: string[];
    describedSources: string[];
    describedTotal: number;
    readbackTruncated?: boolean;
    reloadRequestId?: string;
    windowStartedAt?: string;
    windowFinishedAt?: string;
    lastAttemptAt?: string;
    detail?: string;
  };
  /** L25-15 — force rebuild when the batch's semantic deletion set is not empty. */
  reindexMode?: "incremental" | "force";
  recoveryJournalId?: string;
  /** L25-15 — the index range confirmation object of a restore batch. */
  restoreIndexScope?: {
    scope: string[];
    /** The restore write set — excluded from the drift list, like the preview. */
    restoreWriteSet: string[];
    mirrorSyncWriteSet: Array<{
      contentRelPath: string;
      contentDigest: string | null;
      siblingDigest: string | null;
    }>;
    reindexMode: "incremental" | "force";
    scopeDigest: string;
  };
  /** REQ-0286 D1 — zero-change manual reconfirmation metadata. */
  reconfirmationMode?: "generation_reconfirmed_no_content_change" | "content_updated";
  summaryMessage?: string;
  previousGeneration?: number;
  newGeneration?: number;
  updatedCount?: number;
  deletedCount?: number;
};

export type SemanticAssetReleasesResponse = {
  records: SemanticAssetReleaseRecord[];
  /** Total matching records before limit/offset (Spec 113). */
  total: number;
};

export type SemanticAssetReleaseStatusResponse = {
  release: SemanticAssetReleaseRecord;
};

export type SemanticAssetPublishRequest = {
  validationId: string;
  /** @deprecated L25-11 §7.2 — the plan digest replaces the global boolean. */
  confirmOverwrite?: boolean;
  /** The digest of the complete plan the operator confirmed. */
  planDigest?: string;
  /** The exact overwrite set the confirmation covers. */
  overwriteTargets?: string[];
  /** The client idempotency key. */
  idempotencyKey?: string;
  /** REQ-0126 D4 — 治理方确认承担 query-bind 风险（确认 ≠ 已验证可查）。 */
  acknowledgeQueryBindRisk?: boolean;
  /** P1-91 D2 — 同名 standalone shadow 覆盖确认。 */
  allowManifestShadow?: boolean;
};

export type SemanticAssetPublishResponse = {
  accepted: boolean;
  release: SemanticAssetReleaseRecord;
};

// ─── Lucy v0.25 / L25-11: the semantic batch loop ───────────────────────────

/** The full table identity — never a bare table name (L25-11 §4.1). */
export type SemanticTableIdentity = {
  connectionId: string;
  schema: string;
  table: string;
};

export type SemanticScopeResponse = {
  scopeId: string;
  createdAt: string;
  expiresAt: string;
  baselineDigest: string;
  refs: string[];
  dependencies: string[];
  targets: Array<{ path: string; digest: string | null; identity: SemanticTableIdentity | null }>;
  dependencyTargets: Array<{ path: string; digest: string | null; identity: SemanticTableIdentity | null }>;
};

export type SemanticMaintenanceExportResponse = {
  packageKind: "semantic-maintenance-package/v1";
  exportId: string;
  filename: string;
  sizeBytes: number;
  sha256: string;
  downloadUrl: string;
  scopeId: string;
  baselineDigest: string;
  expiresAt: string;
  selected: SemanticTableIdentity[];
  dependencies: SemanticTableIdentity[];
  includedFiles: string[];
  entryCount: number;
};

export type SemanticBatchCheckRequest = {
  scopeId: string;
};

export type SemanticBatchCheckAccepted = {
  operationId: string;
  taskId: string;
  scopeId: string;
  status: string;
  selectedCount: number;
  dependencyCount: number;
};

export type SemanticVerdict = "passed" | "failed" | "not_run" | "stale";

export type SemanticExecutionEvidence =
  | "not_applicable"
  | "evidence_available"
  | "blocked_evidence"
  | "unknown";

export type SemanticTableCheckResult = {
  identity: SemanticTableIdentity;
  verdict: SemanticVerdict;
  severity: "blocking" | "warning" | "info";
  reasons: Array<{ code: string; message: string; severity: "blocking" | "warning" | "info" }>;
  layers: {
    scopeInput: { verdict: SemanticVerdict; reasons: unknown[] };
    semantics: { verdict: SemanticVerdict; reasons: unknown[] };
    completeness: {
      hasDescription: boolean;
      hasGrain: boolean;
      columnCount: number;
      describedColumnCount: number;
      measureCount: number;
      segmentCount: number;
    };
    executionEvidence: { status: SemanticExecutionEvidence; note: string };
  };
  durationMs: number;
};

export type SemanticBatchSummary = {
  selected: number;
  passed: number;
  failed: number;
  notRun: number;
  stale: number;
  dependencies: number;
};

export type SemanticBatchOperation = {
  operationId: string;
  taskId: string;
  scopeId: string;
  status: "queued" | "running" | "completed" | "cancelled" | "failed";
  cancelled: boolean;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  baselineDigest: string;
  summary: SemanticBatchSummary;
  results: SemanticTableCheckResult[];
  reportJsonUrl?: string;
  reportCsvUrl?: string;
  cancelRequested?: boolean;
  alreadyTerminal?: boolean;
};

/**
 * The COMPLETE publish plan of a staged batch (L25-11 §3.2 / §7.2).
 *
 * It covers this batch's candidates AND the pending disk changes that would be
 * indexed together with them — the index is batch-wide, so a partial view
 * would misrepresent the effect.
 */
export type SemanticBatchPlanResponse = {
  validationId: string;
  batchId: string;
  scopeId: string;
  planDigest: string;
  candidateDigest: string;
  candidates: Array<{
    targetPath: string;
    identity: SemanticTableIdentity | null;
    expectedDigest: string | null;
    overwrite: boolean;
  }>;
  unrelatedDiskChanges: Array<{ targetPath: string; expectedDigest: string | null }>;
  overwriteSet: string[];
  effectiveTargets: string[];
  dependencies: SemanticTableIdentity[];
  readonlyDependencies: SemanticTableIdentity[];
  /**
   * Spec `lucy-20261030-publish-workbench-three-column-spec.md` §6 — the
   * staged batch carries the SAME impact model the regular sync uses, so the
   * confirm side panel explains both with one set of rules.
   */
  impact?: PublishImpact;
  queryBindRisks?: QueryBindRisk[];
  riskDigest?: string;
  capacity?: MultiYamlCapacityAssessment;
};

/** The staged state of an imported maintenance package (L25-11 §5 / §7.2). */
export type SemanticBatchStaging = {  valid: boolean;
  validationId: string;
  batchId: string;
  status: "staged" | "no_change";
  noChange: boolean;
  scopeId: string;
  exportId: string;
  candidateDigest: string;
  planDigest: string;
  targetDigests: Array<{ path: string; digest: string | null }>;
  overwriteSet: string[];
  dependencies: SemanticTableIdentity[];
  readonlyEntries: Array<{ packagePath: string; identity: SemanticTableIdentity }>;
  files: SemanticAssetFilePreview[];
  changedSources: SemanticAssetChangedSource[];
  diff: string;
  warnings: SemanticAssetWarning[];
  errors: SemanticAssetError[];
  queryBindRisks?: QueryBindRisk[];
  riskDigest?: string;
};

export type SemanticAssetManualReindexResponse = {
  id?: string;
  force: boolean;
  startedAt: string;
  finishedAt: string;
  reindex: SemanticAssetReindexRecord;
  /** The content version after the sync — the workbench refreshes from it. */
  pendingDigest?: string;
  baselineState?: PublishBaselineState;
  baselineGeneration?: number;
  /** REQ-030-025 O3 — real Eval domain ids mapped from the sync impact. */
  evalDomains?: string[];
  /** Advisory post-publish smoke enqueue summary (never a publish gate). */
  publishSmoke?: {
    domains: string[];
    enqueued: Array<{ domain: string; runId: number; caseIds: string[] }>;
    skipped: Array<{ domain: string; reason: string; totalCases: number }>;
    failed: Array<{ domain: string; error: string }>;
  };
};

export type SemanticAssetExportRequest = {
  scope?: { connectionId?: string; schema?: string };
  includeWiki?: boolean;
  includeEvals?: boolean;
  includeSkills?: boolean;
  includeSanitizedKtxYaml?: boolean;
};

export type SemanticAssetExcludedFile = {
  path: string;
  reason: string;
};

export type SemanticAssetExportResponse = {
  exportId: string;
  filename: string;
  sizeBytes: number;
  sha256: string;
  downloadUrl: string;
  includedFiles: string[];
  excludedFiles: SemanticAssetExcludedFile[];
};
