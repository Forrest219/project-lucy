import { readyBusinessSources } from "./acl.js";
/**
 * Lucy v0.25 (L25-14 §3.2 / §5.2 / §5.3 / §14.2) — final-row-constraint preview (R2).
 *
 * Authority: docs/specs/lucy-20261022-v2p5-row-permission-management-spec.md
 *   §3.2 (R2 最终行约束预览), §5.2 (最终行约束计算), §5.3 (保存前校验、预览与审计闭环),
 *   §14.2 (预览确认合同与共享发布窗口), §14.5 (全局展示并集与逐 Agent 实际 Role Set),
 *   §9 (V08–V13).
 *
 * Contract:
 * - The preview input is the IN-MEMORY CANDIDATE (the draft overlaid on the current
 *   configuration). The old configuration is never read to produce the result, and
 *   nothing is written to disk.
 * - The candidate is compiled through the runtime's own compile path
 *   (`compileRoleForPreview` / `resolvePreviewAgentFinalRows` → the SAME
 *   `compileRoleFromArguments` + capability build/dedupe + constraints +
 *   final-rows helpers `resolveEffectivePermissions` runs), so the preview and
 *   the runtime share one permission algebra. REQ-0172 Day-0: the per-Agent
 *   resolution retains ONLY each identity's final rows for the phase — the
 *   full per-subject permission graph (capabilities × tools, snapshot hash,
 *   resolvedJson, per-Agent diagnostic traces) is NOT materialized into the
 *   session — and (memory repair) even those final rows are retained LEANLY
 *   (one phase-shared resolution per exact-ordered unconstrained Role Set +
 *   membership/sparse compression, see `traverseSessionTables`), which is
 *   what keeps one wide-Role editor preview inside the control-plane process
 *   budget.
 * - The display keeps the DNF shape: the union across Roles is OR-of-AND and is
 *   never flattened into a single AND. Two restricted Roles preview as two OR
 *   branches; only an actual `all` branch makes the union `all`.
 * - The affected table set is COMPLETE: it is derived from the before / after
 *   configuration and the Agent Role Sets, never from the tables the client
 *   happened to expand.
 * - A confirmation is signed ONLY when EVERY affected table produced its final
 *   row constraints (spec §14.2.1).
 */
import { computeCandidateDigest } from "../config-digest.js";
import { yieldToEventLoop } from "../admin/yield-slices.js";
import {
  buildAgentMeta,
  buildAdminPermissionContext,
  compileRoleForPreview,
  readLastCompileSliceMaxMs,
  roleCompileDefinitionKey,
  roleIdSensitiveRole,
  computePolicyVersion,
  createPreviewRoleCompileMemo,
  resolvePreviewAgentFinalRows,
  unconstrainedRoleSetKey,
  type AdminPermissionContext,
  type RoleCompileMemo,
  type SourceMapEntry
} from "./acl.js";
import { getAccessConfig, type AccessConfig } from "./identity.js";
import {
  createRowPolicyCatalogPhase,
  disposeRowPolicyCatalogPhase,
  loadSourceFieldCatalogWithProvenance,
  resolveServerCatalogCapability,
  type RowPolicyCatalogPhase,
  type RowPolicyCatalogStage,
  type RowPolicyCatalogStatus,
  type RowPolicyCatalogResult,
  type RowPolicyTableIdentity
} from "./row-policy-catalog.js";
import type { ResolvedCatalogAdapterCapabilities } from "./row-policy-capability.js";
import { mergeRowGrants, type RowGrant } from "./row-policy.js";
import {
  constraintsSourceKey,
  enforceFinalRowsLimits,
  lookupFinalRows,
  type CapabilitySourceRef
} from "./agent-constraints.js";
import {
  digestCompileInputs,
  digestImpact,
  describeRowPolicyPreviewRejection,
  hasExplicitPreviewProofField,
  normalizeAffectedAgentIds,
  normalizeAffectedTables,
  parseRowPolicyConfirmation,
  rowPolicyTableKey,
  sharedPreviewProofLifecycle,
  ROW_POLICY_CONFIRMATION_VOCABULARY_VERSION,
  type PreviewProofClaimFailureReason,
  type PreviewProofObjectRef,
  type PreviewProofOperation,
  type PreviewProofTerminal,
  type RowPolicyConfirmationTable,
  type RowPolicyPreviewConfirmation,
  type RowPolicyPreviewRejectionReason
} from "../admin/row-policy-confirmation.js";
import {
  computeRoleBaseObjectVersion,
  serializeBaseObjectVersion,
  type BaseObjectVersion
} from "../admin/access-object-version.js";
import type { YamlRole } from "../admin/access-config.js";
import {
  confirmExactCurrentProof,
  resolveRowPolicyAuthorityEvidence,
  type AuthoritativeCompositeVerdict,
  type FenceManagedAnswer,
  type PermissionAuthorityBinding
} from "../admin/row-policy-authority-generation.js";
import type { ConnectionCapabilitySnapshotRegistry } from "../admin/connection-capability-snapshot.js";
import type { PublishAuthorityReadOptions, PublishAuthorityVerdict } from "../publish-authority.js";

/** The table a preview is computed for: connection / schema / table. */
export interface RowPolicyPreviewTableKey {
  connectionId: string;
  schema: string;
  sourceName: string;
}

function normalizeRef(value: string): string {
  return value.trim().toLowerCase();
}

/** One Role's contribution to the table's union. */
export interface PreviewRoleGrant {
  roleId: string;
  /** This Role's row grant for the table. Absent when the Role does not grant it. */
  grant?: RowGrant;
  /** Compile failure for this Role → the table preview fails closed. */
  error?: string;
}

/** One Agent's runtime product for the table's intersection. */
export interface PreviewAgentInput {
  agentId: string;
  /** The Agent's FinalRows by source (the runtime product of `compileFinalRowsBySource`). */
  finalRowsBySource?: Record<string, RowGrant>;
}

export interface RowPolicyPreviewResult {
  tableKey: RowPolicyPreviewTableKey;
  /**
   * The union across ALL Roles that allow the table (OR).
   *
   * Spec §14.5: this is the MANAGEMENT DISPLAY only. Each Agent's FinalRows is
   * computed from that Agent's ACTUAL Role Set — the global union must never be
   * handed to an Agent.
   */
  effectiveRowGrant: RowGrant;
  /** The Roles that contributed a branch to the union. */
  roleIds: string[];
  /** Per-Agent final rows: the union AND the Agent's personal row limits. */
  finalRowsByAgent: Array<{ agentId: string; finalRows: RowGrant }>;
  /** DNF shape. The union is never flattened into one AND condition. */
  displayShape: "OR-of-AND";
}

/**
 * Spec §5.2 — final row constraints for one table.
 *
 * 1) Union across Roles (OR). The empty unit is "no grant", NEVER `all`: two
 *    restricted Roles must preview as two OR branches, and only a real `all`
 *    branch makes the union `all`.
 * 2) Per Agent: the runtime's FinalRows — the union AND the Agent's personal row
 *    limits — looked up with `lookupFinalRows`.
 */
export function computeFinalRowsForTable(
  tableKey: RowPolicyPreviewTableKey,
  roles: PreviewRoleGrant[],
  agents: PreviewAgentInput[]
): { ok: true; preview: RowPolicyPreviewResult } | { ok: false; reason: string } {
  let effective: RowGrant | undefined;
  const roleIds: string[] = [];
  for (const role of roles) {
    if (role.error) return { ok: false, reason: role.error };
    if (!role.grant) continue;
    effective = effective === undefined ? role.grant : mergeRowGrants(effective, role.grant);
    roleIds.push(role.roleId);
  }
  if (effective === undefined) {
    // No Role grants this table. That is NOT 「行权限：全部行」.
    return { ok: false, reason: "row_policy_no_applicable_grant" };
  }

  const sourceKey = constraintsSourceKey(tableKey.connectionId, tableKey.sourceName);
  const finalRowsByAgent = [];
  for (const agent of agents) {
    const own = agent.finalRowsBySource?.[sourceKey];
    if (!own) {
      return { ok: false, reason: "row_policy_no_applicable_grant" };
    }
    finalRowsByAgent.push({
      agentId: agent.agentId,
      finalRows: lookupFinalRows(agent.finalRowsBySource, tableKey.connectionId, tableKey.sourceName, own)
    });
  }

  return {
    ok: true,
    preview: {
      tableKey,
      effectiveRowGrant: effective,
      roleIds,
      finalRowsByAgent,
      displayShape: "OR-of-AND"
    }
  };
}

export interface RowPolicyPreviewCatalogSummary {
  status: RowPolicyCatalogStatus;
  catalogLoaded: boolean;
  stage?: RowPolicyCatalogStage;
  reason?: string;
  manifestPathDigest?: string;
  /** Digest of the Manifest CONTENT — part of the compile-inputs digest. */
  manifestContentDigest?: string;
  /** Digest of the overlay CONTENT — part of the compile-inputs digest. */
  overlayContentDigest?: string;
  /** The server-resolved catalog capability for this connection. */
  catalogCapability?: string;
  catalogCapabilityReason?: string;
}

export interface RowPolicyPreviewRequest {
  /** The control plane supplies one verified WAL snapshot for the complete standalone preview. */
  authorityBaseline?: { config: AccessConfig; version: string };
  /** The Role the draft belongs to. */
  roleId: string;
  /** The candidate Role (draft). When absent the committed Role is previewed. */
  role?: unknown;
  /**
   * Spec §14.2.1 — the candidate is the configuration with this Role removed.
   * Used by Role deletion. It is not an overlay of a replacement Role.
   */
  removeRole?: boolean;
  /**
   * The tables the caller is interested in. By default the COMPLETE impact
   * set is derived and these identities do not narrow the walk. `requestedOnly`
   * is the display exception: catalog reads and traversal cover only this list.
   */
  tables: Array<{ connection: string; schema: string; name: string }>;
  /**
   * REQ-0172 (B-1): when present AND the preview fully succeeds, mint a
   * `previewProof` onto the confirmation. Absent → the legacy confirmation
   * object (no proof field), and the save path stays strict recompute.
   */
  proof?: RowPolicyPreviewProofOptions;
  /**
   * REQ-0172 Day-0 — cooperative abort probe (true once the requesting client
   * is gone). A superseded/disconnected preview stops fanning out; the preview
   * is read-only, so abandoning it mid-phase is always safe. The locked save
   * path never threads a probe.
   */
  clientGone?: () => boolean;
  /**
   * Confirmation-only mode (opt-in for callers that consume NOTHING but
   * `ok` / `confirmation` / the failure summary — the Role detail page). The
   * traversal is the SAME complete one: every affected table and reachable
   * Agent is still validated in the same order and the confirmation (and any
   * proof) is minted from the same session digests. Only the retention
   * changes: the N×M per-table display structs are not kept, `tables`
   * returns EMPTY, and a not-fully-successful preview reports its first
   * rejection via `failure`.
   */
  confirmationOnly?: boolean;
  /**
   * Display scope (opt-in). When true, field-catalog reads and traversal
   * cover ONLY `tables`. No confirmation and no previewProof are minted: a
   * partial walk must not sign the complete-impact contract. Ignored when
   * `confirmationOnly` is set — that path stays the complete walk the save
   * and delete proofs require.
   */
  requestedOnly?: boolean;
  /**
   * REQ-0172 W2a follow-up — optional caller-owned request-scoped window for
   * THIS standalone preview. When supplied, the session SHARES it (through
   * `buildRowPolicyPreviewSession`'s existing `window` parameter) instead of
   * opening a second window, so the preview route's pre-preview role
   * normalization compile (`normalizeRoleForSave` ← the window's
   * `roleCompileMemo`) and the session's candidate compile / catalog reads
   * charge ONE memo and ONE manifest phase for the same candidate. One window
   * per validated preview HTTP request ONLY: never shared across requests,
   * write phases or actor identities, and dropped with the request. Omitting
   * it keeps the historical per-call standalone window (legacy callers,
   * behavior unchanged).
   */
  window?: RowPolicyPreviewWindow;
}

/**
 * REQ-0172 B-2 — fence-owned inputs for managed mint. When publish +
 * connection + content fences all answer `managed` and the permission /
 * capability / publish legs prove, the mint embeds `encodeAuthorityProof`.
 * Otherwise the mint stays authority-less (honest strict_recompute). Never
 * fabricates `managed`; ALS locks alone cannot invent content immutability.
 */
export interface RowPolicyPreviewAuthorityMintOptions {
  connectionIds: readonly string[];
  permission: PermissionAuthorityBinding;
  publishFenceManaged?: FenceManagedAnswer;
  connectionFenceManaged?: FenceManagedAnswer;
  /** Protected immutable content fence. Default honest answer is not_managed. */
  contentFenceManaged?: FenceManagedAnswer;
  capabilityRegistry?: ConnectionCapabilitySnapshotRegistry;
  publishVerdict?: PublishAuthorityVerdict;
  publish?: PublishAuthorityReadOptions;
}

/** The route-derived identity a proof mint binds on top of the session digests. */
export interface RowPolicyPreviewProofOptions {
  operation: PreviewProofOperation;
  /** Required exactly for `role.copy`: the source Role id. */
  copySourceRoleId?: string;
  projectId: string;
  actorAccountId: string;
  actorIdentityId: string;
  /**
   * REQ-0172 B-2 — optional server-held authority proof token from
   * `encodeAuthorityProof` / `mintAuthorityProofFromSnapshot`. Absent → mint
   * stores null authority evidence → save stays on strict recompute until a
   * producer can prove the composite under exclusive fences.
   * When both this and {@link authorityMint} are set, the explicit token wins.
   */
  authorityProof?: string | null;
  /**
   * REQ-0172 B-2 — managed-mint inputs. Resolved under honest fence answers
   * (ALS or explicit). Unmanaged fences → null authorityProof.
   */
  authorityMint?: RowPolicyPreviewAuthorityMintOptions;
}

export interface RowPolicyPreviewTableOutcome {
  tableKey: RowPolicyPreviewTableKey;
  /** The table identity as the Admin asked for it (case preserved). */
  requested: { connection: string; schema: string; name: string };
  catalog: RowPolicyPreviewCatalogSummary;
  preview?: RowPolicyPreviewResult;
  error?: { code: string; message: string; reason: string };
}

export interface RowPolicyDisabledSkippedAgent {
  agentId: string;
  agentName: string;
}

export interface RowPolicyPreviewOutcome {
  ok: boolean;
  /** REQ-0260 HWS-02 — digest of THIS Role's candidate (not the whole document). */
  candidateDigest: string;
  /** The policy version the preview was based on; a changed baseline needs a fresh preview. */
  basePolicyVersion: string;
  /**
   * The save confirmation. Present ONLY when every affected table produced its
   * final row constraints (spec §14.2.1).
   */
  confirmation?: RowPolicyPreviewConfirmation;
  /**
   * Confirmation-only mode (`request.confirmationOnly`): the first table that
   * does not accept a confirmation — the same snapshot the strict recompute
   * reports for the same candidate. Absent in display mode and when the
   * preview fully succeeded.
   */
  failure?: {
    table: { connection: string; schema: string; name: string };
    error: { code: string; message: string; reason: string };
  };
  /** Number of disabled Agents skipped from preview impact & traversal (REQ-0294). */
  disabledSkippedCount: number;
  /** Disabled Agents skipped from preview impact & traversal, sorted ascending by agentId (REQ-0294). */
  disabledSkippedAgents: RowPolicyDisabledSkippedAgent[];
  /**
   * The per-table display outcomes, one per affected table. EMPTY when the
   * request opted into `confirmationOnly` (the display structs were not
   * retained); the complete impacted table/Agent coverage is carried by the
   * session digests and the confirmation.
   */
  tables: RowPolicyPreviewTableOutcome[];
}

// ─── the complete impact surface ────────────────────────────────────────────────

/**
 * One candidate Role compiled through the runtime's own compile path.
 *
 * The impact surface and the final preview MUST talk about the same grants, so
 * the compilation happens exactly once per session and is shared by both.
 */
export interface CompiledRole {
  /**
   * REQ-0172 Day-0 / Batch-0 — source-keyed grants (NOT Tools×Sources). Absent
   * when the Role failed to compile. Preview attribution and limit checks only
   * need per-source rowGrant.
   */
  sourceRefs?: CapabilitySourceRef[];
  /** The compile failure. Present → the Role grants nothing provable. */
  error?: string;
}

/** The complete affected surface of a Role change. */
export interface RowPolicyImpact {
  tables: RowPolicyConfirmationTable[];
  agentIds: string[];
  /** Disabled Agents holding granting Roles skipped from impact & traversal (REQ-0294). */
  disabledSkippedAgents: RowPolicyDisabledSkippedAgent[];
  dependencies?: unknown;
}

type SelectorLike = {
  connection?: string;
  schema?: string;
  names?: string[];
  prefix?: string;
};

type RoleLike = {
  allow?: {
    connections?: string[];
    source_scope?: "catalog_bound" | "all_business_catalog";
    tableSelectors?: SelectorLike[];
  };
};

function roleIdsOf(user: { roles?: unknown; role?: unknown }): string[] {
  if (Array.isArray(user.roles)) {
    return user.roles.filter((value): value is string => typeof value === "string");
  }
  if (typeof user.role === "string" && user.role.trim()) return [user.role.trim()];
  return [];
}

/**
 * Every table a Role grants, expanded through the SAME source map and the SAME
 * enabled-table range the runtime uses.
 */
function tablesGrantedByRole(
  role: RoleLike | undefined,
  context: AdminPermissionContext
): RowPolicyConfirmationTable[] {
  const out: RowPolicyConfirmationTable[] = [];
  const allow = role?.allow;
  if (!allow) return out;

  if (allow.source_scope === "all_business_catalog") {
    return readyBusinessSources(context).map(({ connectionId, schema, sourceName }) => ({ connectionId, schema, sourceName }));
  }
  if (allow.source_scope === "catalog_bound") {
    const declared = (allow.connections ?? []).map(normalizeRef);
    const wildcard = declared.includes("*");
    for (const entry of context.sourceMap.forward.values()) {
      if (!wildcard && !declared.includes(entry.connectionId)) continue;
      const enabled = context.enabledTables.get(entry.connectionId);
      if (!enabled || !enabled.has(normalizeRef(entry.physicalTable))) continue;
      out.push({
        connectionId: entry.connectionId,
        schema: entry.schema,
        sourceName: entry.sourceName
      });
    }
    return out;
  }

  for (const selector of allow.tableSelectors ?? []) {
    const connection = selector.connection ? normalizeRef(selector.connection) : undefined;
    const schema = selector.schema ? normalizeRef(selector.schema) : "";
    if (Array.isArray(selector.names) && selector.names.length > 0) {
      for (const name of selector.names) {
        out.push({ connectionId: connection ?? "", schema, sourceName: normalizeRef(name) });
      }
    }
    if (typeof selector.prefix === "string" && selector.prefix.trim()) {
      const prefix = normalizeRef(selector.prefix);
      for (const entry of context.sourceMap.forward.values()) {
        if (connection && entry.connectionId !== connection) continue;
        if (schema && entry.schema !== schema) continue;
        if (!entry.sourceName.startsWith(prefix)) continue;
        out.push({
          connectionId: entry.connectionId,
          schema: entry.schema,
          sourceName: entry.sourceName
        });
      }
    }
  }
  return out;
}

/**
 * Resolve a declared table identity onto the RUNTIME schema.
 *
 * The runtime reads the Manifest under the schema the source map carries, so the
 * impact set must use the same schema — otherwise the preview and the save would
 * look at two different Manifest files. The lookup consults a bucket index whose
 * matching mirrors the sourceMapEntryMatchesTable predicate exactly.
 */
function resolveRuntimeTableKey(
  sourceMapIndex: SourceMapTableIndex,
  identity: RowPolicyConfirmationTable
): RowPolicyConfirmationTable | undefined {
  const entry = lookupSourceMapEntry(sourceMapIndex, {
    connection: identity.connectionId,
    schema: identity.schema,
    name: identity.sourceName
  });
  if (entry) {
    return {
      connectionId: entry.connectionId,
      schema: entry.schema,
      sourceName: entry.sourceName
    };
  }
  if (!identity.connectionId || !identity.schema || !identity.sourceName) return undefined;
  return identity;
}

/**
 * The tables a Role change can touch at all: the tables the changed Roles
 * grant (before and after) plus every table the Agents holding them can reach
 * through ANY of their Roles (the union those Agents see can change when the
 * Role widens).
 *
 * Shared by the impact surface and the candidate-compile relevance filter so
 * the two can never disagree about which Roles participate.
 */
function collectAffectedGrantTables(
  before: AccessConfig,
  after: AccessConfig,
  changedRoleIds: ReadonlySet<string>,
  context: AdminPermissionContext
): RowPolicyConfirmationTable[] {
  // REQ-0172 W2a — request-scoped sharing of the declarative expansions:
  // - the transient identity list is pushed ONCE per participating
  //   (config, Role) pair (stable first-occurrence order), so 500 Agents sharing
  //   one Role contribute one expansion of that Role instead of 500 identical
  //   copies — the downstream canonical normalize + sort makes the union result
  //   identical to the historical per-Agent recomputation;
  const tables: RowPolicyConfirmationTable[] = [];
  const expandedPairs = new Set<string>();
  // Unambiguous tuple key: JSON encoding of the (config ordinal, Role id) pair.
  const pushGranted = (configOrdinal: number, roleId: string): void => {
    const key = JSON.stringify([configOrdinal, roleId]);
    if (expandedPairs.has(key)) return;
    expandedPairs.add(key);
    const config = configOrdinal === 0 ? before : after;
    tables.push(...tablesGrantedByRole(config.roles?.[roleId] as RoleLike | undefined, context));
  };

  // 1) the tables the changed Roles grant (before and after)
  for (const roleId of changedRoleIds) {
    pushGranted(0, roleId);
    pushGranted(1, roleId);
  }

  // 2) every table the enabled Agents holding a changed Role can reach (before and after)
  // REQ-0294 (LUCY-039): skip disabled Agents at the source so their other Roles do not
  // inflate the affected table set with ghost tables.
  const users = new Map<string, string[]>();
  for (const config of [before, after]) {
    for (const user of config.users ?? []) {
      if (!user?.id || user.enabled === false) continue;
      users.set(user.id, roleIdsOf(user));
    }
  }
  for (const roles of users.values()) {
    if (!roles.some((id) => changedRoleIds.has(id))) continue;
    for (const roleId of roles) {
      pushGranted(0, roleId);
      pushGranted(1, roleId);
    }
  }
  return tables;
}

/**
 * The COMPLETE impact of a Role change.
 *
 * The surface is computed from the before / after configuration and the Agent
 * Role Sets: the tables the changed Role grants (before and after) plus the
 * tables the Agents holding that Role can reach through ANY of their Roles (the
 * union those Agents actually see can change when the Role widens).
 *
 * The Agent set is the Agents that can REACH an affected table through the
 * COMPILED grants — the same grants the final preview reports. A preview that
 * did not cover every affected Agent would be a gap in the evidence, so the two
 * must be the same set.
 *
 * It is never "the tables whose text changed" and never "the tables the client
 * expanded".
 */
export async function computeCompleteImpact(
  before: AccessConfig,
  after: AccessConfig,
  changedRoleIds: string[],
  context: AdminPermissionContext,
  compiledRoles: Map<string, CompiledRole>
): Promise<RowPolicyImpact> {
  const tables = collectAffectedGrantTables(before, after, new Set(changedRoleIds), context);
  const agentIds: string[] = [];

  // REQ-0172 W2a — one source-map exact-name index for the whole pass and one
  // runtime-key resolution per declared identity triple.
  const sourceMapIndex = indexSourceMapEntries(context.sourceMap);

  const resolvedCache = new Map<string, RowPolicyConfirmationTable | undefined>();
  const resolved: RowPolicyConfirmationTable[] = [];
  let resolvedTick = 0;
  for (const identity of tables) {
    if ((resolvedTick += 1) % 256 === 0) await yieldToEventLoop();
    // The memo key is the RAW identity triple as an unambiguous JSON tuple, so
    // case-variant identities keep their own (identical-input ⇒ identical-output)
    // resolution results.
    const cacheKey = JSON.stringify([identity.connectionId, identity.schema, identity.sourceName]);
    let runtime = resolvedCache.get(cacheKey);
    if (runtime === undefined && !resolvedCache.has(cacheKey)) {
      runtime = resolveRuntimeTableKey(sourceMapIndex, identity);
      resolvedCache.set(cacheKey, runtime);
    }
    if (runtime) resolved.push(runtime);
  }
  const normalizedTables = normalizeAffectedTables(resolved);

  // 3) the Agents that can reach an affected table, according to the COMPILED
  //    grants — the same grants the final preview reports. The compiled grants
  //    are mandatory: without them the Agent set cannot be proven, and an empty
  //    set would silently understate the impact.
  //
  // REQ-0172 W2a review — grant attribution goes through the affected identity
  // SET: one exact (connection, schema, name) index per Role, probed against
  // the canonical identity of every affected table — O(grants + tables),
  // never O(tables × capabilities), and the SAME indexed attribution the final
  // preview applies in `previewSessionTables`.
  const affectedIdentities = new Set(
    normalizedTables.map((table) => capabilityIdentityKey(table.connectionId, table.schema, table.sourceName))
  );
  const grantingRoleIds = new Set<string>();
  for (const [roleId, compiled] of compiledRoles) {
    if (compiled.error) continue;
    if (!compiled.sourceRefs) continue;
    for (const key of indexSourceGrantRefs(compiled.sourceRefs).keys()) {
      if (affectedIdentities.has(key)) {
        grantingRoleIds.add(roleId);
        break;
      }
    }
  }
  const disabledSkippedById = new Map<string, RowPolicyDisabledSkippedAgent>();
  let agentTick = 0;
  for (const user of after.users ?? []) {
    if ((agentTick += 1) % 256 === 0) await yieldToEventLoop();
    if (!user?.id) continue;
    if (!roleIdsOf(user).some((id) => grantingRoleIds.has(id))) continue;
    // REQ-0294 (LUCY-039): disabled Agents are excluded from effective impact and disclosed separately.
    if (user.enabled === false) {
      if (!disabledSkippedById.has(user.id)) {
        const agentName = typeof user.name === "string" && user.name.trim() ? user.name : user.id;
        disabledSkippedById.set(user.id, { agentId: user.id, agentName });
      }
      continue;
    }
    agentIds.push(user.id);
  }
  const disabledSkippedAgents = [...disabledSkippedById.values()].sort((a, b) =>
    a.agentId.localeCompare(b.agentId)
  );

  return {
    tables: normalizedTables,
    agentIds: normalizeAffectedAgentIds(agentIds),
    disabledSkippedAgents,
    dependencies: collectImpactDependencies(after, normalizedTables, agentIds, grantingRoleIds)
  };
}

function selectorTouchesAffected(
  selector: SelectorLike,
  affected: Set<string>
): boolean {
  const connectionId = typeof selector.connection === "string" ? selector.connection : "";
  const schema = typeof selector.schema === "string" ? selector.schema : "";
  const names = Array.isArray(selector.names) ? selector.names : [];
  return names.some((name) => affected.has(capabilityIdentityKey(connectionId, schema, String(name))));
}

function collectImpactDependencies(
  config: AccessConfig,
  tables: RowPolicyConfirmationTable[],
  agentIds: string[],
  grantingRoleIds: Set<string>
): unknown {
  const affected = new Set(
    tables.map((table) => capabilityIdentityKey(table.connectionId, table.schema, table.sourceName))
  );
  const templates = (config as AccessConfig & { row_policy_templates?: Record<string, unknown> }).row_policy_templates ?? {};
  const templateNames = new Set<string>();
  const roles = [...grantingRoleIds].sort().map((roleId) => {
    const role = config.roles?.[roleId] as { allow?: { tableSelectors?: Array<SelectorLike & { row_access?: unknown; row_policy?: { template?: unknown } }> } } | undefined;
    const selectors = (role?.allow?.tableSelectors ?? [])
      .filter((selector) => selectorTouchesAffected(selector, affected))
      .map((selector) => {
        if (typeof selector.row_policy?.template === "string" && selector.row_policy.template.trim()) {
          templateNames.add(selector.row_policy.template.trim());
        }
        return {
          connection: selector.connection ?? null,
          schema: selector.schema ?? null,
          names: selector.names ?? [],
          row_access: selector.row_access ?? null,
          row_policy: selector.row_policy ?? null
        };
      });
    return { id: roleId, selectors };
  });
  const agents = [...agentIds].sort().map((id) => {
    const user = (config.users ?? []).find((item) => item?.id === id) as { constraints?: unknown } | undefined;
    return { id, constraints: user?.constraints ?? null };
  });
  return {
    agents,
    roles,
    templates: [...templateNames].sort().map((name) => ({ name, body: templates[name] ?? null }))
  };
}

// ─── the preview session ─────────────────────────────────────────────────────────

/**
 * Key of one field-catalog read inside the window: an unambiguous JSON tuple
 * of the RAW (connection, source, schema) triple — exact spelling preserved,
 * no normalization. Case-variant spellings stay distinct window entries, while
 * the lower catalog layer still shares one parsed Manifest read across them.
 */
function previewCatalogSourceKey(identity: RowPolicyTableIdentity): string {
  return JSON.stringify([identity.connectionId, identity.sourceName, identity.schema]);
}

/**
 * REQ-0172 W2a — the request/phase-scoped preview window.
 *
 * One preview phase (a standalone preview, or one strict recompute inside the
 * publish window) holds ONE window:
 * - each connection's server-resolved catalog capability is read at most once;
 * - each canonical source's field catalog is read at most once, and the SAME
 *   read (with its provenance digests) backs both the compile-inputs digest of
 *   the session builder and the per-table catalog summary of the final preview;
 * - role compilation goes through a request-scoped memo: a role with an
 *   identical compile-input digest is compiled once per phase and shared by
 *   every table and every Agent holding it, while personal constraints, legacy
 *   handling and denial remain per-Agent.
 *
 * The window is dropped with the session: nothing crosses requests, nothing is
 * seeded from committed state, and no authority fast path is taken. Strict
 * recompute therefore re-reads the same round of CURRENT evidence within its
 * own window.
 */
type PreviewSourceContext = Partial<Pick<AdminPermissionContext, "sourceMap" | "enabledTables">>;

/**
 * REQ-0172 Day-0 — cooperative early exit when the requesting client is gone.
 *
 * Thrown mid-phase (never caught inside the preview layer) so a superseded or
 * disconnected preview stops fanning out work immediately. Read-only and
 * stateless: no write, no durable intent, no gate decision can ever hinge on
 * it. Callers that must run to a durable conclusion (the locked save window)
 * simply never pass an `aborted` probe.
 */
export class RowPolicyPreviewAbortedError extends Error {
  constructor() {
    super("row_policy_preview_client_gone");
    this.name = "RowPolicyPreviewAbortedError";
  }
}

/** Cheap cooperative check; amortized per loop iteration by the callers. */
function throwIfPreviewAborted(aborted?: () => boolean): void {
  if (aborted?.()) throw new RowPolicyPreviewAbortedError();
}

export interface RowPolicyPreviewWindow {
  /** Phase-owned current source map and enabled table set, when pre-read inside the save window. */
  readonly sourceContext?: PreviewSourceContext;
  /**
   * The request-scoped role-compile memo shared by the candidate compile and
   * every Agent resolution of this phase. It carries `catalogPhase`, so ANY
   * compile miss charged to it — including strict-write semantic validation
   * that never threads an explicit phase — reads fresh phase bytes.
   */
  readonly roleCompileMemo: RoleCompileMemo;
  /**
   * Truthful per-phase read counts: each counter increments exactly when the
   * window invokes the underlying loader (a memo miss). Hits perform none.
   */
  readonly counts: { capabilityReads: number; fieldCatalogReads: number };
  /** The server-resolved catalog capability for a connection, read once per window. */
  capabilityFor(connectionId: string): Promise<ResolvedCatalogAdapterCapabilities>;
  /** The field catalog (with provenance) for a canonical source, read once per window. */
  fieldCatalogFor(identity: RowPolicyTableIdentity): Promise<RowPolicyCatalogResult>;
  /**
   * REQ-0172 Day-0 — phase-scoped final-rows key interning: one shared string
   * instance per (connection, source) key, so per-Agent final-rows records no
   * longer retain a private copy of every key string. Interning is a pure
   * allocation-sharing device — key equality (and thus lookup semantics) is
   * unchanged.
   */
  readonly internFinalRowsKey: (key: string) => string;
  /**
   * REQ-0172 Day-0 / Batch-0 — drop the window's outer field-catalog Promise
   * Map after Agent binding／traversal no longer needs display probes.
   *
   * Does NOT clear `catalogPhase.entries／files`: those memos are the sealed
   * compile-input snapshot for personal-constraint binding and any caller-owned
   * post-verify consumers (Codex B-04). Phase lifetime ends with the window.
   */
  releaseFieldCatalogs(): void;
  /**
   * REQ-0172 H-01 — terminal phase teardown. Clears the outer display wrapper,
   * capability promises, interned FinalRows keys, AND the underlying
   * `catalogPhase.entries` / `catalogPhase.files` (field Sets and parsed
   * Schema Manifest ASTs) while preserving truthful read/compile counters.
   *
   * Call ONLY when this window's owner has finished ALL traversal, governance
   * gate, and RACS compile-input consumers. Marks `catalogPhase.disposed = true`
   * so any accidental post-dispose read fails closed instead of re-reading
   * potentially drifted bytes from disk (Codex B-04). Idempotent.
   */
  dispose(): void;
  /**
   * REQ-0172 Day-0 follow-up — the phase's OWN Schema Manifest read/parse
   * memo. One physical read/parse per resolved manifest file per phase backs
   * this window's `fieldCatalogFor`, the candidate role compilation and every
   * lean per-Agent resolution. Fresh bytes only (never the process-global
   * stat/epoch display cache); dropped with the window.
   */
  readonly catalogPhase: RowPolicyCatalogPhase;
}

/** Create one fresh request-scoped preview window. */
export function createRowPolicyPreviewWindow(sourceContext?: PreviewSourceContext): RowPolicyPreviewWindow {
  const capabilityByConnection = new Map<string, Promise<ResolvedCatalogAdapterCapabilities>>();
  const catalogBySource = new Map<string, Promise<RowPolicyCatalogResult>>();
  const internedFinalRowsKeys = new Map<string, string>();
  const catalogPhase = createRowPolicyCatalogPhase();
  const counts = { capabilityReads: 0, fieldCatalogReads: 0 };
  const window: RowPolicyPreviewWindow = {
    sourceContext,
    // The phase rides on the memo, so even a compile initiated through an
    // entry point that never threads an explicit `catalogPhase` (the strict
    // write path's role semantic validation) still populates this memo from
    // fresh phase bytes — a later strict recompile then reuses THAT artifact.
    roleCompileMemo: createPreviewRoleCompileMemo(catalogPhase),
    catalogPhase,
    counts,
    internFinalRowsKey(rawKey: string): string {
      const hit = internedFinalRowsKeys.get(rawKey);
      if (hit !== undefined) return hit;
      internedFinalRowsKeys.set(rawKey, rawKey);
      return rawKey;
    },
    capabilityFor(connectionId) {
      const key = normalizeRef(connectionId);
      let pending = capabilityByConnection.get(key);
      if (!pending) {
        counts.capabilityReads += 1;
        pending = resolveServerCatalogCapability(connectionId);
        capabilityByConnection.set(key, pending);
      }
      return pending;
    },
    fieldCatalogFor(identity) {
      const key = previewCatalogSourceKey(identity);
      let pending = catalogBySource.get(key);
      if (!pending) {
        counts.fieldCatalogReads += 1;
        // The window-resolved capability is handed to the loader explicitly, so
        // probing is not repeated inside the catalog read either (the same
        // server resolution, with matching provenance).
        pending = window
          .capabilityFor(identity.connectionId)
          .then((capability) => loadSourceFieldCatalogWithProvenance(identity, capability, catalogPhase));
        catalogBySource.set(key, pending);
      }
      return pending;
    },
    releaseFieldCatalogs() {
      catalogBySource.clear();
    },
    dispose() {
      catalogBySource.clear();
      capabilityByConnection.clear();
      internedFinalRowsKeys.clear();
      disposeRowPolicyCatalogPhase(catalogPhase);
    }
  };
  return window;
}

/**
 * An exact-name index over the source map: (connection, schema) bucket →
 * exact name → entry.
 *
 * Matching mirrors the sourceMapEntryMatchesTable predicate exactly: the query
 * side (connection / schema / name) is normalized, entry fields are compared as
 * stored, and the FIRST entry in forward-iteration order wins — the inner map
 * registers each sourceName AND each physicalTable on first insertion only, so
 * the registration order is the forward order and the first hit survives.
 */
type SourceMapTableIndex = ReadonlyMap<string, ReadonlyMap<string, SourceMapEntry>>;

function indexSourceMapEntries(sourceMap: AdminPermissionContext["sourceMap"]): SourceMapTableIndex {
  const index = new Map<string, Map<string, SourceMapEntry>>();
  for (const entry of sourceMap.forward.values()) {
    const bucketKey = JSON.stringify([entry.connectionId, entry.schema]);
    let bucket = index.get(bucketKey);
    if (!bucket) {
      bucket = new Map();
      index.set(bucketKey, bucket);
    }
    if (!bucket.has(entry.sourceName)) bucket.set(entry.sourceName, entry);
    if (!bucket.has(entry.physicalTable)) bucket.set(entry.physicalTable, entry);
  }
  return index;
}

function lookupSourceMapEntry(
  index: SourceMapTableIndex,
  table: { connection: string; schema: string; name: string }
): SourceMapEntry | undefined {
  const bucket = index.get(JSON.stringify([normalizeRef(table.connection), normalizeRef(table.schema)]));
  if (!bucket) return undefined;
  return bucket.get(normalizeRef(table.name));
}

/** One affected table's compile inputs (spec §14.2.1). */
export interface RowPolicyCompileInputTable {
  connectionId: string;
  schema: string;
  sourceName: string;
  manifestContentDigest: string;
  overlayContentDigest?: string;
  catalogCapability: string;
  catalogCapabilityReason: string;
}

export interface RowPolicyPreviewSession {
  roleId: string;
  currentConfig: AccessConfig;
  candidate: AccessConfig;
  context: AdminPermissionContext;
  /** The candidate Roles compiled ONCE — shared by the impact surface and the preview. */
  compiledRoles: Map<string, CompiledRole>;
  /**
   * REQ-0172 W2a — the request/phase-scoped window: shared capability / field
   * catalog reads and the role-compile memo. Session-bound; dropped with it.
   */
  window: RowPolicyPreviewWindow;
  impact: RowPolicyImpact;
  compileInputTables: RowPolicyCompileInputTable[];
  candidateDigest: string;
  impactDigest: string;
  compileInputsDigest: string;
  basePolicyVersion: string;
  baseAccessVersion: string;
}

/**
 * Build the preview session: the candidate, the context, the complete impact
 * surface and every digest a confirmation binds.
 *
 * The session is the SINGLE place the digests are produced, so the standalone
 * preview and the pre-save final preview can never drift apart.
 */
export async function buildRowPolicyPreviewSession(params: {
  roleId: string;
  /** The candidate Role (draft). When absent the committed Role is used. */
  role?: unknown;
  /** The candidate omits this Role. Takes precedence over `role`. */
  removeRole?: boolean;
  /** The configuration the draft is overlaid on. */
  baseConfig: AccessConfig;
  /** The access.yaml version of `baseConfig` (the CAS baseline). */
  baseAccessVersion: string;
  /**
   * REQ-0172 W2b — optional caller-owned phase window. When supplied, the
   * session SHARES it instead of creating its own: capability / field-catalog
   * reads and role compilations reuse the caller's window, the returned
   * session's `window` IS this object, and the caller keeps observing its
   * counters. When omitted, one fresh request-scoped window is created and
   * dropped with the session (the standalone-preview behavior — W2a).
   */
  window?: RowPolicyPreviewWindow;
  /**
   * REQ-0172 Day-0 — optional cooperative abort probe (client gone / superseded
   * preview). Checked between work units; throws RowPolicyPreviewAbortedError.
   * Read-only phases only: the locked write path never passes a probe, so a
   * save still runs to its durable conclusion.
   */
  aborted?: () => boolean;
  /**
   * Display-only sessions skip the per-table compile-input catalog sweep.
   * The resulting compile-inputs digest does NOT cover the impact and must
   * not be signed into a confirmation.
   */
  skipCompileInputs?: boolean;
}): Promise<RowPolicyPreviewSession> {
  const { roleId, role, removeRole, baseConfig, baseAccessVersion } = params;
  const candidate: AccessConfig = removeRole
    ? {
        ...baseConfig,
        roles: Object.fromEntries(
          Object.entries(baseConfig.roles ?? {}).filter(([id]) => id !== roleId)
        )
      }
    : role
      ? {
          ...baseConfig,
          roles: {
            ...(baseConfig.roles ?? {}),
            [roleId]: role as NonNullable<AccessConfig["roles"]>[string]
          }
        }
      : baseConfig;

  const window = params.window ?? createRowPolicyPreviewWindow();
  const phaseStarted = performance.now();
  let contextMs = 0;
  let compileRolesMs = 0;
  let impactMs = 0;
  let compileInputsMs = 0;
  let digestMs = 0;
  const contextStarted = performance.now();
  const context = await buildAdminPermissionContext(baseConfig, window.sourceContext);
  contextMs = performance.now() - contextStarted;
  const basePolicyVersion = computePolicyVersion(
    context.accessConfigDigest,
    context.sourceMapVersion,
    context.toolClassificationVersion,
    context.enabledTablesDigest
  );

  // REQ-0172 W2a — one request/phase-scoped window: the candidate compile, the
  // compile-inputs reads below and every later per-table read of this session
  // share the SAME capability / field catalog snapshot (matching provenance),
  // and role compilations are memoized per compile-input digest.
  // REQ-0172 W2b — a locked write phase hands its OWN window in, so the strict
  // recompute reuses the window's reads and role-compile memo instead of
  // opening a second phase window.
  // REQ-0260 — the relevance filter must see the COMPLETE affected surface:
  // the changed Role's grants PLUS every table the Agents holding it can reach
  // through their OTHER Roles. Otherwise a Role that only becomes relevant
  // through a co-holding Agent (a same-named table in another
  // connection/schema) is never compiled, and its Agents silently drop out of
  // the impact set.
  const provisionalAffected = new Set(
    collectAffectedGrantTables(baseConfig, candidate, new Set([roleId]), context).map((table) =>
      capabilityIdentityKey(table.connectionId, table.schema, table.sourceName)
    )
  );
  const relevanceSourceMapIndex = indexSourceMapEntries(context.sourceMap);
  const roleIdsToCompile = new Set<string>([roleId]);
  for (const [id, role] of Object.entries(candidate.roles ?? {})) {
    if (id === roleId) continue;
    if (roleMayGrantAnyAffected(role as RoleLike | undefined, provisionalAffected, relevanceSourceMapIndex)) {
      roleIdsToCompile.add(id);
    }
  }
  const compileRolesStarted = performance.now();
  const compiledRoles = await compileCandidateRoles(
    candidate,
    context,
    window.roleCompileMemo,
    params.aborted,
    window.catalogPhase,
    roleIdsToCompile
  );
  compileRolesMs = performance.now() - compileRolesStarted;
  const impactStarted = performance.now();
  const impact = await computeCompleteImpact(baseConfig, candidate, [roleId], context, compiledRoles);
  impactMs = performance.now() - impactStarted;

  // The compile inputs are read FRESH: the Manifest / overlay CONTENT digests and
  // the server-resolved catalog capability of every affected table — each
  // canonical source / connection through the session window, at most once
  // per phase.
  const compileInputTables: RowPolicyCompileInputTable[] = [];
  if (params.skipCompileInputs !== true) {
    const compileInputsStarted = performance.now();
    // Manifest content/overlay digests are file-level (one file per connection+
    // schema). The 2,800-table wide role previously issued one async catalog
    // read per table even though every table in the schema shares the same
    // file. Dedupe by file; capability by connection.
    const capabilityCache = new Map<string, Awaited<ReturnType<typeof window.capabilityFor>>>();
    const catalogCache = new Map<string, Awaited<ReturnType<typeof window.fieldCatalogFor>>>();
    for (const table of impact.tables) {
      throwIfPreviewAborted(params.aborted);
      const capabilityKey = normalizeRef(table.connectionId);
      let capability = capabilityCache.get(capabilityKey);
      if (!capability) {
        capability = await window.capabilityFor(table.connectionId);
        capabilityCache.set(capabilityKey, capability);
      }
      const catalogKey = JSON.stringify([normalizeRef(table.connectionId), normalizeRef(table.schema ?? "")]);
      let catalog = catalogCache.get(catalogKey);
      if (!catalog) {
        catalog = await window.fieldCatalogFor({
          connectionId: table.connectionId,
          schema: table.schema,
          sourceName: table.sourceName
        });
        catalogCache.set(catalogKey, catalog);
      }
      compileInputTables.push({
        connectionId: table.connectionId,
        schema: table.schema,
        sourceName: table.sourceName,
        manifestContentDigest:
          catalog.status === "loaded" ? catalog.manifestContentDigest : `unavailable:${catalog.status}`,
        overlayContentDigest: catalog.status === "loaded" ? catalog.overlayContentDigest : undefined,
        catalogCapability: capability.status,
        catalogCapabilityReason: capability.reason
      });
    }
    compileInputsMs = performance.now() - compileInputsStarted;
  }

  const digestStarted = performance.now();
  // REQ-0260 HWS-02 — bind the confirmation to THIS Role's candidate, not the
  // whole access document; a concurrent write to an UNRELATED Role must not
  // change this digest. `compileInputsDigest` / `impactDigest` cover the rest.
  const candidateDigest = computeCandidateDigest({
    roleId,
    role: removeRole ? null : (role ?? candidate.roles?.[roleId] ?? null)
  });
  const impactDigest = digestImpact(impact);
  const compileInputsDigest = digestCompileInputs({
    sourceMapVersion: context.sourceMapVersion,
    enabledTablesDigest: context.enabledTablesDigest,
    toolClassificationVersion: context.toolClassificationVersion,
    tables: compileInputTables
  });
  digestMs = performance.now() - digestStarted;
  if (process.env.LUCY_UAT_PHASE_LOGS === "1") {
    console.log(
      `[row-policy-preview-phase] role=${roleId} totalMs=${Math.round(performance.now() - phaseStarted)} contextMs=${Math.round(contextMs)} compileRolesMs=${Math.round(compileRolesMs)} impactMs=${Math.round(impactMs)} compileInputsMs=${Math.round(compileInputsMs)} digestMs=${Math.round(digestMs)} tables=${impact.tables.length} agents=${impact.agentIds.length}`,
    );
  }

  return {
    roleId,
    currentConfig: baseConfig,
    candidate,
    context,
    compiledRoles,
    window,
    impact,
    compileInputTables,
    candidateDigest,
    impactDigest,
    compileInputsDigest,
    basePolicyVersion,
    baseAccessVersion
  };
}

/** The confirmation material a successful session signs. */
export function makeRowPolicyPreviewConfirmation(
  session: RowPolicyPreviewSession
): RowPolicyPreviewConfirmation {
  return {
    vocabularyVersion: ROW_POLICY_CONFIRMATION_VOCABULARY_VERSION,
    candidateDigest: session.candidateDigest,
    baseAccessVersion: session.baseAccessVersion,
    basePolicyVersion: session.basePolicyVersion,
    compileInputsDigest: session.compileInputsDigest,
    impactDigest: session.impactDigest,
    affectedTables: session.impact.tables,
    affectedAgentIds: session.impact.agentIds
  };
}

/**
 * Canonical identity key of one granted source: an unambiguous JSON tuple of
 * the normalized (connection, schema, name) triple.
 *
 * REQ-0172 W2a review fix — schema is part of the identity. The historical
 * connection+name predicates ignored it, so a same-named source from a
 * DIFFERENT schema of the same connection would have been attributed to (and
 * its row grant leaked into) the requested table.
 */
function capabilityIdentityKey(connectionId: string, schema: string, name: string): string {
  return JSON.stringify([normalizeRef(connectionId), normalizeRef(schema ?? ""), normalizeRef(name)]);
}

/**
 * An exact per-Role grant index: canonical (connection, schema, name) → the
 * FIRST source ref's rowGrant claiming it.
 *
 * Each source registers under its SOURCE name AND its PHYSICAL-table alias —
 * the same two names the historical alias predicate consulted, at the same
 * first-hit outcome: registrations happen in source order and only the first
 * insertion of a key survives (with schema honored).
 *
 * One index per Role per phase replaces the O(tables × capabilities) nested
 * `find` / `some` scans; the impact surface and the final preview build and
 * consult it identically, so they agree on what a Role grants BY CONSTRUCTION.
 *
 * REQ-0172 Day-0 / Batch-0 — indexed from sourceRefs (no Tools×Sources).
 */
type CapabilityGrantIndex = ReadonlyMap<string, RowGrant>;

function indexSourceGrantRefs(sourceRefs: CapabilitySourceRef[] | undefined): CapabilityGrantIndex {
  const index = new Map<string, RowGrant>();
  for (const ref of sourceRefs ?? []) {
    const bySourceName = capabilityIdentityKey(ref.connectionId, ref.schema ?? "", ref.sourceName);
    if (!index.has(bySourceName)) index.set(bySourceName, ref.rowGrant);
    const byPhysicalName = capabilityIdentityKey(ref.connectionId, ref.schema ?? "", ref.physicalTable);
    if (!index.has(byPhysicalName)) index.set(byPhysicalName, ref.rowGrant);
  }
  return index;
}

/**
 * Compile every candidate Role ONCE through the runtime's own compile path.
 *
 * The impact surface and the final preview MUST talk about the same grants, so
 * the compilation is shared: the preview never re-compiles with a different
 * input than the impact surface was derived from.
 *
 * REQ-0172 W2a — the request/phase-scoped `roleCompileMemo`: a role with an
 * identical compile-input digest is compiled once per phase and shared by
 * every table and every Agent holding it, while personal constraints, legacy
 * handling and denial remain per-Agent.
 *
 * REQ-0172 Day-0 — the per-Role compile goes through `compileRoleForPreview`
 * (the runtime's own compiler + the same capability build/dedupe/sort the
 * subject merge produces), NOT through a synthetic full subject merge. The one
 * additional failure the synthetic-subject path could surface is the
 * single-Role final-rows limit check: a lone subject holding the Role fails
 * `compileFinalRowsBySource` exactly when one of the Role's capability sources
 * breaks `enforceFinalRowsLimits` with empty personal constraints (the
 * no-constraints `synthesizeFinalRows` never fails, and a single Role grants
 * every source the same rowGrant under every tool, so per-source the check is
 * tool-independent). That check is reproduced here per unique source with the
 * same fail reason.
 *
 * REQ-0172 W2a — when the caller passes the session's request-scoped
 * `roleCompileMemo`, these compilations are recorded so every later Agent
 * resolution of the same phase reuses them (same effective role combination ⇒
 * no repeated role compile); the memo is dropped with the session.
 */
export async function compileCandidateRoles(
  candidate: AccessConfig,
  context: AdminPermissionContext,
  roleCompileMemo?: RoleCompileMemo,
  aborted?: () => boolean,
  catalogPhase?: RowPolicyCatalogPhase,
  onlyRoleIds?: ReadonlySet<string>
): Promise<Map<string, CompiledRole>> {
  const compiledRoles = new Map<string, CompiledRole>();
  // REQ-0260 — one exact-name index for the whole pass; the all-grant
  // synthesis resolves declared aliases onto runtime source keys through it.
  const sourceMapIndex = indexSourceMapEntries(context.sourceMap);
  const roleIds = Object.keys(candidate.roles ?? {}).sort().filter((id) => !onlyRoleIds || onlyRoleIds.has(id));
  // Mirrors `resolveEffectivePermissions`, which returns this reason BEFORE any
  // role compile when the source map itself failed to compile.
  if (context.sourceMap.compileError) {
    for (const id of roleIds) {
      compiledRoles.set(id, { error: `source_map_compile_failed:${context.sourceMap.compileError}` });
    }
    return compiledRoles;
  }
  // Within one preview phase, Roles with byte-identical definitions (only the
  // map key differs) compile to identical sourceRefs. The UAT-style bulk
  // fixture creates hundreds of such row policies; dropping those duplicate
  // compiles removes the O(roles) preview/verification cost without sharing
  // anything across phases. Role-id-sensitive shapes (catalog_bound, wildcard
  // connections, legacy tables, template references) keep per-role compiles.
  const definitionCompileCache = new Map<string, CapabilitySourceRef[]>();
  let tick = 0;
  for (const id of roleIds) {
    throwIfPreviewAborted(aborted);
    tick += 1;
    if (tick > 1 && (tick - 1) % 16 === 0) await yieldToEventLoop();
    const role = candidate.roles?.[id] as {
      allow?: {
        source_scope?: string;
        connections?: unknown;
        tables?: unknown;
        tableSelectors?: Array<{ connection?: string; schema?: string; names?: string[]; row_access?: string; row_policy?: { template?: unknown } | unknown; prefix?: string }>;
      };
    } | undefined;
    const synthesized = synthesizeAllGrantSourceRefs(role, sourceMapIndex);
    if (synthesized) {
      compiledRoles.set(id, { sourceRefs: synthesized });
      continue;
    }
    let definitionKey: string | undefined;
    if (role?.allow && !roleIdSensitiveRole(role)) {
      definitionKey = roleCompileDefinitionKey(role as Record<string, unknown>);
      const cached = definitionCompileCache.get(definitionKey);
      if (cached) {
        compiledRoles.set(id, { sourceRefs: cached });
        continue;
      }
    }
    const { compiled, sourceRefs } = await compileRoleForPreview(id, context, roleCompileMemo, candidate, catalogPhase);
    if (!compiled.ok) {
      compiledRoles.set(id, { error: compiled.reason });
      continue;
    }
    let limitExceeded = false;
    for (const ref of sourceRefs ?? []) {
      // sourceRefs are already unique per source — no tool-dimension collapse needed.
      if (enforceFinalRowsLimits(ref, [])) {
        limitExceeded = true;
        break;
      }
    }
    if (limitExceeded) {
      compiledRoles.set(id, { error: "final_rows_limit_exceeded" });
      continue;
    }
    compiledRoles.set(id, { sourceRefs });
    if (definitionKey) definitionCompileCache.set(definitionKey, sourceRefs ?? []);
  }
  return compiledRoles;
}

/**
 * The impact surface only needs per-source row grants. A Role whose selectors
 * are all `row_access: all` (and carry no template/prefix) grants exactly
 * `{kind:"all"}` for each declared name; compiling it through the full runtime
 * path repeats the 2,800-name walk for no additional information. Synthesize
 * those refs; anything that can narrow (scoped / row_policy / prefix /
 * catalog_bound / legacy tables) still goes through the compiler.
 */
function synthesizeAllGrantSourceRefs(
  role: { allow?: { source_scope?: string; tables?: unknown; tableSelectors?: Array<{ connection?: string; schema?: string; names?: string[]; row_access?: string; row_policy?: unknown; prefix?: string }> } } | undefined,
  sourceMapIndex: SourceMapTableIndex
): CapabilitySourceRef[] | undefined {
  const allow = role?.allow;
  if (!allow) return undefined;
  if (allow.source_scope !== undefined) return undefined;
  if (Array.isArray(allow.tables)) return undefined;
  const selectors = allow.tableSelectors ?? [];
  if (selectors.some((selector) =>
    selector.row_access === "scoped" ||
    selector.row_policy !== undefined ||
    (typeof selector.prefix === "string" && selector.prefix.trim().length > 0)
  )) return undefined;
  const refs: CapabilitySourceRef[] = [];
  for (const selector of selectors) {
    for (const name of selector.names ?? []) {
      // REQ-0260 — resolve the declared alias onto the RUNTIME source key
      // (`fin.fin_ledger` -> sourceName `fin_ledger`) so the impact surface
      // and the compiled grant index agree. Without this, `requestedOnly`
      // and the impact agent set miss the table entirely.
      const resolved = lookupSourceMapEntry(sourceMapIndex, {
        connection: selector.connection ?? "",
        schema: selector.schema ?? "",
        name
      });
      refs.push({
        connectionId: resolved?.connectionId ?? selector.connection ?? "",
        sourceName: resolved?.sourceName ?? name,
        schema: resolved?.schema ?? selector.schema,
        physicalTable: resolved?.physicalTable ?? name,
        rowGrant: { kind: "all" }
      });
    }
  }
  return refs;
}

/**
 * Conservative relevance filter for the candidate compile: may this Role grant
 * at least one of the tables the changed Role touches? The preview only needs
 * `grantingRoleIds` for the affected identity set; compiling all 224 Roles for
 * a single-Role patch spent ~550ms on unrelated Roles. Anything not provably
 * disjoint is included.
 */
function roleMayGrantAnyAffected(
  role: RoleLike | undefined,
  affected: ReadonlySet<string>,
  sourceMapIndex?: SourceMapTableIndex
): boolean {
  const allow = role?.allow;
  if (!allow) return false;
  if (allow.source_scope !== undefined) return true;
  for (const selector of allow.tableSelectors ?? []) {
    if (typeof selector.prefix === "string" && selector.prefix.trim()) return true;
    if (!Array.isArray(selector.names) || selector.names.length === 0) continue;
    const connection = normalizeRef(selector.connection ?? "");
    const schema = normalizeRef(selector.schema ?? "");
    for (const name of selector.names) {
      // REQ-0260 — the declared name may be an alias; resolve it onto the
      // runtime source key exactly like the impact surface does.
      const resolved = sourceMapIndex
        ? lookupSourceMapEntry(sourceMapIndex, {
            connection: selector.connection ?? "",
            schema: selector.schema ?? "",
            name
          })
        : undefined;
      const key = resolved
        ? capabilityIdentityKey(resolved.connectionId, resolved.schema, resolved.sourceName)
        : capabilityIdentityKey(connection, schema, normalizeRef(name));
      if (affected.has(key)) return true;
    }
  }
  // Legacy `tables` grants may still reach every enabled table. A wildcard
  // connection with no selectors/tables grants nothing in tablesGrantedByRole.
  return Array.isArray((allow as { tables?: unknown }).tables);
}

/**
 * Conservative relevance filter: may this Role's failure concern the table?
 *
 * This is NOT a permission decision — it only decides whether a broken Role has to
 * fail the preview. It over-approximates on purpose: an unknown selector shape is
 * treated as "may target the table".
 */
function roleMayTargetTable(
  role: NonNullable<AccessConfig["roles"]>[string] | undefined,
  table: { connection: string; schema: string; name: string }
): boolean {
  if (!role?.allow) return false;
  if (role.allow.source_scope !== undefined) return true;
  const selectors = role.allow.tableSelectors ?? [];
  if (selectors.length === 0) return false;
  const connection = normalizeRef(table.connection);
  const schema = normalizeRef(table.schema);
  const name = normalizeRef(table.name);
  return selectors.some((selector) => {
    if (selector.connection && normalizeRef(selector.connection) !== connection) return false;
    if (selector.schema && normalizeRef(selector.schema) !== schema) return false;
    if (Array.isArray(selector.names) && selector.names.length > 0) {
      return selector.names.some((candidate) => normalizeRef(candidate) === name);
    }
    if (typeof selector.prefix === "string" && selector.prefix.trim()) {
      return name.startsWith(normalizeRef(selector.prefix));
    }
    // Unknown shape → assume it may target the table.
    return true;
  });
}

/** Does a compile failure mention this table? (The R5 reason carries the four-tuple.) */
function errorMentionsTable(error: string, table: { connection: string; name: string }): boolean {
  const name = normalizeRef(table.name);
  const connection = normalizeRef(table.connection);
  const lower = error.toLowerCase();
  return lower.includes(name) || lower.includes(connection);
}

// ─── lean per-Agent FinalRows retention (REQ-0172 Day-0 memory repair) ──────────

/**
 * REQ-0172 Day-0 memory repair — the LEAN retained shape of one Agent's
 * `finalRowsBySource` inside a preview phase.
 *
 * `RowGrant` is a two-variant union ({@link RowGrant}: `all` | `scoped`), so a
 * full `Record<string, RowGrant>` is losslessly split into:
 * - `allMembership`: one membership BYTE per phase-owned universe index — set
 *   iff the full record held `{kind:"all"}` under that index's key;
 * - `scoped`: the sparse non-`all` grants, one Map entry per universe index.
 *
 * A `Uint8Array` shorter than the universe is VALID: indexes beyond its length
 * were assigned (to other resolutions' keys) only AFTER this record was
 * retained — every key this record ever contained was registered BEFORE its
 * array was sized — and read back as "absent", exactly like a missing record
 * property. This is what lets a ~2,800-source cohort phase retain per-source
 * membership without one ~2,800-key dictionary per retained Agent resolution.
 */
type LeanFinalRowsBySource = {
  readonly allMembership: Uint8Array;
  readonly scoped: Map<number, RowGrant>;
};

/**
 * The phase-retained per-Agent outcome: EXACTLY the two observables of
 * `PreviewAgentFinalRowsResolution` — the failure reason (fail-closed) and
 * the FinalRows product — with the product in the lean retained shape. The
 * SAME `resolvePreviewAgentFinalRows` computation (full per-source binding
 * and limit enforcement, nothing approximated) still produces it.
 */
type LeanAgentResolution =
  | { ok: true; finalRows: LeanFinalRowsBySource | undefined }
  | { ok: false; reason: string };

/**
 * Compute the per-table preview for every affected table of a session.
 *
 * The SAME traversal serves the standalone preview and the pre-save final
 * preview, so the two can never diverge. Both retention modes (the full
 * display sink of `previewSessionTables` and the compact aggregation sink of
 * `observeSessionTables`) share THIS single traversal: identical table order,
 * identical window reads, identical per-Agent resolution and memoization,
 * identical `computeFinalRowsForTable` per table and identical early-failure
 * semantics — only what the sink RETAINS differs.
 */
async function traverseSessionTables(
  session: RowPolicyPreviewSession,
  sink: (outcome: RowPolicyPreviewTableOutcome) => void,
  options?: {
    /** REQ-0172 Day-0 — cooperative abort probe (read-only phases only). */
    aborted?: () => boolean;
    /**
     * REQ-0172 Day-0 / Batch-0 — confirmation-only / compact sinks never retain
     * the per-table catalog summary. Skipping the window display-probe avoids
     * extra per-table wrapper lookups during traversal; personal-constraint
     * binding still reads the sealed `catalogPhase` snapshot until terminal
     * phase teardown (`dispose()`).
     */
    skipCatalog?: boolean;
    /**
     * Display scope. When set, tables outside this canonical identity set are
     * skipped before any field-catalog read. Absent → the complete impact.
     */
    onlyIdentities?: ReadonlySet<string>;
    /**
     * Display scope. Runtime identity → the `{connection, schema, name}` the
     * caller sent. `requested` echoes that triple; `tableKey` stays runtime.
     * Absent → `requested` stays the runtime key (the complete-impact walk).
     */
    requestedEcho?: ReadonlyMap<string, { connection: string; schema: string; name: string }>;
  }
): Promise<void> {
  const { candidate, context, impact, window } = session;

  // ── 1) the candidate Roles, compiled ONCE by the session builder ────────────
  // The SAME compilation backs the impact surface, so the affected Agent set and
  // the previewed Agent set can never disagree.
  const compiledRoles = session.compiledRoles;
  const roleIds = Object.keys(candidate.roles ?? {}).sort();

  // ── 2) shared per-phase lookups ─────────────────────────────────────────────
  // REQ-0172 W2a — the source map is scanned ONCE into a bucket index instead of
  // re-scanning it per table; matching still mirrors the sourceMapEntryMatchesTable predicate.
  const sourceMapIndex = indexSourceMapEntries(context.sourceMap);
  // One exact grant index per compiled Role, built ONCE per phase: canonical
  // (connection, schema, name) → rowGrant. Every table below is attributed
  // through the SAME indexed rule the impact surface used, instead of
  // re-scanning each Role's source list per table.
  const grantIndexByRole = new Map<string, CapabilityGrantIndex>();
  for (const id of roleIds) {
    const compiled = compiledRoles.get(id);
    if (compiled?.sourceRefs) {
      grantIndexByRole.set(id, indexSourceGrantRefs(compiled.sourceRefs));
    }
  }
  // The Agent roster is parsed ONCE (config order kept — that is the
  // `finalRowsByAgent` output order), and every affected Agent is resolved AT
  // MOST ONCE per phase.
  //
  // REQ-0172 Day-0 — the per-Agent resolution is the LEAN final-rows projection
  // (`resolvePreviewAgentFinalRows`): the very same algebra and failure reasons
  // as the runtime's per-subject merge, but the phase retains ONLY each Agent's
  // FinalRows product instead of the whole EffectivePermissions graph
  // (capabilities × tools, snapshot hash input, resolvedJson and per-Agent
  // selector-trace copies) that the preview never reads.
  //
  // REQ-0172 Day-0 memory repair — that product itself is now retained LEANLY:
  //
  // 1) PHASE-SHARED RESOLUTIONS. An Agent eligible under
  //    `unconstrainedRoleSetKey(buildAgentMeta(user))` — enabled, carrying no
  //    personal constraints, with a resolved non-empty Role Set — has a
  //    resolution outcome that is a pure function of (candidate, context and
  //    the exact-ordered Role Set): the lean resolver reads nothing else from
  //    the user record (its constraints are never compiled when the key is
  //    defined; neither the user id, legacy `allow` nor tokens enter the
  //    algebra), so every peer with the SAME identity-independent key resolves
  //    to the SAME `ok` / reason / product and ONE retained instance serves
  //    them all (the sharing the Admin display batch already proves, phase-
  //    scoped here). Every other Agent — disabled, personally constrained,
  //    a legacy direct grant or a malformed Role list — keeps
  //    the historical PER-RECORD memo keyed by its index in `candidate.users`:
  //    denial, personal limits and legacy handling stay exactly per-Agent,
  //    with identical resolver inputs, failure reasons and output rows.
  //
  // 2) COMPRESSED RETAINED MAP. The resolver still runs the FULL per-source
  //    validation inside `compileFinalRowsBySource` (actual per-source binding
  //    plus `enforceFinalRowsLimits` over every capability — the correctness
  //    path is NOT approximated); only the RETAINED shape changes. Each
  //    `{kind:"all"}` row collapses into a membership byte per phase-owned
  //    universe index and scoped rows into a sparse map (see
  //    LeanFinalRowsBySource), so a ~2,800-source cohort no longer retains one
  //    ~2,800-key dictionary per Agent resolution. The per-table outcome
  //    builder queries this phase-owned store through EXACTLY the full
  //    record's read key — see the record VIEW inside the table loop below.
  //
  // Role compilations are still shared through the session's request-scoped
  // memo; NOTHING crosses requests or phases.
  const usersWithRoles = (candidate.users ?? []).map((user, index) => ({ user, index, roleIds: roleIdsOf(user) }));
  /** One immutable `{kind:"all"}` — the only value the membership byte ever materializes into. */
  const FINAL_ROWS_ALL_GRANT: RowGrant = Object.freeze({ kind: "all" });
  /** The record VIEW for an Agent whose retained store lacks this table's key. */
  const EMPTY_FINAL_ROWS_VIEW: Record<string, RowGrant> = Object.freeze({} as Record<string, RowGrant>);
  // The phase-owned FinalRows key universe: every retained record registers
  // EVERY key it holds (window-interned) exactly once before its membership
  // array is sized. Lookups probe WITHOUT inserting, so probing an unrelated
  // table's key can never grow the universe behind an existing resolution.
  const finalRowsUniverse = new Map<string, number>();
  const universeIndexOf = (rawKey: string): number => {
    const key = window.internFinalRowsKey(rawKey);
    let universeIndex = finalRowsUniverse.get(key);
    if (universeIndex === undefined) {
      universeIndex = finalRowsUniverse.size;
      finalRowsUniverse.set(key, universeIndex);
    }
    return universeIndex;
  };
  /** Retain the resolved FULL record in the lean shape (validation already ran inside the resolver). */
  const retainLeanFinalRows = (
    record: Record<string, RowGrant> | undefined
  ): LeanFinalRowsBySource | undefined => {
    if (record === undefined) return undefined;
    const scoped = new Map<number, RowGrant>();
    const allIndexes: number[] = [];
    for (const key of Object.keys(record)) {
      const universeIndex = universeIndexOf(key);
      const grant = record[key]!;
      if (grant.kind === "all") allIndexes.push(universeIndex);
      else scoped.set(universeIndex, grant);
    }
    const allMembership = new Uint8Array(finalRowsUniverse.size);
    for (const universeIndex of allIndexes) allMembership[universeIndex] = 1;
    return { allMembership, scoped };
  };
  /**
   * The phase-owned lookup: EXACTLY the full record's `record[key]` read —
   * every key the record held reads back the identical grant (the sparse
   * scoped map first, then the membership byte materialized as the phase
   * singleton), and every absent key stays absent.
   */
  const lookupLeanFinalRows = (lean: LeanFinalRowsBySource, rawKey: string): RowGrant | undefined => {
    const universeIndex = finalRowsUniverse.get(rawKey);
    if (universeIndex === undefined) return undefined;
    const scoped = lean.scoped.get(universeIndex);
    if (scoped !== undefined) return scoped;
    return lean.allMembership[universeIndex] === 1 ? FINAL_ROWS_ALL_GRANT : undefined;
  };
  const agentResolutions = new Map<number, LeanAgentResolution>();
  const sharedResolutions = new Map<string, LeanAgentResolution>();
  const resolveAgentOnce = async (
    index: number,
    agent: AccessConfig["users"][number]
  ): Promise<LeanAgentResolution> => {
    const sharedKey = unconstrainedRoleSetKey(buildAgentMeta(agent));
    const shared = sharedKey === undefined ? undefined : sharedResolutions.get(sharedKey);
    if (shared !== undefined) {
      agentResolutions.set(index, shared);
      return shared;
    }
    const resolved = await resolvePreviewAgentFinalRows({
      config: candidate,
      user: agent,
      context,
      roleCompileMemo: window.roleCompileMemo,
      internSourceKey: window.internFinalRowsKey,
      catalogPhase: window.catalogPhase
    });
    const lean: LeanAgentResolution = resolved.ok
      ? { ok: true, finalRows: retainLeanFinalRows(resolved.finalRowsBySource) }
      : resolved;
    agentResolutions.set(index, lean);
    if (sharedKey !== undefined) sharedResolutions.set(sharedKey, lean);
    return lean;
  };

  // ── 3) per table: union across Roles + per-Agent intersection ──────────────
  for (const table of impact.tables) {
    throwIfPreviewAborted(options?.aborted);
    if (
      options?.onlyIdentities
      && !options.onlyIdentities.has(capabilityIdentityKey(table.connectionId, table.schema, table.sourceName))
    ) {
      continue;
    }
    const entry: SourceMapEntry | undefined = lookupSourceMapEntry(sourceMapIndex, {
      connection: table.connectionId,
      schema: table.schema,
      name: table.sourceName
    });
    const runtimeSchema = entry?.schema ?? table.schema;
    const runtimeTableKey: RowPolicyPreviewTableKey = {
      connectionId: table.connectionId,
      schema: runtimeSchema,
      sourceName: table.sourceName
    };

    // The catalog status uses the SAME schema the runtime uses, so the preview and
    // the runtime agree on 「清单不可用」 (D-03 policy: the requested path only).
    // REQ-0172 W2a — capability / field catalog come from the session window:
    // the exact reads (and provenance) the compile-inputs digest was built on.
    // REQ-0172 Day-0 / Batch-0 — compact / confirmation-only sinks skip this
    // display probe because they never retain the summary; personal-constraint
    // binding still reads the sealed `catalogPhase` until terminal `dispose()`.
    let catalog: RowPolicyPreviewCatalogSummary;
    if (options?.skipCatalog) {
      catalog = {
        status: "loaded",
        catalogLoaded: true,
        catalogCapability: "supported"
      };
    } else {
      const capability = await window.capabilityFor(runtimeTableKey.connectionId);
      const catalogResult = await window.fieldCatalogFor({
        connectionId: runtimeTableKey.connectionId,
        schema: runtimeSchema,
        sourceName: runtimeTableKey.sourceName
      });
      catalog = {
        status: catalogResult.status,
        catalogLoaded: catalogResult.catalogLoaded,
        stage: catalogResult.status === "manifest_unavailable" ? catalogResult.stage : undefined,
        reason:
          catalogResult.status === "loaded"
            ? undefined
            : catalogResult.status === "manifest_unavailable"
              ? `row_policy_catalog_unavailable:${catalogResult.stage}:${catalogResult.reason}`
              : `row_policy_catalog_capability_unknown:${catalogResult.reason}`,
        manifestPathDigest:
          catalogResult.status === "loaded" ? catalogResult.manifestPathDigest : undefined,
        manifestContentDigest:
          catalogResult.status === "loaded" ? catalogResult.manifestContentDigest : undefined,
        overlayContentDigest:
          catalogResult.status === "loaded" ? catalogResult.overlayContentDigest : undefined,
        catalogCapability: capability.status,
        catalogCapabilityReason: capability.reason
      };
    }

    // Which Roles grant this table?
    const roleGrants: PreviewRoleGrant[] = [];
    const grantingRoleIds = new Set<string>();
    let roleFailure: string | undefined;
    for (const id of roleIds) {
      const compiled = compiledRoles.get(id);
      if (compiled?.error) {
        const relevant =
          roleMayTargetTable(candidate.roles?.[id], {
            connection: runtimeTableKey.connectionId,
            schema: runtimeTableKey.schema,
            name: runtimeTableKey.sourceName
          }) ||
          errorMentionsTable(compiled.error, {
            connection: runtimeTableKey.connectionId,
            name: runtimeTableKey.sourceName
          });
        if (relevant) {
          roleFailure = compiled.error;
          break;
        }
        continue;
      }
      const grant = grantIndexByRole
        .get(id)
        ?.get(capabilityIdentityKey(runtimeTableKey.connectionId, runtimeTableKey.schema, runtimeTableKey.sourceName));
      if (!grant) continue;
      roleGrants.push({ roleId: id, grant });
      grantingRoleIds.add(id);
    }

    const echoed = options?.requestedEcho?.get(
      capabilityIdentityKey(table.connectionId, table.schema, table.sourceName)
    );
    const tableOutcome: RowPolicyPreviewTableOutcome = {
      tableKey: runtimeTableKey,
      requested: echoed ?? {
        connection: runtimeTableKey.connectionId,
        schema: runtimeTableKey.schema,
        name: runtimeTableKey.sourceName
      },
      catalog
    };

    if (roleFailure) {
      tableOutcome.error = {
        code: "ROW_POLICY_PREVIEW_FAILED",
        message: roleFailure,
        reason: roleFailure
      };
      sink(tableOutcome);
      continue;
    }

    if (roleGrants.length === 0) {
      tableOutcome.error = {
        code: "ROW_POLICY_NO_APPLICABLE_GRANT",
        message: "row_policy_no_applicable_grant",
        reason: "row_policy_no_applicable_grant"
      };
      sink(tableOutcome);
      continue;
    }

    // Agents that can reach this table: their Role Set intersects the granting Roles.
    const agentInputs: PreviewAgentInput[] = [];
    // EXACTLY the read key `computeFinalRowsForTable` applies to each input
    // (the membership probe and `lookupFinalRows` both read THIS key only).
    const inputSourceKey = constraintsSourceKey(runtimeTableKey.connectionId, runtimeTableKey.sourceName);
    // One one-key record VIEW per (table, retained resolution): group peers
    // share it, and `computeFinalRowsForTable` observes through it exactly the
    // full record's single-key read — a present key reads back the identical
    // grant (the original scoped reference, or the phase `{kind:"all"}`
    // singleton in place of that key's historical `{kind:"all"}` value), an
    // absent key reads `undefined`, and a legacy resolution's absent record
    // stays `undefined`. Outputs are and remain value-shaped throughout.
    const inputViewByResolution = new Map<LeanAgentResolution, Record<string, RowGrant> | undefined>();
    for (const { user: agent, index, roleIds: agentRoleIds } of usersWithRoles) {
      // REQ-0294 (LUCY-039): disabled Agents are skipped before resolveAgentOnce.
      if (agent.enabled === false) continue;
      if (!agentRoleIds.some((id) => grantingRoleIds.has(id))) continue;
      throwIfPreviewAborted(options?.aborted);
      const resolved = agentResolutions.get(index) ?? await resolveAgentOnce(index, agent);
      if (!resolved.ok) {
        tableOutcome.error = {
          code: "ROW_POLICY_PREVIEW_FAILED",
          message: resolved.reason,
          reason: resolved.reason
        };
        agentInputs.length = 0;
        break;
      }
      let inputView = inputViewByResolution.get(resolved);
      if (inputView === undefined && !inputViewByResolution.has(resolved)) {
        if (resolved.finalRows === undefined) {
          inputView = undefined;
        } else {
          const own = lookupLeanFinalRows(resolved.finalRows, inputSourceKey);
          inputView = own === undefined ? EMPTY_FINAL_ROWS_VIEW : { [inputSourceKey]: own };
        }
        inputViewByResolution.set(resolved, inputView);
      }
      agentInputs.push({
        agentId: agent.id,
        finalRowsBySource: inputView
      });
    }
    if (tableOutcome.error) {
      sink(tableOutcome);
      continue;
    }

    const computed = computeFinalRowsForTable(runtimeTableKey, roleGrants, agentInputs);
    if (!computed.ok) {
      tableOutcome.error = {
        code: "ROW_POLICY_PREVIEW_FAILED",
        message: computed.reason,
        reason: computed.reason
      };
      sink(tableOutcome);
      continue;
    }
    tableOutcome.preview = computed.preview;
    sink(tableOutcome);
  }
}

/**
 * The DISPLAY retention of the shared traversal — the historical behavior:
 * one full RowPolicyPreviewTableOutcome per affected table is retained for
 * the whole phase and returned.
 *
 * The SAME function serves the standalone preview and the pre-save final
 * preview, so the two can never diverge.
 */
export async function previewSessionTables(
  session: RowPolicyPreviewSession,
  options?: {
    /** REQ-0172 Day-0 — cooperative abort probe (read-only phases only). */
    aborted?: () => boolean;
    /** Display scope: traverse only these canonical identities. */
    onlyIdentities?: ReadonlySet<string>;
    /** Display scope: echo the caller's table triple on each runtime hit. */
    requestedEcho?: ReadonlyMap<string, { connection: string; schema: string; name: string }>;
  }
): Promise<RowPolicyPreviewTableOutcome[]> {
  const outcomes: RowPolicyPreviewTableOutcome[] = [];
  // Display retention always needs truthful per-table catalog summaries.
  await traverseSessionTables(session, (outcome) => {
    outcomes.push(outcome);
  }, options);
  return outcomes;
}

/** The FIRST rejecting table's failure snapshot — the same (requested, error) pair the display path reports. */
export interface RowPolicyPreviewRejection {
  /** The table identity as the Admin asked for it (case preserved). */
  requested: { connection: string; schema: string; name: string };
  tableKey: RowPolicyPreviewTableKey;
  error: { code: string; message: string; reason: string };
}

/**
 * The COMPACT aggregation of the shared traversal — every observation the
 * confirmation / strict verification needs, WITHOUT retaining the N×M
 * display structs (per-table union grants, roleIds, catalog summaries and
 * the per-(table, Agent) finalRows entries). Each table's outcome is still
 * computed (one table at a time, through the very same
 * `computeFinalRowsForTable`) and then released, so a wide impact surface
 * (thousands of tables × hundreds of reachable Agents) no longer requires
 * retaining every display struct simultaneously.
 */
export interface RowPolicyPreviewObservation {
  /** The runtime-resolved key of EVERY affected table, in impact order (the same sequence the display sink emits). */
  tableKeys: RowPolicyPreviewTableKey[];
  /** Every Agent id appearing in any table's `finalRowsByAgent`, de-duplicated in first-observation order. */
  agentIds: string[];
  /** True iff EVERY affected table accepted a confirmation under this removeRole mode. */
  acceptsConfirmation: boolean;
  /** The first rejecting table in impact order — present iff `acceptsConfirmation` is false. */
  firstRejection?: RowPolicyPreviewRejection;
}

/**
 * The same complete traversal as `previewSessionTables` — every affected
 * table, every Role membership check, denial, personal constraint, catalog /
 * capability provenance read and early-failure branch in the same order —
 * aggregated into a `RowPolicyPreviewObservation` instead of retaining the
 * display outcomes.
 *
 * Acceptance uses the SAME `previewOutcomeAcceptsConfirmation` rule against
 * the same transient per-table outcome, so `acceptsConfirmation` /
 * `firstRejection` equal the display mode's `every(...)` / first failing
 * outcome for the same session, and normalizing `tableKeys` / `agentIds`
 * yields exactly the display mode's coverage sets.
 */
export async function observeSessionTables(
  session: RowPolicyPreviewSession,
  options: {
    /** Whether the candidate REMOVES the Role — the legacy acceptance rule (a grant-less table accepts a Role deletion). */
    removeRole: boolean;
    /** REQ-0172 Day-0 — cooperative abort probe (read-only phases only). */
    aborted?: () => boolean;
  }
): Promise<RowPolicyPreviewObservation> {
  const tableKeys: RowPolicyPreviewTableKey[] = [];
  const agentIdSet = new Set<string>();
  const agentIds: string[] = [];
  let acceptsConfirmation = true;
  let firstRejection: RowPolicyPreviewRejection | undefined;
  // Compact sink never retains catalog summaries — skip the per-table probe.
  await traverseSessionTables(session, (outcome) => {
    tableKeys.push(outcome.tableKey);
    for (const entry of outcome.preview?.finalRowsByAgent ?? []) {
      if (agentIdSet.has(entry.agentId)) continue;
      agentIdSet.add(entry.agentId);
      agentIds.push(entry.agentId);
    }
    if (previewOutcomeAcceptsConfirmation(outcome, options.removeRole)) return;
    acceptsConfirmation = false;
    // Every non-preview outcome carries its error (see the traversal).
    firstRejection ??= {
      requested: outcome.requested,
      tableKey: outcome.tableKey,
      error: outcome.error!
    };
  }, { aborted: options.aborted, skipCatalog: true });
  return { tableKeys, agentIds, acceptsConfirmation, firstRejection };
}

type RequestedTableIdentity = { connection: string; schema: string; name: string };

/**
 * Display scope. Resolve each requested table the same way the impact set
 * does, then keep only the hits. A physical alias or a case difference lands
 * on the runtime table; a name that is still outside the impact is a miss.
 */
function displayRequestScope(
  session: RowPolicyPreviewSession,
  tables: RequestedTableIdentity[]
): {
  onlyIdentities: Set<string>;
  requestedEcho: Map<string, RequestedTableIdentity>;
  misses: RequestedTableIdentity[];
} {
  const sourceMapIndex = indexSourceMapEntries(session.context.sourceMap);
  const impactKeys = new Set(
    session.impact.tables.map((table) => capabilityIdentityKey(table.connectionId, table.schema, table.sourceName))
  );
  const onlyIdentities = new Set<string>();
  const requestedEcho = new Map<string, RequestedTableIdentity>();
  const misses: RequestedTableIdentity[] = [];
  for (const table of tables) {
    const resolved = resolveRuntimeTableKey(sourceMapIndex, {
      connectionId: table.connection,
      schema: table.schema,
      sourceName: table.name
    });
    const runtimeKey = resolved
      ? capabilityIdentityKey(resolved.connectionId, resolved.schema, resolved.sourceName)
      : undefined;
    if (!runtimeKey || !impactKeys.has(runtimeKey)) {
      misses.push(table);
      continue;
    }
    onlyIdentities.add(runtimeKey);
    if (!requestedEcho.has(runtimeKey)) {
      requestedEcho.set(runtimeKey, {
        connection: table.connection,
        schema: table.schema,
        name: table.name
      });
    }
  }
  return { onlyIdentities, requestedEcho, misses };
}

/** A requested table that is not in the impact. No catalog read, and not a success. */
function unmatchedDisplayOutcome(table: RequestedTableIdentity): RowPolicyPreviewTableOutcome {
  return {
    tableKey: {
      connectionId: table.connection,
      schema: table.schema,
      sourceName: table.name
    },
    requested: { connection: table.connection, schema: table.schema, name: table.name },
    catalog: {
      status: "catalog_capability_unknown",
      catalogLoaded: false,
      reason: "row_policy_no_applicable_grant"
    },
    error: {
      code: "ROW_POLICY_NO_APPLICABLE_GRANT",
      message: "row_policy_no_applicable_grant",
      reason: "row_policy_no_applicable_grant"
    }
  };
}

/**
 * Spec §5.3 / §14.2.2 — preview a row-policy draft against the in-memory candidate.
 *
 * Read-only: the candidate is never written and the committed policy is never
 * swapped in. The result is bound to `candidateDigest` and reports
 * `basePolicyVersion` so the caller can require a fresh preview after a baseline
 * change.
 *
 * The confirmation is signed ONLY when every affected table succeeded.
 */
export { readLastCompileSliceMaxMs };

export async function previewRowPolicyDraft(
  request: RowPolicyPreviewRequest
): Promise<RowPolicyPreviewOutcome> {
  const baseline = request.authorityBaseline ?? await (async () => {
    const { readAccessYamlVersion } = await import("../admin/access-config.js");
    const current = await readAccessYamlVersion(await resolveProjectRootSafe());
    return { config: await getAccessConfig({ fresh: true }), version: current.version };
  })();
  const currentConfig = baseline.config;

  // A partial display must not reuse the save walk. confirmationOnly keeps
  // the complete impact even if the caller also set requestedOnly.
  const requestedOnly = request.requestedOnly === true && request.confirmationOnly !== true;
  const session = await buildRowPolicyPreviewSession({
    roleId: request.roleId,
    role: request.removeRole ? undefined : request.role,
    removeRole: request.removeRole,
    baseConfig: currentConfig,
    baseAccessVersion: baseline.version,
    ...(request.window ? { window: request.window } : {}),
    ...(request.clientGone ? { aborted: request.clientGone } : {}),
    ...(requestedOnly ? { skipCompileInputs: true } : {})
  });

  // Confirmation-only mode runs the SAME complete traversal through the
  // compact sink: the per-table / per-Agent validation, denial, personal
  // constraints and early failures are identical and in the same order; only
  // the display retention (and per-table catalog summary probes) are dropped.
  let tables: RowPolicyPreviewTableOutcome[] = [];
  let ok: boolean;
  let failure: RowPolicyPreviewOutcome["failure"];
  try {
    if (request.confirmationOnly === true) {
      // Compact sink skips per-table catalog probes (`skipCatalog`). Phase
      // teardown (`dispose()`) runs only in `finally` AFTER Agent binding／
      // traversal so personal constraints always see the sealed snapshot
      // (Codex B-04), and only when this call owns the window (`!request.window`).
      const observation = await observeSessionTables(session, {
        removeRole: request.removeRole === true,
        ...(request.clientGone ? { aborted: request.clientGone } : {})
      });
      ok = observation.acceptsConfirmation;
      if (observation.firstRejection) {
        failure = {
          table: observation.firstRejection.requested,
          error: observation.firstRejection.error
        };
      }
    } else {
      const displayScope = requestedOnly ? displayRequestScope(session, request.tables) : undefined;
      tables = await previewSessionTables(session, {
        ...(request.clientGone ? { aborted: request.clientGone } : {}),
        ...(displayScope
          ? { onlyIdentities: displayScope.onlyIdentities, requestedEcho: displayScope.requestedEcho }
          : {})
      });
      if (displayScope) {
        tables = [...tables, ...displayScope.misses.map(unmatchedDisplayOutcome)];
      }
      ok = tables.every((outcome) => previewOutcomeAcceptsConfirmation(outcome, request.removeRole === true));
    }
  } finally {
    if (!request.window) {
      session.window.dispose();
    }
  }

  // requestedOnly walked a subset. Signing session.impact here would claim
  // coverage the catalog sweep never performed.
  let confirmation: RowPolicyPreviewConfirmation | undefined = ok && !requestedOnly
    ? makeRowPolicyPreviewConfirmation(session)
    : undefined;
  if (confirmation && request.proof) {
    const proof = request.proof;
    const targetVersion = roleObjectVersionForProof(currentConfig, request.roleId) ?? null;
    const source: PreviewProofObjectRef | null =
      proof.operation === "role.copy" && typeof proof.copySourceRoleId === "string" && proof.copySourceRoleId
        ? (() => {
            const version = roleObjectVersionForProof(currentConfig, proof.copySourceRoleId!);
            return version ? { roleId: proof.copySourceRoleId!, version } : null;
          })()
        : null;
    // Mint preconditions mirror the object-existence contract per operation
    // (spec B-1 凭据绑定表): create / copy targets must be absent, patch /
    // delete targets must exist, copy needs a live source. When they cannot be
    // bound the confirmation simply carries NO proof → the save degrades to
    // the legacy strict recompute; a mint failure never fails a good preview.
    const binds =
      proof.operation === "role.create"
        ? targetVersion === null
        : proof.operation === "role.copy"
          ? targetVersion === null && source !== null
          : targetVersion !== null;
    if (binds) {
      try {
        // REQ-0172 B-2 — optional authority evidence at mint.
        // Explicit token wins; otherwise resolve under honest fence answers
        // (publish ALS / connection-capability ALS or explicit mint flags).
        // Unmanaged fences → null → save stays on strict recompute. Incomplete
        // evidence must NOT fail a good preview.
        const authorityProof = await resolveAuthorityProofForPreviewMint(proof);
        const issue = sharedPreviewProofLifecycle.mint({
          projectId: proof.projectId,
          actorAccountId: proof.actorAccountId,
          actorIdentityId: proof.actorIdentityId,
          operation: proof.operation,
          target: { roleId: request.roleId, version: targetVersion },
          source,
          candidateDigest: confirmation.candidateDigest,
          baseAccessVersion: confirmation.baseAccessVersion,
          basePolicyVersion: confirmation.basePolicyVersion,
          compileInputsDigest: confirmation.compileInputsDigest,
          impactDigest: confirmation.impactDigest,
          affectedTables: confirmation.affectedTables,
          affectedAgentIds: confirmation.affectedAgentIds,
          authorityProof
        });
        confirmation = { ...confirmation, previewProof: issue.previewProof };
      } catch {
        // Degrade: the confirmation stays proof-less, so the save takes the
        // legacy strict recompute path (never fails a legitimate preview).
      }
    }
  }

  return {
    ok,
    candidateDigest: session.candidateDigest,
    basePolicyVersion: session.basePolicyVersion,
    confirmation,
    ...(failure ? { failure } : {}),
    disabledSkippedCount: session.impact.disabledSkippedAgents.length,
    disabledSkippedAgents: session.impact.disabledSkippedAgents,
    tables
  };
}

async function resolveProjectRootSafe(): Promise<string> {
  const { resolveProjectRoot } = await import("../project.js");
  return resolveProjectRoot();
}

/**
 * REQ-0172 B-2 — resolve the server-held authority proof for a preview mint.
 * Explicit `authorityProof` wins; otherwise managed-mint inputs are resolved
 * under honest fence answers. Unmanaged / incomplete → null (strict).
 */
export async function resolveAuthorityProofForPreviewMint(
  proof: RowPolicyPreviewProofOptions
): Promise<string | null> {
  if (typeof proof.authorityProof === "string" && proof.authorityProof.trim()) {
    return proof.authorityProof.trim();
  }
  const mint = proof.authorityMint;
  if (!mint) return null;
  const evidence = await resolveRowPolicyAuthorityEvidence({
    projectRoot: proof.projectId,
    connectionIds: mint.connectionIds,
    permission: mint.permission,
    publishFenceManaged: mint.publishFenceManaged,
    connectionFenceManaged: mint.connectionFenceManaged,
    contentFenceManaged: mint.contentFenceManaged,
    capabilityRegistry: mint.capabilityRegistry,
    publishVerdict: mint.publishVerdict,
    publish: mint.publish
  });
  return evidence.authorityProof;
}

// ─── the pre-save final preview ───────────────────────────────────────────────────

export interface RowPolicyConfirmationVerification {
  ok: boolean;
  reason?: RowPolicyPreviewRejectionReason;
  message?: string;
  detail?: Record<string, unknown>;
  /** The rebuilt session — present when the verification reached the preview step. */
  session?: RowPolicyPreviewSession;
  /** The final per-table preview — present in FULL-retention mode when the verification reached it. */
  outcomes?: RowPolicyPreviewTableOutcome[];
  /** The compact traversal aggregation — present in COMPACT-retention mode when the verification reached it. */
  observation?: RowPolicyPreviewObservation;
  /**
   * REQ-0172 B-2 — how confirmation was admitted.
   * - `fast`: confirmExactCurrentProof matched; zero per-table catalog I/O.
   * - `strict`: full recompute (legacy / missing / incomplete authority).
   */
  path?: "fast" | "strict";
}

/**
 * Spec §14.2.2 — verify a save confirmation INSIDE the shared publish window.
 *
 * The server never trusts the table / Agent list the client echoed back: it
 * rebuilds the candidate from the FRESH access snapshot, re-reads the compile
 * inputs, recomputes the complete impact surface and re-runs the SAME final
 * preview, then compares every digest.
 *
 * The comparison order is the contract's order (spec §14.2.2):
 *   baseline → final preview → policy baseline → compile inputs → impact →
 *   candidate → final preview coverage.
 *
 * REQ-0172 B-2 — when a claimed `authorityProof` is supplied together with a
 * fence-fresh composite verdict, {@link confirmExactCurrentProof} may admit a
 * fast path (zero per-table catalog I/O). Missing / incomplete evidence falls
 * through to the strict recompute below; known drift rejects with
 * `authority_drift` before any durable intent.
 *
 * Every rejection happens BEFORE the durable intent and before any
 * configuration write: zero configuration write, zero row-policy intent.
 */
/**
 * A table with no remaining grant is a successful description of a Role
 * deletion: the table is not granted. It is not 「全部行」, and it is not a
 * confirmation of any other write.
 */
function previewOutcomeAcceptsConfirmation(
  outcome: RowPolicyPreviewTableOutcome,
  removeRole: boolean
): boolean {
  if (outcome.preview) return true;
  return removeRole && outcome.error?.reason === "row_policy_no_applicable_grant";
}

export async function verifyRowPolicyPreviewConfirmation(params: {
  roleId: string;
  /** The candidate Role (draft) that is about to be written. */
  role?: unknown;
  /** The candidate is the configuration with this Role removed. */
  removeRole?: boolean;
  /** The untrusted confirmation from the request body. */
  confirmation: unknown;
  /** The FRESH access configuration, read inside the publish window. */
  baseConfig: AccessConfig;
  /** The FRESH access.yaml version, read inside the publish window. */
  baseAccessVersion: string;
  /**
   * REQ-0172 W2b — the locked write phase's OWN window. When supplied, the
   * strict recompute (session build + final preview) shares the window's
   * capability / field-catalog reads and role-compile memo with the other
   * checks of the same phase (role resolve, governance gate, RACS digest).
   * The comparison order, rejection reasons and the strict-recompute
   * semantics are unchanged; omitting it keeps the historical per-call
   * standalone window.
   */
  window?: RowPolicyPreviewWindow;
  /**
   * Retention of the strict recompute's per-table products:
   * - "full" (default, historical): every RowPolicyPreviewTableOutcome is
   *   retained and returned as `outcomes`.
   * - "compact": the SAME complete traversal (every affected table, every
   *   Role membership, denial, personal constraint, digest / provenance read
   *   and early failure, in the same order) is aggregated into `observation`
   *   — the table coverage keys and unique Agent coverage ids are computed
   *   exactly as the display mode produces them, but the N×M display structs
   *   are NOT retained.
   *
   * The comparison order, digest semantics, rejection reasons and the
   * preview-failed vs digest-mismatch precedence are IDENTICAL in both modes.
   * Callers that consume nothing but `ok` / `reason` / `message` / `detail`
   * (every save route) should pass "compact".
   */
  retention?: "full" | "compact";
  /**
   * REQ-0172 B-2 — server-held authority evidence from the admitted proof
   * claim. Absent / null → strict recompute (legacy or incomplete mint).
   */
  authorityProof?: string | null;
  /**
   * REQ-0172 B-2 — fence-fresh composite verdict for `confirmExactCurrentProof`.
   * When omitted, an authority-bearing claim cannot fast-confirm and falls
   * through to strict recompute (honest incomplete evidence).
   */
  authorityComposite?: AuthoritativeCompositeVerdict;
}): Promise<RowPolicyConfirmationVerification> {
  const { roleId, role, removeRole, confirmation, baseConfig, baseAccessVersion } = params;

  const parsed = parseRowPolicyConfirmation(confirmation);
  if (!parsed) {
    return {
      ok: false,
      reason: "missing",
      message: describeRowPolicyPreviewRejection("missing")
    };
  }
  if (parsed.vocabularyVersion !== ROW_POLICY_CONFIRMATION_VOCABULARY_VERSION) {
    return {
      ok: false,
      reason: "missing",
      message: describeRowPolicyPreviewRejection("missing"),
      detail: {
        expectedVocabularyVersion: ROW_POLICY_CONFIRMATION_VOCABULARY_VERSION,
        actualVocabularyVersion: parsed.vocabularyVersion
      }
    };
  }

  // 1) REQ-0260 HWS-02 — the global `baseAccessVersion` must NOT invalidate
  //    this confirmation on its own. A concurrent write to an UNRELATED Role
  //    bumps the global version; the preview was taken against this Role's
  //    inputs, not the whole document. The strict recompute below
  //    (`compileInputsDigest` / `impactDigest` / `candidateDigest`) is the
  //    real safety fence: it covers this Role's source map, enabled tables,
  //    schema manifest, overlay and catalog capability (NOT other Roles).
  //    Keep the drift as a diagnostic only; any change that actually affects
  //    this Role still rejects with `compile_inputs_changed` /
  //    `impact_changed` / `candidate_mismatch`.
  if (baseAccessVersion !== parsed.baseAccessVersion) {
    console.warn(
      `[row-policy-preview] baseline drift role=${roleId} previewed=${parsed.baseAccessVersion} now=${baseAccessVersion}; strict recompute decides`
    );
  }

  // 1b) REQ-0172 B-2 — optional fast path via confirmExactCurrentProof.
  //     Only when the claim carried a NON-EMPTY authority proof string AND
  //     the fence owner supplied a fresh composite. Explicit `null` / `""` /
  //     whitespace (unmanaged mint) must NEVER enter the fast-path branch —
  //     fall straight to strict recompute. Known drift → reject before any
  //     session / catalog I/O.
  const claimedAuthorityProof =
    typeof params.authorityProof === "string" ? params.authorityProof.trim() : "";
  if (claimedAuthorityProof) {
    const current: AuthoritativeCompositeVerdict =
      params.authorityComposite ??
      ({ state: "unavailable", reason: "permission_incomplete" } as const);
    const exact = confirmExactCurrentProof(claimedAuthorityProof, current);
    if (exact.kind === "reject") {
      return {
        ok: false,
        reason: "authority_drift",
        message: describeRowPolicyPreviewRejection("authority_drift"),
        detail: { confirm: exact.reason, ...(exact.detail ?? {}) },
        path: "fast"
      };
    }
    if (exact.kind === "fast_confirm") {
      // Cheap in-memory candidate digest check — still no per-table catalog I/O.
      const candidate: AccessConfig = removeRole
        ? {
            ...baseConfig,
            roles: Object.fromEntries(
              Object.entries(baseConfig.roles ?? {}).filter(([id]) => id !== roleId)
            )
          }
        : role
          ? {
              ...baseConfig,
              roles: {
                ...(baseConfig.roles ?? {}),
                [roleId]: role as NonNullable<AccessConfig["roles"]>[string]
              }
            }
          : baseConfig;
      const candidateDigest = computeCandidateDigest({
        roleId,
        role: removeRole ? null : (role ?? candidate.roles?.[roleId] ?? null)
      });
      if (candidateDigest !== parsed.candidateDigest) {
        return {
          ok: false,
          reason: "candidate_mismatch",
          message: describeRowPolicyPreviewRejection("candidate_mismatch"),
          detail: {
            expectedCandidateDigest: parsed.candidateDigest,
            actualCandidateDigest: candidateDigest
          },
          path: "fast"
        };
      }
      return { ok: true, path: "fast" };
    }
    // strict_recompute — fall through.
  }

  // 2) Rebuild the candidate from the fresh configuration (strict recompute).
  const session = await buildRowPolicyPreviewSession({
    roleId,
    role: removeRole ? undefined : role,
    removeRole,
    baseConfig,
    baseAccessVersion,
    ...(params.window ? { window: params.window } : {})
  });

  // 3) Re-run the SAME final preview over the complete impact surface.
  //    Spec §14.2.2 — the preview runs BEFORE the digest comparisons: a preview
  //    that cannot be produced is the real reason and must not be reported as a
  //    changed digest.
  //    Exactly one of `outcomes` (full retention) / `observation` (compact
  //    retention) is populated below; both come from the SAME traversal.
  const retention = params.retention ?? "full";
  let outcomes: RowPolicyPreviewTableOutcome[] | undefined;
  let observation: RowPolicyPreviewObservation | undefined;
  try {
    outcomes = retention === "full" ? await previewSessionTables(session) : undefined;
    observation = retention === "compact"
      ? await observeSessionTables(session, { removeRole: removeRole === true })
      : undefined;
  } finally {
    // REQ-0172 H-01 / B-04 — tear down the phase's catalog entries and parsed
    // manifests ONLY when this verification owns the window (`!params.window`)
    // and AFTER traversal has finished. Caller-owned windows stay sealed for
    // subsequent governance-gate / RACS consumers.
    if (!params.window) {
      session.window.dispose();
    }
  }
  const failed = outcomes
    ? outcomes.find((outcome) => !previewOutcomeAcceptsConfirmation(outcome, removeRole === true))
    : !observation!.acceptsConfirmation
      ? observation!.firstRejection
      : undefined;
  if (failed) {
    return {
      ok: false,
      reason: "preview_failed",
      message: describeRowPolicyPreviewRejection("preview_failed"),
      detail: {
        table: failed.requested,
        error: failed.error ?? null
      },
      session,
      ...(outcomes ? { outcomes } : {}),
      ...(observation ? { observation } : {})
    };
  }

  // 4) REQ-0260 HWS-02 — the runtime policy version is a GLOBAL digest of the
  //    whole access document; a concurrent write to an UNRELATED Role must not
  //    invalidate this confirmation. Keep the drift as a diagnostic; the
  //    strict recompute digests below remain the fence.
  if (session.basePolicyVersion !== parsed.basePolicyVersion) {
    console.warn(
      `[row-policy-preview] policy version drift role=${roleId} previewed=${parsed.basePolicyVersion} now=${session.basePolicyVersion}; strict recompute decides`
    );
  }

  if (session.compileInputsDigest !== parsed.compileInputsDigest) {
    return {
      ok: false,
      reason: "compile_inputs_changed",
      message: describeRowPolicyPreviewRejection("compile_inputs_changed"),
      detail: {
        expectedCompileInputsDigest: parsed.compileInputsDigest,
        actualCompileInputsDigest: session.compileInputsDigest
      },
      session
    };
  }

  if (session.candidateDigest !== parsed.candidateDigest) {
    return {
      ok: false,
      reason: "candidate_mismatch",
      message: describeRowPolicyPreviewRejection("candidate_mismatch"),
      detail: {
        expectedCandidateDigest: parsed.candidateDigest,
        actualCandidateDigest: session.candidateDigest
      },
      session
    };
  }

  if (session.impactDigest !== parsed.impactDigest) {
    return {
      ok: false,
      reason: "impact_changed",
      message: describeRowPolicyPreviewRejection("impact_changed"),
      detail: {
        expectedImpactDigest: parsed.impactDigest,
        actualImpactDigest: session.impactDigest,
        expectedAffectedTables: parsed.affectedTables,
        actualAffectedTables: session.impact.tables,
        expectedAffectedAgentIds: parsed.affectedAgentIds,
        actualAffectedAgentIds: session.impact.agentIds
      },
      session
    };
  }

  // 5) The final preview must cover EXACTLY the confirmed impact surface.
  //    Both retention modes aggregate the SAME coverage: table keys in
  //    traversal order and the union of per-table Agent ids; the canonical
  //    normalize + sort below makes the compact observation identical to the
  //    display mode's flatMap result.
  const previewedTables = normalizeAffectedTables(
    outcomes
      ? outcomes.map((outcome) => ({
          connectionId: outcome.tableKey.connectionId,
          schema: outcome.tableKey.schema,
          sourceName: outcome.tableKey.sourceName
        }))
      : observation!.tableKeys
  );
  const previewedAgentIds = normalizeAffectedAgentIds(
    outcomes
      ? outcomes.flatMap((outcome) =>
          (outcome.preview?.finalRowsByAgent ?? []).map((entry) => entry.agentId)
        )
      : observation!.agentIds
  );
  const expectedTables = normalizeAffectedTables(parsed.affectedTables);
  const expectedAgentIds = normalizeAffectedAgentIds(parsed.affectedAgentIds);
  const tablesMatch =
    previewedTables.length === expectedTables.length &&
    previewedTables.every(
      (table, index) => rowPolicyTableKey(table) === rowPolicyTableKey(expectedTables[index]!)
    );
  const agentsMatch =
    previewedAgentIds.length === expectedAgentIds.length &&
    previewedAgentIds.every((id, index) => id === expectedAgentIds[index]);

  if (!tablesMatch || !agentsMatch) {
    return {
      ok: false,
      reason: "impact_changed",
      message: describeRowPolicyPreviewRejection("impact_changed"),
      detail: {
        expectedAffectedTables: expectedTables,
        previewedTables,
        expectedAffectedAgentIds: expectedAgentIds,
        previewedAgentIds
      },
      session,
      ...(outcomes ? { outcomes } : {}),
      ...(observation ? { observation } : {})
    };
  }

  return {
    ok: true,
    path: "strict",
    session,
    ...(outcomes ? { outcomes } : {}),
    ...(observation ? { observation } : {})
  };
}

// ─── REQ-0172 (B-1) — preview proof admission at the save path ────────────────

/**
 * The current object version a proof binds: the serialized
 * `BaseObjectVersion` of the Role as it lives in access.yaml. Roles that live
 * only in templates cannot be bound here — a proof is simply not minted for
 * them and the save stays on the legacy strict recompute.
 */
export function roleObjectVersionForProof(
  config: { roles?: Record<string, unknown> | undefined },
  roleId: string
): string | undefined {
  const role = config.roles?.[roleId] as YamlRole | undefined;
  if (!role || !role.allow) return undefined;
  return serializeBaseObjectVersion(computeRoleBaseObjectVersion(roleId, role));
}

/** Handle for ONE admitted proof: settle EXACTLY once (later calls no-op). */
export interface RowPolicyPreviewProofHandle {
  settle(terminal: PreviewProofTerminal): void;
  /**
   * REQ-0172 B-2 — server-held authority evidence captured at mint. `null`
   * means the mint could not prove a complete composite → save stays on
   * strict recompute. Never logged / never on the wire.
   */
  authorityProof: string | null;
}

export type RowPolicyPreviewProofAdmission =
  | { kind: "legacy" } // no proof on the wire → the legacy strict recompute path
  | { kind: "claimed"; claim: RowPolicyPreviewProofHandle }
  | { kind: "rejected"; reason: PreviewProofClaimFailureReason };

/** The route-side binding a save must reproduce — see spec B-1 凭据绑定表. */
export interface RowPolicyPreviewProofRouteBinding {
  operation: PreviewProofOperation;
  projectId: string;
  actorAccountId: string;
  actorIdentityId: string;
  target: PreviewProofObjectRef;
  source: PreviewProofObjectRef | null;
  /** RACS write-attempt identity; `null` / `null` for legacy entry points. */
  operationId: string | null;
  requestDigest: string | null;
}

/**
 * Admit an echoed confirmation's `previewProof` INSIDE the publish window,
 * after authentication + RACS receipt replay and after the fresh CAS decode —
 * and BEFORE any durable intent. The echoed confirmation is untrusted: the
 * claim binds its digests / affected arrays against the minted record, so
 * tampering, drift, expiry, eviction, restart or cross-actor reuse reject
 * with 409 (`ROW_POLICY_PREVIEW_REQUIRED`). A valid-format proof that was
 * never issued is "unknown" and is NEVER silently accepted. An admitted
 * proof carries optional B-2 `authorityProof` for {@link confirmExactCurrentProof};
 * missing / incomplete authority evidence falls through to strict recompute.
 *
 * `committed` / `uncertain` consume; an explicit `confirmed_not_committed`
 * re-arms ONLY non-empty-operation-ID entries for a same-ID + same-request
 * retry. Proof bytes never surface: not in RACS digests, audit, receipts or
 * error payloads.
 */
export function admitRowPolicyPreviewProof(
  confirmation: unknown,
  binding: RowPolicyPreviewProofRouteBinding
): RowPolicyPreviewProofAdmission {
  const parsed = parseRowPolicyConfirmation(confirmation);
  if (parsed?.previewProof) {
    const admission = sharedPreviewProofLifecycle.claim(parsed.previewProof, {
      projectId: binding.projectId,
      actorAccountId: binding.actorAccountId,
      actorIdentityId: binding.actorIdentityId,
      operation: binding.operation,
      target: binding.target,
      source: binding.source,
      candidateDigest: parsed.candidateDigest,
      baseAccessVersion: parsed.baseAccessVersion,
      basePolicyVersion: parsed.basePolicyVersion,
      compileInputsDigest: parsed.compileInputsDigest,
      impactDigest: parsed.impactDigest,
      affectedTables: parsed.affectedTables,
      affectedAgentIds: parsed.affectedAgentIds,
      operationId: binding.operationId,
      requestDigest: binding.requestDigest
    });
    if (!admission.ok) return { kind: "rejected", reason: admission.reason };
    let settled = false;
    return {
      kind: "claimed",
      claim: {
        authorityProof: admission.authorityProof,
        settle(terminal: PreviewProofTerminal): void {
          if (settled) return;
          settled = true;
          sharedPreviewProofLifecycle.settle(admission.claim, terminal);
        }
      }
    };
  }
  // An explicitly present `previewProof` that did not survive parsing (a
  // malformed proof field or a malformed envelope around it) must NOT fall
  // through to the legacy path: reject BEFORE any durable intent, even where
  // the confirmation itself is not required.
  if (hasExplicitPreviewProofField(confirmation)) return { kind: "rejected", reason: "malformed" };
  return { kind: "legacy" };
}
