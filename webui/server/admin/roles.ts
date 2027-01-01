import {
  noteAccessWriteEditPhase,
  AccessObjectTargetChangedError,
  MixedVersionProtocolError,
  prepareRolesAgentMutation,
  readRolesAgentCompileInputsDigest,
  recheckRolesAgentWriteAccess,
  releaseRolesAgentInFlightClaim,
  replayRecordedRolesAgentWrite,
  rolesAgentRequestDigest,
  runPreparationWithBudget,
  runRolesAgentMutationRequest,
  runRolesAgentPublishWindow,
  sendAccessWriteRefusal
} from "./access-roles-agent-concurrent-edit.js";
import { preparationWallBudgetMsFromEnv } from "../runtime/authorization-write-liveness.js";
import { beginGovernanceListRead, endGovernanceListRead, isValidClientOperationId, noteGovernanceReadServed } from "./access-write-status.js";
import type { FastifyInstance, FastifyReply } from "fastify";
import { randomUUID } from "node:crypto";
import { parseAccessYamlDocument, stringifyAccessYamlDocument } from "../yaml-parse-async.js";
import { timeAsync, withRequestTiming } from "../entry-performance-timing.js";
import { canSendWritePendingSnapshot, displayBudgetFor } from "../display-http.js";
import { ADMIN_LIST_PAGE_SIZE, adminListPageErrorBody, parseAdminListPageQuery, sliceAdminListPage } from "./admin-list-pagination.js";
import { filterRolesListBySearch, normalizeAdminListSearchQuery } from "./admin-list-search.js";
import { readConnections, resolveProjectRoot } from "../project.js";
import { getAuditDb } from "./audit.js";
import {
  expandSelectorSourceNames,
  getVerifiedCommittedSourceMap,
  loadEnabledTablesByConnection,
  loadSourceMapSnapshot,
  computeAccessConfigDigest,
  computeEnabledTablesDigest,
  captureCommittedAclPreparation,
  TOOL_CLASSIFICATION_VERSION,
  normalizePermissionModelVersion,
  previewRolePermissionsForAdmin,
  absoluteDenyOrUnclassifiedReason,
  buildAdminPermissionContext,
  resolveRoleIds,
  type EffectivePermissions,
  type RoleCompileMemo,
  type SourceMapState
} from "../proxy/acl.js";
import { parseAccessConfigTextAsync, getAccessConfig } from "../proxy/identity.js";
import { recordCausalDiagnostic } from "../runtime/causal-diagnostics.js";
import { eventLoopDelaySnapshot } from "../runtime/event-loop-delay.js";
import { exactDistinctRowPolicyPredicates, parseRowPolicyShape } from "../proxy/row-policy.js";
import { parseRowPolicySqlCondition } from "../proxy/row-policy-sql.js";
import { DATA_QUERY_COMPILE_TOOL } from "../compile/constants.js";
import { checkCompileConfirmationInvalidation } from "../compile/invalidation.js";
import { compileSourceKey, type CompileDisclosure } from "../compile/disclosure.js";
import {
  acknowledgeCompileDisclosureRecords,
  actorKeyFromRequest,
  buildCompilePreview,
  compileOperationContentHash,
  lookupCompileOperationReplay,
  recordCompileOperationReceipt,
  checkCompileAdminPermission,
  computeCompileStatusForRole,
  computeRoleConcreteSources,
  detectCompileBoundChange,
  parseCompileConfirmation,
  parseCompileIntent,
  rejectClientCompileDisclosure,
  verifyAndBuildCompileDisclosure,
  type CompileAdminError,
  type CompileConfirmation,
  type CompileIntent,
  type CompileStatusItem
} from "../compile/admin.js";
import {
  compileSourcesOfRoleSelectors,
  invalidateAllCompileDisclosures,
  invalidateCompileDisclosuresForSources
} from "../compile/invalidation.js";
// L25-16 — 控制面工具登记表（角色保存路径校验 `allow.ops` 用）。
import { isControlPlaneTool, isOpsAssetKind, getOpsToolSpec } from "../ops/control-plane.js";
import {
  grantHasWikiTargetScope,
  normalizeGovernanceTool,
  normalizeOpsGrant,
  normalizeOpsTargetRoles,
  normalizeWikiInitialReaders,
  normalizeOpsWikiDirectoryPrefix,
  normalizeOpsWikiKey
} from "../ops/ops-grants.js";
import { requireOwnerForOps } from "../auth/guard.js";
import { yieldToEventLoop } from "./yield-slices.js";
import {
  admitRowPolicyPreviewProof,
  createRowPolicyPreviewWindow,
  roleObjectVersionForProof,
  verifyRowPolicyPreviewConfirmation
} from "../proxy/row-policy-preview.js";
import {
  describePreviewProofClaimFailure,
  hasExplicitPreviewProofField,
  parseRowPolicyConfirmation,
  proofActorFields,
  type PreviewProofTerminal
} from "./row-policy-confirmation.js";
import {
  buildPermissionAuthorityBindingFromLockBaseline,
  connectionIdsFromRowPolicyConfirmation,
  digestRolesAgentsAuthorityInputs,
  digestTemplateAuthorityInput,
  resolveRowPolicyAuthorityEvidence,
  type AuthoritativeCompositeVerdict,
  type LockInternalPermissionBaseline,
  type PermissionAuthorityBinding
} from "./row-policy-authority-generation.js";
import { readAccessRecoveryState } from "../access-recovery.js";
import { computeCandidateDigest, sha256Hex, stableJson } from "../config-digest.js";
import {
  enforceFirstGrantRevocationInvariant,
  sendFirstGrantRejection
} from "./req0161-first-grant.js";
import {
  ALL_ENABLED_WIDE_PACKAGE_OWNER_MESSAGE,
  roleIsAllEnabledWidePackage,
  widePackageOptionsFromConnections
} from "./all-enabled-wide-package.js";
import { expandTemplate, isDeleteProtectedRole, ROLE_TEMPLATES } from "./role-templates.js";
import {
  BUILTIN_ID_SCHEMA_VERSION,
  CANONICAL_BUILTIN_ROLE_IDS,
  LEGACY_BUILTIN_ROLE_IDS,
  builtinIdSchemaVersionOf,
  connectionIdsEquivalent,
  isBuiltinRoleId,
  isCatalogExplorerRoleId,
  isTemplateConfigOperatorRoleId,
  LUCY_CONFIG_ROLE_ID_LEGACY
} from "../../src/lib/builtinIds.js";
import {
  ACCESS_YAML_REL,
  ROLE_ID_RE,
  accessWriteResponseBody,
  attachRacsReceiptToNewSummary,
  buildRolesAgentRacsReceipt,
  evaluateRolesAgentRacsIdempotencyClaim,
  makeDiff,
  mapRacsIdempotencyRejectToHttp,
  readAccessYaml,
  readAccessYamlVersion,
  respondRacsIdempotencyReplay,
  runInAccessPublishWindow,
  writeAccessYaml,
  assertPreviewTokenMatches,
  assertRoleCreateAbsenceBaseline,
  assertRoleObjectBaseline,
  baseObjectVersionForAbsence,
  computeRoleAgentPreviewBinding,
  computeRoleBaseObjectVersion,
  mapConcurrentEditError,
  mergeConfigWithRole,
  readRoleBaseObjectVersion,
  resolveAccessWriteVersionMode,
  resolveCompileInputsDigest,
  resolveRolesAgentRacsOperation,
  serializeBaseObjectVersion,
  type AccessConfigWriteResult,
  type YamlAccessConfig,
  type YamlOpsGrant,
  type YamlPermissionModelVersion,
  type YamlRole,
  type YamlRowAccess,
  type YamlRowPolicy,
  type YamlTableSelector,
  type YamlUser
} from "./access-config.js";
import {
  evaluateAccessGovernanceGate,
  evaluateGovernanceOverride,
  recordAccessGovernanceGateEvent,
  type AccessGovernanceApprover,
  type AccessGovernanceGateDecision,
  type AccessGovernanceOverrideRequest
} from "../access-governance-gate.js";
import { ROW_POLICY_TEMPLATE_NAME_PATTERN } from "./row-policy-types.js";
import { expandRowPolicyTemplatesInConfig, type AccessConfigWithTemplates } from "./row-policy-templates.js";
import { actorIdFromRequest } from "../auth/guard.js";
import { auditActorFields, stableWalOperationActorKey, trustedActorFromRequest } from "../security/request-actor.js";
import type { FastifyRequest } from "fastify";
import { isDeepStrictEqual } from "node:util";
import { computeCandidateConfigDigest } from "./access-object-version.js";
import type { RacsReceipt } from "./access-write-status.js";
import { summarizeRoleSkillAccess } from "../proxy/skill-acl.js";
import {
  contextReferencesToRole,
  hasContextReferences,
  listContextInventory,
  loadEnrichmentSnapshot,
  summarizeRoleWikiAccess
} from "../proxy/context-inventory.js";
import { computeContextPolicyVersion } from "../proxy/context-policy.js";
import { getSecurityStore } from "../security/instance.js";
import { generationKey, hasPendingDisplayWrite } from "../display-generation.js";
import {
  AGENT_PERMISSION_SCOPES,
  DisplaySnapshotBusyError,
  getDisplaySnapshot,
  registerDisplayPrewarmer,
  type DisplayRequestBudget
} from "../display-snapshot.js";
import {
  compileAdminRoleListRows,
  readAccessSnapshot,
  type RoleListDisplayRow,
  type RoleListDisplaySource
} from "./permission-display.js";
import type { SplitWalRoleWritePort } from "../runtime/split-wal-role-write.js";
import type { PolicyDependencies } from "../access-store/policy-revisions.js";

type RoleSource = RoleListDisplaySource;

type ResolvedRole = {
  id: string;
  role: YamlRole;
  source: RoleSource;
};

function bodyHasOwn(value: unknown, key: string): boolean {
  return Boolean(value && typeof value === "object" && Object.prototype.hasOwnProperty.call(value, key));
}

/**
 * REQ-0161 §5.3 — 普通编辑保留已存的 `allow.ops`。
 *
 * 表单化草稿整体替换 `allow` 且不携带 `ops` 键：直接采用草稿会静默丢掉控制面
 * 授权，规格明确禁止（「普通编辑若支持保存其他字段，必须保留原 allow.ops」）。
 * 合并规则：键缺省 ⇒ 沿用已存 grant；键在 ⇒ 尊重显式编辑（既有的所有者门禁与
 * 通用校验照常生效）。不改 PATCH 的 WAL、预览绑定或更广权限语义，提交前与窗口内
 * 两处构造候选时使用同一个函数，保证预览与提交看到同一候选。
 */
function mergeStoredOpsForPatch(patchAllow: unknown, storedAllow: YamlRole["allow"]): YamlRole["allow"] {
  if (patchAllow === undefined) return storedAllow;
  if (bodyHasOwn(patchAllow, "ops")) return patchAllow as YamlRole["allow"];
  const storedOps = storedAllow && Array.isArray(storedAllow.ops) && storedAllow.ops.length > 0
    ? storedAllow.ops
    : undefined;
  if (!storedOps) return patchAllow as YamlRole["allow"];
  return { ...(patchAllow as Record<string, unknown>), ops: storedOps } as YamlRole["allow"];
}

// Owner 复核、预演绑定成功后，签注服务端元数据。入参中的版本和变更人不可重放。
// 保存其他字段、原样回传已签注的同一条授权时，保留原版本。
function stampWikiInitialReaders(role: YamlRole, request: FastifyRequest, previous?: YamlRole) {
  for (const grant of role.allow?.ops ?? []) {
    const preset = grant.wiki_initial_readers;
    if (!preset) continue;
    const unchanged = preset.version && preset.approved_by && previous?.allow?.ops?.some(
      old => isDeepStrictEqual(old, grant)
    );
    if (!unchanged) {
      preset.version = randomUUID();
      preset.approved_by = actorIdFromRequest(request);
    }
  }
}

// 创建与复制都重新签注。写回执记录实际落盘候选，重放仍按原始请求身份匹配。
function stampNewWikiRole(config: YamlAccessConfig, roleId: string, request: FastifyRequest, audit: { racsReceipt?: RacsReceipt }) {
  const role = config.roles?.[roleId];
  if (!role?.allow?.ops?.some(grant => grant.wiki_initial_readers)) return;
  stampWikiInitialReaders(role, request);
  if (audit.racsReceipt) {
    audit.racsReceipt = {
      ...audit.racsReceipt,
      committedObjectVersion: serializeBaseObjectVersion(readRoleBaseObjectVersion(config, roleId)!),
      candidateConfigDigest: computeCandidateConfigDigest(config).toLowerCase()
    };
  }
}

function findRole(config: YamlAccessConfig, roleId: string): ResolvedRole | undefined {
  const yamlRole = config.roles?.[roleId];
  if (yamlRole?.allow) {
    return { id: roleId, role: yamlRole, source: "yaml" };
  }
  if (ROLE_TEMPLATES[roleId]) {
    const expanded = expandTemplate(roleId);
    if (expanded) return { id: roleId, role: expanded, source: "template" };
  }
  return undefined;
}

function usersReferencingRole(config: YamlAccessConfig, roleId: string) {
  return config.users.filter((user) => {
    const resolved = resolveRoleIds(user);
    return resolved.ok && resolved.roleIds.includes(roleId);
  });
}

/**
 * REQ-0172 Day-0 / Batch-0 — Role detail only displays capability *count* +
 * digest (see RoleDetail). Serializing the full Tools×Sources cartesian into
 * the HTTP reply (and thus the control-plane response buffer) for a wide Role
 * (≈2,800 sources × N tools) was enough — on top of compile peak — to trip the
 * supervised RSS replacement before the operator even reached preview. Above
 * this threshold keep sources / digest / count and omit the tuple array;
 * grant editing continues to use `role.allow`, not the capability dump.
 */
const WIDE_ROLE_CAPABILITY_OMIT_THRESHOLD = 512;

function effectivePermissionsToPreview(permissions: EffectivePermissions) {
  const capabilityCount = permissions.capabilities.length;
  const includeCapabilities = capabilityCount <= WIDE_ROLE_CAPABILITY_OMIT_THRESHOLD;
  return {
    roleIds: permissions.roleIds,
    snapshotHash: permissions.snapshotHash,
    sourceMapVersion: permissions.sourceMapVersion,
    tools: permissions.tools,
    connections: permissions.connections,
    sources: permissions.sources,
    legacyAllow: permissions.legacyAllow,
    capabilityDigest: permissions.capabilityDigest,
    capabilityCount,
    ...(includeCapabilities
      ? {
          capabilities: permissions.capabilities.map((capability) => ({
            tool: capability.tool,
            connectionId: capability.connectionId,
            schema: capability.schema,
            sourceName: capability.sourceName,
            physicalTable: capability.physicalTable,
            sourceKey: `${capability.connectionId}|${capability.schema}|${capability.sourceName}|${capability.physicalTable}`,
            rowGrant: capability.rowGrant
          }))
        }
      : {})
  };
}

/**
 * Resolved source names for a candidate role. Used to feed the
 * Access Governance Gate; returns `[]` when the role cannot be resolved
 * (caller will already have surfaced a 400 upstream).
 */
type RoleCatalogReuse = {
  sourceMap?: SourceMapState;
  enabledTables?: Map<string, Set<string>>;
  /**
   * REQ-0171 T09 full route slice — the caller's OWN verified authority
   * config. WAL-profile callers inject the verified WAL projection so the
   * preview never re-reads the legacy access.yaml; legacy callers leave it
   * unset and keep the file-based read.
   */
  accessConfig?: YamlAccessConfig;
};

/**
 * REQ-0141 SC-02 / RSR-02 — true when a role edit changes only tools and/or description
 * while keeping connections, source_scope, tableSelectors, ops, and permission model unchanged.
 */
export function isToolOnlyRoleChange(before: YamlRole | undefined, after: YamlRole | undefined): boolean {
  if (!before?.allow || !after?.allow) return false;
  const normalizeScope = (role: YamlRole) => ({
    permission_model_version: role.permission_model_version ?? 1,
    connections: role.allow?.connections ?? null,
    source_scope: role.allow?.source_scope ?? null,
    tableSelectors: role.allow?.tableSelectors ?? null,
    ops: role.allow?.ops ?? null
  });
  return stableJson(normalizeScope(before)) === stableJson(normalizeScope(after));
}

async function resolveCatalogReuseForRolePatch(
  before: YamlRole | undefined,
  after: YamlRole | undefined,
  strictBaseConfig?: YamlAccessConfig
): Promise<{ reuse: RoleCatalogReuse; toolOnly: boolean; reusedCommittedCatalog: boolean }> {
  const toolOnly = isToolOnlyRoleChange(before, after);
  if (strictBaseConfig) {
    // REQ-0260 缺陷 B：复用启动预热（warmPreviewSourceMap）填好的 source map，
    // 行级策略 PATCH 的 strictBaseConfig 分支不再全量重建（8,000 表冷盘 ~2.2s）。
    const { sourceMap, enabledTables } = await buildAdminPermissionContext(strictBaseConfig as never, {
      sourceMap: await loadSourceMapSnapshot()
    });
    return { reuse: { sourceMap, enabledTables }, toolOnly, reusedCommittedCatalog: false };
  }
  const committed = toolOnly && !hasPendingDisplayWrite(["C"]) ? getVerifiedCommittedSourceMap() : null;
  const [sourceMap, enabledTables] = await Promise.all([
    committed ? Promise.resolve(committed) : loadSourceMapSnapshot({ fresh: true }),
    loadEnabledTablesByConnection()
  ]);
  return {
    reuse: { sourceMap, enabledTables },
    toolOnly,
    reusedCommittedCatalog: Boolean(committed)
  };
}

async function resolveRoleSources(
  roleId: string,
  role?: YamlRole,
  reuse?: RoleCatalogReuse,
  roleCompileMemo?: RoleCompileMemo
): Promise<{
  sources: string[];
  snapshotHash: string | null;
  tools: string[];
  denyTools: string[];
  sensitiveTablePrefixes: string[];
}> {
  const resolved = await previewRolePermissionsForAdmin(roleId, {
    ...(role ? { role } : {}),
    ...(reuse?.sourceMap ? { sourceMap: reuse.sourceMap } : {}),
    ...(reuse?.enabledTables ? { enabledTables: reuse.enabledTables } : {}),
    ...(roleCompileMemo ? { roleCompileMemo } : {}),
    ...(reuse?.accessConfig ? { config: reuse.accessConfig } : {})
  });
  if (!resolved.ok) return { sources: [], snapshotHash: null, tools: [], denyTools: [], sensitiveTablePrefixes: [] };
  return {
    sources: resolved.permissions.sources.map((source) => source.table),
    snapshotHash: resolved.permissions.snapshotHash,
    tools: resolved.permissions.tools,
    denyTools: [],
    sensitiveTablePrefixes: []
  };
}

interface BuildRoleGateInputArgs {
  targetKind: "role" | "access_defaults";
  targetId: string;
  oldRole?: YamlRole;
  newRole: YamlRole;
  oldAccessDefaults?: YamlAccessConfig["defaults"];
  newAccessDefaults?: YamlAccessConfig["defaults"];
  oldSources?: string[];
  newSources?: string[];
  oldSnapshotHash?: string | null;
  newSnapshotHash?: string | null;
  reuse?: RoleCatalogReuse;
  /** REQ-0172 W2b — the locked PATCH phase window's role-compile memo. */
  roleCompileMemo?: RoleCompileMemo;
}

async function buildRoleGateInput(args: BuildRoleGateInputArgs) {
  let oldSources = args.oldSources;
  let newSources = args.newSources;
  let oldHash = args.oldSnapshotHash ?? null;
  let newHash = args.newSnapshotHash ?? null;
  let oldDeny: string[] | undefined;
  let newDeny: string[] | undefined;
  let oldPrefixes: string[] | undefined;
  let newPrefixes: string[] | undefined;
  if (oldSources === undefined && args.oldRole) {
    const before = await resolveRoleSources(args.targetId, args.oldRole, args.reuse, args.roleCompileMemo);
    oldSources = before.sources;
    oldHash = before.snapshotHash;
  }
  if (newSources === undefined) {
    const after = await resolveRoleSources(args.targetId, args.newRole, args.reuse, args.roleCompileMemo);
    newSources = after.sources;
    newHash = after.snapshotHash;
  }
  const oldTools = args.oldRole?.allow?.tools ?? [];
  const newTools = args.newRole.allow?.tools ?? [];
  const addedTools = newTools.filter((tool) => !oldTools.includes(tool));
  if (args.oldAccessDefaults && args.newAccessDefaults) {
    oldDeny = args.oldAccessDefaults.deny_tools ?? [];
    newDeny = args.newAccessDefaults.deny_tools ?? [];
    oldPrefixes = args.oldAccessDefaults.sensitive_table_prefixes ?? [];
    newPrefixes = args.newAccessDefaults.sensitive_table_prefixes ?? [];
  }
  return {
    targetKind: args.targetKind,
    targetId: args.targetId,
    oldValue: args.oldRole,
    newValue: args.newRole,
    oldSources,
    newSources,
    oldSnapshotHash: oldHash,
    newSnapshotHash: newHash,
    addedTools,
    oldDenyTools: oldDeny,
    newDenyTools: newDeny,
    oldSensitiveTablePrefixes: oldPrefixes,
    newSensitiveTablePrefixes: newPrefixes,
    sensitiveSourcePrefixes: await instanceSensitivePrefixes()
  };
}

async function instanceSensitivePrefixes(): Promise<string[]> {
  try {
    const file = await readAccessYaml(await resolveProjectRoot());
    return file.config.defaults?.sensitive_table_prefixes ?? [];
  } catch {
    return [];
  }
}

function defaultActor(request?: FastifyRequest): AccessGovernanceApprover {
  return {
    actorKind: "admin",
    actorId: request ? actorIdFromRequest(request) : "local-admin",
    identityProvider: "webui-local"
  };
}

async function writeGateTrace(
  decision: AccessGovernanceGateDecision,
  override: { ok: boolean } | undefined,
  overrideRequest: AccessGovernanceOverrideRequest | undefined,
  actor: AccessGovernanceApprover
): Promise<void> {
  try {
    const db = await getAuditDb();
    recordAccessGovernanceGateEvent({
      database: db,
      decision,
      overrideEvaluation: override ? { ok: override.ok } : undefined,
      overrideRequest,
      actor
    });
  } catch (error) {
    // Hot store failure is non-fatal, but the missing Trace / Evidence chain
    // must be visible to operators.
    console.error("[lucy-admin] failed to write access governance gate trace", {
      targetKind: decision.targetKind,
      targetId: decision.targetId ?? null,
      traceId: decision.traceId,
      decision: decision.decision,
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

function buildRoleSummary(config: YamlAccessConfig, resolved: ResolvedRole) {
  const users = usersReferencingRole(config, resolved.id);
  return {
    id: resolved.id,
    description: resolved.role.description,
    source: resolved.source,
    tools: resolved.role.allow?.tools ?? [],
    connections: resolved.role.allow?.connections ?? [],
    source_scope: resolved.role.allow?.source_scope,
    usageCount: users.length,
    users: users.map((user) => ({
      id: user.id,
      name: user.name,
      enabled: user.enabled !== false,
      tokenCount: user.tokens?.length ?? 0
    }))
  };
}

function sourceNamesFromPreview(
  preview: Awaited<ReturnType<typeof previewRolePermissionsForAdmin>>
): string[] {
  if (!preview.ok) return [];
  return sourceNamesFromSources(preview.permissions.sources);
}

function sourceNamesFromSources(
  sources: Array<{ table: string; sourceName?: string }>
): string[] {
  return [
    ...new Set(
      sources.flatMap((source) => {
        const full = source.table;
        const short = full.includes(".") ? full.slice(full.lastIndexOf(".") + 1) : full;
        return [full, short, source.sourceName].filter(
          (item): item is string => typeof item === "string" && item.length > 0
        );
      })
    )
  ];
}

function isTableTouchingTool(tool: string): boolean {
  return [
    "sl_query",
    "sl_read_source",
    "sl_validate",
    "entity_details",
    "lucy_read_source",
    "lucy_query",
    "lucy_explain_query",
    "lucy_freshness",
    DATA_QUERY_COMPILE_TOOL
  ].includes(tool);
}

// ─── REQ-0377 T3 — compile admin helpers ─────────────────────────────────────

function sendCompileAdminError(reply: FastifyReply, error: CompileAdminError) {
  return reply.status(error.status).send({
    ok: false,
    error: {
      code: error.code,
      message: error.message,
      ...(error.detail ? { detail: error.detail } : {})
    }
  });
}

function parseCompileRequestFields(body: Record<string, unknown>): {
  intent?: CompileIntent;
  confirmation?: CompileConfirmation;
  error?: CompileAdminError;
} {
  const hasIntent = body.compileIntent !== undefined && body.compileIntent !== null;
  const hasConfirmation = body.compileConfirmation !== undefined && body.compileConfirmation !== null;
  if (!hasIntent && !hasConfirmation) return {};
  if (!hasIntent && hasConfirmation) {
    return {
      error: {
        ok: false,
        status: 400,
        code: "COMPILE_CONFIRMATION_INVALID",
        message: "compileConfirmation 必须与 compileIntent 一同提交。"
      }
    };
  }
  const parsedIntent = parseCompileIntent(body.compileIntent);
  if (!parsedIntent.ok) return { error: parsedIntent.error };
  if (!hasConfirmation) return { intent: parsedIntent.value };
  const parsedConfirmation = parseCompileConfirmation(body.compileConfirmation);
  if (!parsedConfirmation.ok) return { error: parsedConfirmation.error };
  return { intent: parsedIntent.value, confirmation: parsedConfirmation.value };
}

function compileReplayContext(
  request: FastifyRequest,
  body: Record<string, unknown>,
  fields: { intent?: CompileIntent; confirmation?: CompileConfirmation },
  roleId: string
): { actorKey: string; operationId: string; contentHash: string } | undefined {
  if (!fields.intent || !fields.confirmation) return undefined;
  const operationId = typeof body.operationId === "string" ? body.operationId.trim() : "";
  if (!operationId) return undefined;
  const contentHash = compileOperationContentHash({
    roleId,
    baseObjectVersion: body.baseObjectVersion ?? null,
    version: body.version ?? null,
    role: body.role ?? null,
    patch: body.patch ?? null,
    compileIntent: fields.intent,
    compileConfirmation: fields.confirmation
  });
  return { actorKey: actorKeyFromRequest(request), operationId, contentHash };
}

function respondCompileReplayIfAny(
  request: FastifyRequest,
  reply: FastifyReply,
  body: Record<string, unknown>,
  fields: { intent?: CompileIntent; confirmation?: CompileConfirmation },
  roleId: string
): boolean | undefined {
  const context = compileReplayContext(request, body, fields, roleId);
  if (!context) return undefined;
  const replay = lookupCompileOperationReplay(context);
  if (replay.kind === "conflict") {
    sendCompileAdminError(reply, {
      ok: false,
      status: 409,
      code: "COMPILE_PREVIEW_CONFLICT",
      message: "同一 operationId 不能用于不同的 SQL 编译授权内容。"
    });
    return true;
  }
  if (replay.kind === "replay") {
    void reply.status(200).send(replay.response);
    return true;
  }
  return undefined;
}

function recordCompileReplyReceipt(
  request: FastifyRequest,
  body: Record<string, unknown>,
  fields: { intent?: CompileIntent; confirmation?: CompileConfirmation },
  roleId: string,
  response: unknown
): void {
  const context = compileReplayContext(request, body, fields, roleId);
  if (!context) return;
  recordCompileOperationReceipt({ ...context, response });
}

function compileBaseObjectVersionFor(
  roleId: string,
  existingRole: YamlRole | undefined
): string {
  if (!existingRole) return serializeBaseObjectVersion(baseObjectVersionForAbsence("role", roleId));
  return serializeBaseObjectVersion(computeRoleBaseObjectVersion(roleId, existingRole));
}

function roleCompileSurfaceFingerprint(role: YamlRole | undefined): string {
  if (!role?.allow) return stableJson({ allow: null });
  return stableJson({
    connections: [...(role.allow.connections ?? [])].sort(),
    source_scope: role.allow.source_scope ?? null,
    tools: [...(role.allow.tools ?? [])].sort(),
    selectors: (role.allow.tableSelectors ?? []).map((selector) => ({
      connection: "connection" in selector ? selector.connection ?? null : null,
      schema: selector.schema ?? null,
      names: "names" in selector ? [...(selector.names ?? [])].sort() : null,
      prefix: "prefix" in selector ? selector.prefix ?? null : null,
      row_access: selector.row_access ?? null,
      row_policy: selector.row_policy ?? null
    }))
  });
}

function selectorSourceFingerprint(
  role: YamlRole | undefined,
  connectionId: string,
  sourceName: string
): string {
  const matching: unknown[] = [];
  for (const selector of role?.allow?.tableSelectors ?? []) {
    if (!("names" in selector)) continue;
    const connection = selector.connection?.trim();
    if (connection !== connectionId) continue;
    if (!(selector.names ?? []).includes(sourceName)) continue;
    matching.push({
      schema: selector.schema ?? null,
      row_access: selector.row_access ?? null,
      row_policy: selector.row_policy ?? null
    });
  }
  return stableJson(matching);
}

/**
 * Determine which concrete sources a role create/patch/delete can affect for
 * compile confirmations. Description-only and compileDisclosure-only edits
 * affect nothing. Unknown/prefix/catalog_bound scope closes all compile.
 */
function roleMutationCompileInvalidation(
  before: YamlRole | undefined,
  after: YamlRole | undefined
): { mode: "none" } | { mode: "all"; reason: string } | { mode: "sources"; sources: Array<{ connectionId: string; sourceName: string }> } {
  if (roleCompileSurfaceFingerprint(before) === roleCompileSurfaceFingerprint(after)) {
    return { mode: "none" };
  }
  const beforeAffected = before ? compileSourcesOfRoleSelectors(before) : { enumerable: true as const, sources: [] };
  const afterAffected = after ? compileSourcesOfRoleSelectors(after) : { enumerable: true as const, sources: [] };
  if (!beforeAffected.enumerable || !afterAffected.enumerable) {
    return { mode: "all", reason: "role_scope_unenumerable" };
  }
  const keys = new Map<string, { connectionId: string; sourceName: string }>();
  for (const source of [...beforeAffected.sources, ...afterAffected.sources]) {
    keys.set(compileSourceKey(source.connectionId, source.sourceName), source);
  }
  if (keys.size === 0) return { mode: "none" };
  const beforeTools = [...(before?.allow?.tools ?? [])].sort();
  const afterTools = [...(after?.allow?.tools ?? [])].sort();
  const toolsChanged = beforeTools.length !== afterTools.length || beforeTools.some((tool, index) => tool !== afterTools[index]);
  const changed: Array<{ connectionId: string; sourceName: string }> = [];
  for (const [key, source] of keys) {
    if (toolsChanged) {
      changed.push(source);
      continue;
    }
    if (selectorSourceFingerprint(before, source.connectionId, source.sourceName) !== selectorSourceFingerprint(after, source.connectionId, source.sourceName)) {
      changed.push(source);
    }
    void key;
  }
  if (changed.length === 0) return { mode: "none" };
  return { mode: "sources", sources: changed };
}

/**
 * Synchronously notify compile invalidation BEFORE a role mutation becomes
 * visible. Never waits: the T4 write barrier hooks attach here.
 */
/**
 * Row-policy preview/confirmation digests bind the client-editable Role draft
 * (description / permission_model_version / allow). The server-managed
 * `compileDisclosure` is never exposed on readback and never submitted by the
 * WebUI draft, so it must be excluded from the candidate compared during a
 * PATCH confirmation; otherwise any edit to a Role carrying both a row policy
 * and a SQL-compile disclosure fails with `candidate_mismatch`.
 */
function stripCompileDisclosureForRowPolicyConfirmation(role: YamlRole): YamlRole {
  if (!role || role.compileDisclosure === undefined) return role;
  const { compileDisclosure: _ignored, ...rest } = role as YamlRole & { compileDisclosure?: unknown };
  return rest as YamlRole;
}

function invalidateCompileForRoleMutation(
  projectRoot: string,
  before: YamlRole | undefined,
  after: YamlRole | undefined,
  kind: "role_write" | "row_policy" = "role_write"
): boolean {
  const affected = roleMutationCompileInvalidation(before, after);
  if (affected.mode === "none") return false;
  if (affected.mode === "all") {
    invalidateAllCompileDisclosures({
      reason: affected.reason,
      kind,
      projectRoot
    });
    return true;
  }
  invalidateCompileDisclosuresForSources(affected.sources, {
    reason: kind === "row_policy" ? "role_row_policy_changed" : "role_changed",
    kind,
    projectRoot
  });
  return true;
}

interface CompileCopyStripResult {
  role: YamlRole;
  strippedTool: boolean;
  strippedDisclosure: boolean;
  toolsEmpty: boolean;
}

function stripCompileForRoleCopy(role: YamlRole): CompileCopyStripResult {
  const hadDisclosure = role.compileDisclosure !== undefined;
  const { compileDisclosure: _ignored, ...withoutDisclosure } = role;
  const tools = role.allow?.tools;
  const nextTools = (tools ?? []).filter((tool) => tool !== DATA_QUERY_COMPILE_TOOL);
  const strippedTool = Array.isArray(tools) && nextTools.length !== tools.length;
  const nextAllow = role.allow
    ? { ...role.allow, ...(tools !== undefined ? { tools: nextTools } : {}) }
    : undefined;
  const toolsEmpty = Array.isArray(tools) && tools.length > 0 && nextTools.length === 0;
  return {
    role: {
      ...withoutDisclosure,
      ...(nextAllow ? { allow: nextAllow } : {})
    },
    strippedTool,
    strippedDisclosure: hadDisclosure,
    toolsEmpty
  };
}

const COMPILE_COPY_NOTICE =
  "复制已移除 SQL 编译授权与披露绑定；如需编译能力，请在新角色中重新选择具体范围并完成披露确认。";

interface CompileCommitResolutionInput {
  request: FastifyRequest;
  projectRoot: string;
  roleId: string;
  method: string;
  routeTemplate: string;
  candidateRole: YamlRole;
  existingRole?: YamlRole;
  config: YamlAccessConfig;
  body: Record<string, unknown>;
  intent?: CompileIntent;
  confirmation?: CompileConfirmation;
}

async function resolveCompileCommitCandidate(input: CompileCommitResolutionInput): Promise<
  | { ok: true; candidateRole: YamlRole; compileStatus?: CompileStatusItem[] }
  | { ok: false; error: CompileAdminError }
> {
  const { request, projectRoot, roleId, candidateRole, existingRole, config, body, intent, confirmation } = input;
  if (!intent) {
    // Capture which existing bindings were ALREADY valid before this write;
    // a stale confirmation must never be re-acknowledged into validity by an
    // unrelated ordinary role edit.
    const preValidKeys = new Set<string>();
    if (existingRole?.compileDisclosure) {
      for (const [key, record] of Object.entries(existingRole.compileDisclosure.sources ?? {})) {
        const check = checkCompileConfirmationInvalidation({
          roleId,
          connectionId: record.connectionId,
          sourceName: record.sourceName,
          confirmedAt: record.confirmedAt
        });
        if (check.valid) preValidKeys.add(key);
      }
    }
    const invalidated = invalidateCompileForRoleMutation(projectRoot, existingRole, candidateRole, "role_write");
    // Preserve any server-managed binding verbatim — a non-compile edit can
    // neither drop nor refresh it.
    if (existingRole?.compileDisclosure) {
      // Re-acknowledge only kept bindings that were valid before this write and
      // only when this write itself raised the invalidation sequence.
      if (invalidated && preValidKeys.size > 0) {
        const keptSources = Object.fromEntries(
          Object.entries(existingRole.compileDisclosure.sources).filter(([key]) => preValidKeys.has(key))
        );
        acknowledgeCompileDisclosureRecords({
          roleId,
          disclosure: { ...existingRole.compileDisclosure, sources: keptSources },
          projectRoot
        });
      }
      return {
        ok: true,
        candidateRole: { ...candidateRole, compileDisclosure: existingRole.compileDisclosure }
      };
    }
    const { compileDisclosure: _ignored, ...rest } = candidateRole;
    return { ok: true, candidateRole: rest };
  }
  const permission = await checkCompileAdminPermission({
    request,
    projectRoot,
    method: input.method,
    routeTemplate: input.routeTemplate,
    sources: intent.sources
  });
  if (!permission.ok) return { ok: false, error: permission.error };
  if (!confirmation) {
    return {
      ok: false,
      error: {
        ok: false,
        status: 400,
        code: "COMPILE_CONFIRMATION_REQUIRED",
        message: "提交 SQL 编译授权变更前必须携带 compileConfirmation 确认披露内容。"
      }
    };
  }
  const baseObjectVersion = compileBaseObjectVersionFor(roleId, existingRole);
  const verified = await verifyAndBuildCompileDisclosure({
    projectRoot,
    roleId,
    candidateRole,
    existingRole,
    config,
    existingDisclosure: existingRole?.compileDisclosure,
    actorKey: actorKeyFromRequest(request),
    baseObjectVersion,
    previewToken: body.previewToken,
    compileInputsDigest: body.compileInputsDigest,
    compileIntent: intent,
    compileConfirmation: confirmation
  });
  if (!verified.ok) return { ok: false, error: verified.error };
  const next = verified.result.nextDisclosure;
  const hasRecords = Object.keys(next.sources).length > 0;
  const { compileDisclosure: _ignored, ...base } = candidateRole;
  const commitCandidate = hasRecords ? { ...base, compileDisclosure: next } : base;
  // Synchronous write barrier AFTER a successful verification: invalidate the
  // affected sources for other roles, then re-acknowledge ONLY the freshly
  // confirmed bindings (kept bindings on an unrequested source must not be
  // silently resurrected).
  invalidateCompileForRoleMutation(projectRoot, existingRole, commitCandidate, "role_write");
  const confirmedKeySet = new Set(verified.result.confirmedKeys ?? []);
  if (confirmedKeySet.size > 0) {
    const confirmedSources = Object.fromEntries(
      Object.entries(next.sources).filter(([key]) => confirmedKeySet.has(key))
    );
    acknowledgeCompileDisclosureRecords({
      roleId,
      disclosure: { ...next, sources: confirmedSources },
      projectRoot
    });
  }
  return {
    ok: true,
    candidateRole: commitCandidate,
    compileStatus: verified.result.statuses
  };
}

/**
 * Lucy v0.25 (L25-14 §3.4 / §7) — R4 row-permission audit attribution.
 *
 * The durable audit mechanism already exists (`writeAccessConfigFileWithAuditClosure`
 * → durable intent → atomic write → runtime commit/ack → durable terminal, inside the
 * shared publish coordinator). This helper only adds the ROW-POLICY specifics the
 * configuration-audit record must carry:
 *
 * - the affected table identity,
 * - the before / after digest of the Role's row-policy content,
 * - the number of Agents the change reaches.
 *
 * The attribution rides on the existing `config_change_log` channel — no new audit
 * store, and nothing is written to the L25-09 inquiry runtime event stream.
 */
export interface RowPolicyAuditTableIdentity {
  connection: string;
  schema: string;
  name: string;
}

export interface RowPolicyAuditAttribution {
  /** The tables whose row policy changed. */
  tables: RowPolicyAuditTableIdentity[];
  /** Digest of the Role's row-policy content before the change. */
  beforeDigest: string;
  /** Digest of the Role's row-policy content after the change. */
  afterDigest: string;
  /** How many Agents reference the Role (the affected Agents). */
  affectedAgentCount: number;
  /** The operation id of this save; it is stored in the audit record's request id. */
  operationId: string;
}

type RowPolicyTableDigest = RowPolicyAuditTableIdentity & { digest: string };

function rowPolicyTableDigests(role: YamlRole | undefined): RowPolicyTableDigest[] {
  const out = new Map<string, RowPolicyTableDigest>();
  for (const selector of role?.allow?.tableSelectors ?? []) {
    if (!("names" in selector)) continue;
    for (const name of selector.names ?? []) {
      const identity: RowPolicyAuditTableIdentity = {
        connection: selector.connection ?? "",
        schema: selector.schema,
        name
      };
      const key = `${identity.connection}/${identity.schema}/${identity.name}`;
      out.set(key, {
        ...identity,
        digest: computeCandidateDigest({
          row_access: selector.row_access ?? null,
          row_policy: selector.row_policy ?? null
        })
      });
    }
  }
  return [...out.values()].sort((a, b) =>
    `${a.connection}/${a.schema}/${a.name}`.localeCompare(`${b.connection}/${b.schema}/${b.name}`)
  );
}

function agentsReferencingRole(config: YamlAccessConfig, roleId: string): number {
  return config.users.filter((user) => {
    const resolved = resolveRoleIds(user);
    return resolved.ok && resolved.roleIds.includes(roleId);
  }).length;
}

/**
 * Build the R4 attribution for a Role save, or `undefined` when the save does not
 * touch any row policy (a plain Role edit keeps its own change type).
 */
export function buildRowPolicyAuditAttribution(
  roleId: string,
  before: YamlRole | undefined,
  after: YamlRole | undefined,
  config: YamlAccessConfig,
  operationId: string
): RowPolicyAuditAttribution | undefined {
  const beforeTables = rowPolicyTableDigests(before);
  const afterTables = rowPolicyTableDigests(after);
  const beforeDigest = computeCandidateDigest(beforeTables);
  const afterDigest = computeCandidateDigest(afterTables);
  if (beforeDigest === afterDigest) return undefined;

  const changed: RowPolicyAuditTableIdentity[] = [];
  const seen = new Set<string>();
  for (const table of [...beforeTables, ...afterTables]) {
    const key = `${table.connection}/${table.schema}/${table.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    changed.push({ connection: table.connection, schema: table.schema, name: table.name });
  }

  return {
    tables: changed,
    beforeDigest,
    afterDigest,
    affectedAgentCount: agentsReferencingRole(config, roleId),
    operationId
  };
}

/**
 * Lucy v0.25 P1-1 §3.1 — a `row_policy` may reference a template.
 *
 * The reference form is `{ template, predicates? }`:
 *  - `template` must be a template name (`ROW_POLICY_TEMPLATE_NAME_PATTERN`);
 *  - `predicates` are the INLINE predicates and are optional when a template is
 *    referenced — the template's own predicates apply on their own, and inline
 *    predicates AND with them inside the same selector;
 *  - without a template, the inline predicates are still required and must be
 *    non-empty (the existing `parseRowPolicyShape` contract).
 *
 * The reference form is what gets STORED. The expansion into a single predicate
 * list happens in the runtime, right before the row-policy compiler reads the
 * selector (`proxy/acl.ts`), so the configuration never holds expanded products.
 */
function formatRowPolicyReject(parsed: { reason: string; position?: number; groupIndex?: number }): string {
  const parts = [parsed.reason];
  if (typeof parsed.position === "number" && Number.isFinite(parsed.position)) {
    parts.push(`position ${parsed.position}`);
  }
  if (typeof parsed.groupIndex === "number" && Number.isFinite(parsed.groupIndex)) {
    parts.push(`group ${parsed.groupIndex}`);
  }
  return parts.join("; ");
}

function validateRowPolicyShapeWithTemplate(
  raw: unknown
): { ok: true; value: YamlRowPolicy } | { ok: false; reason: string; position?: number; groupIndex?: number } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, reason: "row_policy_invalid" };
  }
  const record = raw as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (
      key !== "predicates" &&
      key !== "template" &&
      key !== "version" &&
      key !== "any_of" &&
      key !== "sql_condition"
    ) {
      return { ok: false, reason: "row_policy_invalid_key" };
    }
  }
  let template: string | undefined;
  if (record.template !== undefined) {
    if (typeof record.template !== "string" || !ROW_POLICY_TEMPLATE_NAME_PATTERN.test(record.template.trim())) {
      return { ok: false, reason: "row_policy_template_name_invalid" };
    }
    template = record.template.trim();
  }

  const hasSqlCondition = Object.prototype.hasOwnProperty.call(record, "sql_condition");
  const hasV2Keys =
    Object.prototype.hasOwnProperty.call(record, "version") ||
    Object.prototype.hasOwnProperty.call(record, "any_of");
  const hasLegacyPredicates = Object.prototype.hasOwnProperty.call(record, "predicates");

  // Spec §3.1 / §3.3: `sql_condition`, structured v2 (`version`/`any_of`), and legacy `predicates` are mutually exclusive.
  const modeCount = Number(hasSqlCondition) + Number(hasV2Keys) + Number(hasLegacyPredicates);
  if (modeCount > 1) {
    return { ok: false, reason: "row_policy_invalid_key" };
  }

  if (hasSqlCondition) {
    if (typeof record.sql_condition !== "string") {
      return { ok: false, reason: "row_policy_sql_syntax_error", position: 1 };
    }
    const parsedSql = parseRowPolicySqlCondition(record.sql_condition);
    if (!parsedSql.ok) {
      return {
        ok: false,
        reason: parsedSql.reason,
        position: parsedSql.position,
        groupIndex: parsedSql.groupIndex
      };
    }
    // Never persist `sql_condition` raw text — normalize immediately to persisted v2 structure.
    const value: YamlRowPolicy = {
      version: 2,
      any_of: parsedSql.policy.any_of
    };
    if (template !== undefined) value.template = template;
    return { ok: true, value };
  }

  if (hasV2Keys) {
    const parsedV2 = parseRowPolicyShape(
      { version: record.version, any_of: record.any_of },
      { allowV2: true }
    );
    if (!parsedV2.ok) return { ok: false, reason: parsedV2.reason };
    const value: YamlRowPolicy = {
      version: 2,
      any_of: parsedV2.groups.map((all_of) => ({ all_of }))
    };
    if (template !== undefined) value.template = template;
    return { ok: true, value };
  }

  if (record.predicates === undefined) {
    if (template === undefined) return { ok: false, reason: "row_policy_predicates_required" };
    return { ok: true, value: { template } };
  }
  const parsed = parseRowPolicyShape({ predicates: record.predicates }, { allowV2: false });
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  const value: YamlRowPolicy = { predicates: parsed.predicates };
  if (template !== undefined) value.template = template;
  return { ok: true, value };
}

/**
 * Lucy v0.25 P1-1 §5.1 — refuse a candidate configuration whose template references
 * cannot be resolved BEFORE it is written.
 *
 * A reference that only fails at runtime would deny the Role silently at request time;
 * a write-time refusal names the template and the Role instead.
 *
 * TWO CLASSES of issue, with two different consequences (P2-2):
 *
 *  - a REFERENCE issue (a selector references a template that does not exist, or
 *    references one whose definition is illegal) BLOCKS the write — the Role would
 *    deny at request time;
 *  - a CATALOG issue (an illegal template DEFINITION that no selector references) is
 *    only a diagnostic. It must not refuse an unrelated Role save, and the illegal
 *    template must survive the save untouched.
 *
 * Only TEMPLATE issues are reported here: a selector without a template reference is
 * not this check's business, so a legacy invalid INLINE policy never blocks an
 * unrelated save.
 */
function roleTemplateDiagnostics(config: YamlAccessConfig): {
  /** The issue that refuses the write, or null. */
  blocking: { code: string; message: string } | null;
  /** The catalog-level issues — reported, never blocking. */
  warnings: Array<{ code: string; templateName?: string; detail?: string }>;
} {
  const expansion = expandRowPolicyTemplatesInConfig(
    config as unknown as AccessConfigWithTemplates
  );
  const reference = expansion.referenceIssues[0];
  return {
    blocking: reference
      ? {
          code: reference.code,
          message: reference.detail ?? "行策略模板引用无法解析"
        }
      : null,
    warnings: expansion.catalogIssues.map((issue) => ({
      code: issue.code,
      templateName: issue.templateName,
      detail: issue.detail
    }))
  };
}

/**
 * L25-16 / G13 — 该角色是否授予了 **owner-only** 的控制面工具。
 *
 * 授予 owner-only 能力必须与 owner 本身同级。这只是规则 8 的一部分：
 * 任何 `allow.ops` 的创建或修改都要 owner，不能用「工具不是 owner-only」代替。
 */
export function roleGrantsOwnerOnlyTool(role: YamlRole | undefined): boolean {
  for (const grant of role?.allow?.ops ?? []) {
    for (const tool of grant.tools) {
      if (getOpsToolSpec(tool)?.ownerOnly) return true;
    }
  }
  return false;
}

/** 角色是否带控制面授权。创建或修改这类角色必须是 owner（Spec §3.2.2 规则 8）。 */
export function roleCarriesOpsGrant(role: YamlRole | undefined): boolean {
  const ops = role?.allow?.ops;
  return Array.isArray(ops) && ops.length > 0;
}

/**
 * REQ-0170 SC-06 — 全启用表／等价宽包高危发权。Ops 预览（dryRun）放行，提交拒绝。
 * 复制源为 lucy_admin 或候选本身盖全业务连接时均触发。
 */
async function requireOwnerForAllEnabledWidePackageIfNeeded(
  request: Parameters<typeof requireOwnerForOps>[0],
  reply: Parameters<typeof requireOwnerForOps>[1],
  input: {
    dryRun: boolean;
    roleId: string;
    role: YamlRole | undefined;
    sourceRoleId?: string;
    sourceRole?: YamlRole;
  }
): Promise<boolean> {
  if (input.dryRun) return true;
  const projectRoot = await resolveProjectRoot();
  const options = widePackageOptionsFromConnections(await readConnections(projectRoot));
  const sourceIsWide = input.sourceRoleId
    ? roleIsAllEnabledWidePackage(input.sourceRoleId, input.sourceRole, options)
    : false;
  const candidateIsWide = roleIsAllEnabledWidePackage(input.roleId, input.role, options);
  if (!sourceIsWide && !candidateIsWide) return true;
  return requireOwnerForOps(request, reply, ALL_ENABLED_WIDE_PACKAGE_OWNER_MESSAGE);
}

// ── REQ-0161 §5.3 — 配置运维（lucy_config）角色复制合同 ──────────────────────
//
// 同一入口两种来源：已落盘的正式 `lucy_config`（yaml 正式 Role 同 ID 覆盖参考
// 模板的列表规则沿用），或同 ID 参考模板。两者同合同：产物只含固定两项 Ops 工具
// 及各自资产种类的 `allow.ops`，授权连接必须是实例内已配置的精确 ID（空、未知、
// `*` 一律拒绝）。「固定授权面」的事实源是 lucy_config 参考模板，并以控制面
// 工具登记表交叉核对（登记为连接域写类、资产种类与托管种类一致）；复制源只是
// 身份锚点——携带域外注册工具、多出资产种类或 read_only 实例范围的正式源不能
// 被规范化成写授权，一律按来源不可用拒绝。省略、替换、新增 grant 或混入数据面
// 授权都不允许；来源或连接在预览与提交之间漂移时在共享窗口内拒写。

const LUCY_CONFIG_ROLE_ID = LUCY_CONFIG_ROLE_ID_LEGACY;

type LucyConfigCopyVerdict =
  | { ok: true; ops: YamlOpsGrant[] }
  | { ok: false; status: number; code: string; message: string };

function lucyConfigContractError(status: number, code: string, message: string): LucyConfigCopyVerdict {
  return { ok: false, status, code, message };
}

function canonicalOpsGrantKey(grant: Pick<YamlOpsGrant, "tools" | "asset_kinds">): string {
  return `${[...grant.tools].sort().join(",")} ${[...grant.asset_kinds].sort().join(",")}`;
}

/**
 * 复制合同的固定授权面：以 lucy_config 参考模板为准，并用控制面工具登记表
 * 交叉核对——每条 grant 的工具必须登记为「连接域写类」工具，模板列出的资产
 * 种类必须与该工具的托管种类逐一相等。模板与登记表不一致时视为内部配置错配，
 * 整个合同不可用（不允许静默降级为「信任复制源」）。
 */
function lucyConfigCanonicalGrants(): { ok: true; grants: YamlOpsGrant[] } | { ok: false; message: string } {
  const template = expandTemplate(LUCY_CONFIG_ROLE_ID);
  const ops = template?.allow?.ops;
  if (!Array.isArray(ops) || ops.length === 0) {
    return { ok: false, message: "lucy_config 参考模板缺少 allow.ops，复制合同不可用" };
  }
  const grants: YamlOpsGrant[] = [];
  for (const grant of ops) {
    if (!Array.isArray(grant.tools) || grant.tools.length !== 1
      || typeof grant.tools[0] !== "string" || !grant.tools[0]
      || !Array.isArray(grant.asset_kinds) || grant.asset_kinds.length === 0
      || grant.asset_kinds.some((kind) => typeof kind !== "string" || !kind)) {
      return { ok: false, message: "lucy_config 参考模板的 allow.ops grant 形状不符合合同（每条固定单一工具与资产种类）" };
    }
    const tool = grant.tools[0];
    const spec = getOpsToolSpec(tool);
    if (!spec || !spec.connectionScoped || !spec.write) {
      return { ok: false, message: `lucy_config 参考模板中的 ${tool} 未登记为连接域写类控制面工具` };
    }
    const templateKinds = [...grant.asset_kinds].sort();
    const specKinds = [...spec.managedAssetKinds].sort();
    if (templateKinds.length !== specKinds.length || templateKinds.some((kind, index) => kind !== specKinds[index])) {
      return { ok: false, message: `lucy_config 参考模板中 ${tool} 的资产种类与工具注册表的托管种类不一致` };
    }
    grants.push({ tools: [...grant.tools], asset_kinds: [...grant.asset_kinds] });
  }
  return { ok: true, grants };
}

/**
 * 复制源门禁：正式 `lucy_config` 或同 ID 参考模板必须严格等于固定授权面
 * （工具＋资产种类的多重集合一致）。复制源自身携带的授权连接不参与比较
 * （连接由发起者在复制时重选），但携带注册但域外的工具、同一工具上多出
 * 资产种类、`instance_scope: "read_only"`，或 `allow.ops` 缺失／畸形的正式
 * 源都不视为本合同来源——不能被规范化成写授权；一律拒绝，由使用者先修复
 * 正式 Role 或改用参考模板，不回落为通用复制。
 */
function validateLucyConfigCopySource(source: YamlRole, canonical: YamlOpsGrant[]): string | null {
  const ops = source.allow?.ops;
  if (!Array.isArray(ops) || ops.length === 0) {
    return "复制源没有控制面授权（allow.ops），无法按配置运维合同复制";
  }
  const seen = new Set<string>();
  for (const grant of ops) {
    if (!grant || typeof grant !== "object"
      || !Array.isArray(grant.tools) || grant.tools.length === 0
      || !Array.isArray(grant.asset_kinds) || grant.asset_kinds.length === 0
      || grant.tools.some((tool) => typeof tool !== "string" || !tool)
      || grant.asset_kinds.some((kind) => typeof kind !== "string" || !kind)) {
      return "复制源的 allow.ops grant 缺少 tools 或 asset_kinds，请先修复正式 Role";
    }
    if (grant.instance_scope !== undefined) {
      return "复制源的 allow.ops 携带 instance_scope（read_only 实例范围），不属于本复制合同；请先修复正式 Role 或改用参考模板";
    }
    const key = canonicalOpsGrantKey(grant);
    if (seen.has(key)) {
      return "复制源的 allow.ops 含重复 grant，请先修复正式 Role";
    }
    seen.add(key);
  }
  const expectedKeys = canonical.map(canonicalOpsGrantKey).sort();
  const actualKeys = [...seen].sort();
  if (expectedKeys.length !== actualKeys.length || expectedKeys.some((key, index) => key !== actualKeys[index])) {
    return "复制源的 allow.ops 与配置运维合同的固定授权面（两项工具及各自资产种类）不一致；携带域外工具或多出资产种类的正式源不能复制为写授权，请先修复正式 Role 或改用参考模板";
  }
  return null;
}

/**
 * 校验并规范化配置运维复制候选。
 *
 * - 固定授权面取参考模板 × 工具登记表（与复制源无关）；复制源本身先过来源
 *   门禁——畸形或越域的同 ID 正式源不能被规范化成写授权；
 * - 候选必须保留 `allow.ops`，且 grant 集合（工具＋资产种类）与固定授权面逐条
 *   一致：省略、替换、新增都不允许——这是把「复制」静默降级为普通授权的唯一口子；
 * - 不携带数据面授权（`tools` / `connections` / `tableSelectors` / `source_scope`）；
 * - 每条 grant 的授权连接至少一项，逐项为实例内已配置的精确连接 ID；
 * - 通过时返回连接去重后的 grant（幂等规范化，预览与提交共用）。
 */
export function validateLucyConfigCopyCandidate(
  candidate: YamlRole,
  source: YamlRole,
  presentConnections: ReadonlySet<string>
): LucyConfigCopyVerdict {
  const canonical = lucyConfigCanonicalGrants();
  if (!canonical.ok) {
    return lucyConfigContractError(500, "CONFIG_ROLE_CONTRACT_UNAVAILABLE", canonical.message);
  }
  const sourceError = validateLucyConfigCopySource(source, canonical.grants);
  if (sourceError) {
    return lucyConfigContractError(409, "CONFIG_ROLE_SOURCE_CHANGED", sourceError);
  }
  const allow = candidate.allow;
  if (!allow || !Array.isArray(allow.ops) || allow.ops.length === 0) {
    return lucyConfigContractError(
      400,
      "CONFIG_ROLE_OPS_CONTRACT_INVALID",
      "配置运维复制品必须保留 allow.ops 授权；省略 allow.ops 或静默降级为普通授权不被允许"
    );
  }
  if ((allow.tools?.length ?? 0) > 0 || (allow.connections?.length ?? 0) > 0
    || (allow.tableSelectors?.length ?? 0) > 0 || allow.source_scope !== undefined) {
    return lucyConfigContractError(
      400,
      "CONFIG_ROLE_OPS_CONTRACT_INVALID",
      "配置运维复制品只允许 allow.ops，不能混入数据面授权（tools / connections / tableSelectors / source_scope）"
    );
  }
  const expectedKeys = canonical.grants.map(canonicalOpsGrantKey).sort();
  const actualKeys = allow.ops.map(canonicalOpsGrantKey).sort();
  if (expectedKeys.length !== actualKeys.length || expectedKeys.some((key, index) => key !== actualKeys[index])) {
    return lucyConfigContractError(
      400,
      "CONFIG_ROLE_OPS_CONTRACT_INVALID",
      "配置运维复制品的 allow.ops grant 必须与固定授权面完全一致（两项工具及各自资产种类），不允许替换、新增或删减"
    );
  }
  const normalized: YamlOpsGrant[] = [];
  for (const grant of allow.ops) {
    if (grant.instance_scope !== undefined) {
      return lucyConfigContractError(
        400,
        "CONFIG_ROLE_OPS_CONTRACT_INVALID",
        "配置运维复制品的 allow.ops 固定为精确连接授权，不允许 instance_scope"
      );
    }
    const connections = grant.connections ?? [];
    if (connections.length === 0) {
      return lucyConfigContractError(
        400,
        "CONFIG_ROLE_OPS_CONNECTION_INVALID",
        "每条 allow.ops grant 至少选择一个授权连接；空连接列表不允许提交"
      );
    }
    for (const connectionId of connections) {
      if (connectionId === "*") {
        return lucyConfigContractError(
          400,
          "CONFIG_ROLE_OPS_CONNECTION_INVALID",
          "授权连接必须逐项精确给出实例内连接 ID，不允许通配符 *"
        );
      }
      if (!presentConnections.has(connectionId)) {
        return lucyConfigContractError(
          400,
          "CONFIG_ROLE_OPS_CONNECTION_INVALID",
          `授权连接 ${connectionId} 不是本实例已配置的连接 ID，请到连接概览核对后重新填写`
        );
      }
    }
    normalized.push({
      tools: [...grant.tools],
      asset_kinds: [...grant.asset_kinds],
      connections: [...new Set(connections)]
    });
  }
  return { ok: true, ops: normalized };
}

const COMPILE_DISCLOSURE_KEYS = new Set([
  "connectionId",
  "sourceName",
  "grantRevision",
  "definitionDigest",
  "confirmedAt",
  "invalidatedAt",
  "invalidationReason",
  "invalidatedDigest"
]);
const COMPILE_DIGEST_RE = /^[0-9a-f]{64}$/;

/**
 * REQ-0377 — validate the server-managed `role.compileDisclosure` binding
 * shape. Only server-written fields are permitted; credentials and raw
 * predicate constants are never accepted here.
 */
function validateCompileDisclosureShape(
  raw: unknown
): { ok: true; value: CompileDisclosure } | { ok: false; reason: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, reason: "role.compileDisclosure must be an object" };
  }
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (key !== "roleId" && key !== "sources") {
      return { ok: false, reason: `role.compileDisclosure.${key} is not allowed` };
    }
  }
  if (typeof obj.roleId !== "string" || !obj.roleId.trim()) {
    return { ok: false, reason: "role.compileDisclosure.roleId is required" };
  }
  if (!obj.sources || typeof obj.sources !== "object" || Array.isArray(obj.sources)) {
    return { ok: false, reason: "role.compileDisclosure.sources must be an object" };
  }
  const sources: CompileDisclosure["sources"] = {};
  for (const [key, rawEntry] of Object.entries(obj.sources as Record<string, unknown>)) {
    if (!rawEntry || typeof rawEntry !== "object" || Array.isArray(rawEntry)) {
      return { ok: false, reason: "role.compileDisclosure source must be an object" };
    }
    const entry = rawEntry as Record<string, unknown>;
    for (const field of Object.keys(entry)) {
      if (!COMPILE_DISCLOSURE_KEYS.has(field)) {
        return { ok: false, reason: `role.compileDisclosure source.${field} is not allowed` };
      }
    }
    if (typeof entry.connectionId !== "string" || !entry.connectionId.trim()) {
      return { ok: false, reason: "role.compileDisclosure source connectionId is required" };
    }
    if (typeof entry.sourceName !== "string" || !entry.sourceName.trim()) {
      return { ok: false, reason: "role.compileDisclosure source sourceName is required" };
    }
    if (key !== compileSourceKey(entry.connectionId, entry.sourceName)) {
      return { ok: false, reason: "role.compileDisclosure source key mismatch" };
    }
    if (
      typeof entry.grantRevision !== "number" ||
      !Number.isSafeInteger(entry.grantRevision) ||
      entry.grantRevision < 1
    ) {
      return { ok: false, reason: "role.compileDisclosure source grantRevision must be a positive integer" };
    }
    if (typeof entry.definitionDigest !== "string" || !COMPILE_DIGEST_RE.test(entry.definitionDigest)) {
      return { ok: false, reason: "role.compileDisclosure source definitionDigest must be a SHA-256 hex digest" };
    }
    if (typeof entry.confirmedAt !== "string" || !Number.isFinite(Date.parse(entry.confirmedAt))) {
      return { ok: false, reason: "role.compileDisclosure source confirmedAt must be an ISO timestamp" };
    }
    if (entry.invalidatedAt !== undefined && (typeof entry.invalidatedAt !== "string" || !Number.isFinite(Date.parse(entry.invalidatedAt)))) {
      return { ok: false, reason: "role.compileDisclosure source invalidatedAt must be an ISO timestamp" };
    }
    if (entry.invalidationReason !== undefined && typeof entry.invalidationReason !== "string") {
      return { ok: false, reason: "role.compileDisclosure source invalidationReason must be a string" };
    }
    if (entry.invalidatedDigest !== undefined && (typeof entry.invalidatedDigest !== "string" || !COMPILE_DIGEST_RE.test(entry.invalidatedDigest))) {
      return { ok: false, reason: "role.compileDisclosure source invalidatedDigest must be a SHA-256 hex digest" };
    }
    sources[key] = {
      connectionId: entry.connectionId.trim(),
      sourceName: entry.sourceName.trim(),
      grantRevision: entry.grantRevision,
      definitionDigest: entry.definitionDigest,
      confirmedAt: entry.confirmedAt,
      ...(entry.invalidatedAt !== undefined ? { invalidatedAt: entry.invalidatedAt } : {}),
      ...(entry.invalidationReason !== undefined ? { invalidationReason: entry.invalidationReason } : {}),
      ...(entry.invalidatedDigest !== undefined ? { invalidatedDigest: entry.invalidatedDigest } : {})
    };
  }
  return { ok: true, value: { roleId: obj.roleId.trim(), sources } };
}

/** REQ-0376 documentation alias: validate a Role's allow block (same shape/deny checks). */
export const validateRoleAllow = validateRoleShape;

export function validateRoleShape(
  role: unknown,
  options: { denyTools?: readonly string[] } = {}
): { ok: true; value: YamlRole } | { ok: false; reason: string } {
  if (!role || typeof role !== "object" || Array.isArray(role)) {
    return { ok: false, reason: "role must be an object" };
  }
  const obj = role as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (
      key !== "description" &&
      key !== "allow" &&
      key !== "permission_model_version" &&
      key !== "compileDisclosure"
    ) {
      return { ok: false, reason: `role.${key} is not allowed` };
    }
  }
  if (obj.description !== undefined && typeof obj.description !== "string") {
    return { ok: false, reason: "role.description must be a string" };
  }
  let compileDisclosure: CompileDisclosure | undefined;
  if (obj.compileDisclosure !== undefined) {
    const validated = validateCompileDisclosureShape(obj.compileDisclosure);
    if (!validated.ok) return { ok: false, reason: validated.reason };
    compileDisclosure = validated.value;
  }
  const modelVersion = normalizePermissionModelVersion(obj);
  if (!modelVersion.ok) {
    return { ok: false, reason: "role.permission_model_version must be 1 or 2" };
  }
  const permissionModelVersion = modelVersion.assumed ? undefined : modelVersion.version;
  if (obj.allow === undefined) {
    return {
      ok: true,
      value: {
        description: obj.description as string | undefined,
        permission_model_version: permissionModelVersion,
        ...(compileDisclosure ? { compileDisclosure } : {})
      }
    };
  }
  if (!obj.allow || typeof obj.allow !== "object" || Array.isArray(obj.allow)) {
    return { ok: false, reason: "role.allow must be an object" };
  }
  const allow = obj.allow as Record<string, unknown>;
  for (const key of Object.keys(allow)) {
    // L25-16 — `allow.ops` 必须放行：否则控制面授权无法通过正式角色保存路径落盘
    // （Spec §3.2.1 / G3 / R12）。
    if (key !== "connections" && key !== "tableSelectors" && key !== "tools" && key !== "source_scope" && key !== "ops") {
      return { ok: false, reason: `allow.${key} is not allowed` };
    }
  }
  let sourceScope: "catalog_bound" | undefined;
  if (allow.source_scope !== undefined) {
    if (allow.source_scope !== "catalog_bound") {
      return { ok: false, reason: "allow.source_scope must be catalog_bound when set" };
    }
    sourceScope = "catalog_bound";
    // Explicit v1 only — missing version is assumed-1 and migrated by migrateRoleToV2 (Spec 131 P1-2).
    if (modelVersion.version === 1 && !modelVersion.assumed) {
      return { ok: false, reason: "catalog_bound requires permission_model_version 2" };
    }
  }
  let connections: string[] | undefined;
  if (allow.connections !== undefined) {
    if (!Array.isArray(allow.connections) || allow.connections.some((item) => typeof item !== "string")) {
      return { ok: false, reason: "allow.connections must be a string array" };
    }
    connections = (allow.connections as string[]).map((item) => item.trim()).filter(Boolean);
  }
  let tableSelectors: NonNullable<YamlRole["allow"]>["tableSelectors"] | undefined;
  if (allow.tableSelectors !== undefined) {
    if (!Array.isArray(allow.tableSelectors)) {
      return { ok: false, reason: "allow.tableSelectors must be an array" };
    }
    if (sourceScope === "catalog_bound" && allow.tableSelectors.length > 0) {
      return { ok: false, reason: "catalog_bound forbids tableSelectors" };
    }
    const built: NonNullable<YamlRole["allow"]>["tableSelectors"] = [];
    for (const raw of allow.tableSelectors as Array<Record<string, unknown>>) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return { ok: false, reason: "table selector must be an object" };
      }
      for (const key of Object.keys(raw)) {
        if (
          key !== "connection"
          && key !== "schema"
          && key !== "names"
          && key !== "prefix"
          && key !== "row_access"
          && key !== "row_policy"
        ) {
          return { ok: false, reason: `table selector ${key} is not allowed` };
        }
      }
      if (raw.connection !== undefined && typeof raw.connection !== "string") {
        return { ok: false, reason: "table selector connection must be a string" };
      }
      if (typeof raw.schema !== "string" || !raw.schema.trim()) {
        return { ok: false, reason: "table selector schema is required" };
      }
      if (raw.row_access !== undefined && raw.row_access !== "all" && raw.row_access !== "scoped") {
        return { ok: false, reason: "table selector row_access must be 'all' or 'scoped'" };
      }
      const rowAccess = raw.row_access as YamlRowAccess | undefined;
      if (rowAccess !== "scoped" && raw.row_policy !== undefined) {
        return { ok: false, reason: "table selector row_policy is only valid with row_access 'scoped'" };
      }
      // Spec 99 §7 — generation 1 (incl. missing version) has no scoped / row_policy.
      if (
        modelVersion.version === 1 &&
        (rowAccess === "scoped" || raw.row_policy !== undefined)
      ) {
        return {
          ok: false,
          reason: "permission_model_version 1 forbids scoped/row_policy (v1_scoped_forbidden)"
        };
      }
      let rowPolicy: YamlRowPolicy | undefined;
      if (rowAccess === "scoped") {
        const parsed = validateRowPolicyShapeWithTemplate(raw.row_policy);
        if (!parsed.ok) {
          return { ok: false, reason: `table selector scoped requires valid row_policy (${formatRowPolicyReject(parsed)})` };
        }
        rowPolicy = parsed.value;
      }
      const hasNames = raw.names !== undefined;
      const hasPrefix = raw.prefix !== undefined;
      if (hasNames === hasPrefix) {
        return { ok: false, reason: "table selector must set exactly one of names or prefix" };
      }
      if (hasNames) {
        if (!Array.isArray(raw.names) || raw.names.length === 0) {
          return { ok: false, reason: "table selector names must be a non-empty array" };
        }
        if (raw.names.some((item) => typeof item !== "string" || !item.trim())) {
          return { ok: false, reason: "table selector names must be a non-empty array of strings" };
        }
        built.push({
          connection: typeof raw.connection === "string" ? raw.connection.trim() || undefined : undefined,
          schema: raw.schema.trim(),
          names: (raw.names as string[]).map((item) => item.trim()).filter(Boolean),
          row_access: rowAccess,
          row_policy: rowPolicy
        });
      } else {
        if (typeof raw.prefix !== "string" || !raw.prefix.trim()) {
          return { ok: false, reason: "table selector prefix must be a non-empty string" };
        }
        built.push({
          connection: typeof raw.connection === "string" ? raw.connection.trim() || undefined : undefined,
          schema: raw.schema.trim(),
          prefix: (raw.prefix as string).trim(),
          row_access: rowAccess,
          row_policy: rowPolicy
        });
      }
    }
    tableSelectors = built;
  }
  let tools: string[] | undefined;
  if (allow.tools !== undefined) {
    if (!Array.isArray(allow.tools) || allow.tools.length === 0) {
      return { ok: false, reason: "allow.tools must be a non-empty array" };
    }
    if (allow.tools.some((item) => typeof item !== "string")) {
      return { ok: false, reason: "allow.tools must be a string array" };
    }
    tools = (allow.tools as string[]).map((item) => item.trim()).filter(Boolean);
    if (tools.includes("*")) {
      return { ok: false, reason: "wildcard tools ('*') are not allowed" };
    }
    for (const tool of tools) {
      const denyReason = absoluteDenyOrUnclassifiedReason(tool);
      if (denyReason) {
        return { ok: false, reason: `allow.tools contains forbidden tool (${denyReason})` };
      }
      // REQ-0376 — write-time defense for `defaults.deny_tools`: never let a role
      // save (UI typing or direct Admin API) grant a globally denied tool.
      if (options.denyTools?.includes(tool) || options.denyTools?.includes("*")) {
        return { ok: false, reason: `allow.tools contains globally denied tool (${tool})` };
      }
    }
  }

  const hasTableTouchingTool = (tools ?? []).some(isTableTouchingTool);
  if (
    (sourceScope === "catalog_bound" || (tableSelectors && tableSelectors.length > 0) || hasTableTouchingTool)
    && (!connections || connections.length === 0)
  ) {
    return { ok: false, reason: "connections must be set when role uses table selectors, catalog_bound, or table-touching tools" };
  }

  // REQ-0377 — `data_query_compile` requires concrete, explicitly enumerated
  // sources. catalog_bound / prefix / whole-schema / wildcard / mixed
  // selectors are rejected without implicit trimming. Ordinary roles without
  // compile keep their existing rules unchanged.
  if ((tools ?? []).includes(DATA_QUERY_COMPILE_TOOL)) {
    if (sourceScope === "catalog_bound") {
      return { ok: false, reason: "data_query_compile requires explicit concrete sources; catalog_bound is not allowed" };
    }
    if (!connections || connections.length === 0 || connections.some((connection) => connection === "*")) {
      return { ok: false, reason: "data_query_compile requires explicit concrete connections (no wildcard)" };
    }
    if (!tableSelectors || tableSelectors.length === 0) {
      return { ok: false, reason: "data_query_compile requires at least one explicit source selector" };
    }
    for (const selector of tableSelectors) {
      if (!selector.connection || !selector.connection.trim() || selector.connection === "*") {
        return { ok: false, reason: "data_query_compile selector requires an explicit connection" };
      }
      if ("prefix" in selector && selector.prefix !== undefined) {
        return { ok: false, reason: "data_query_compile selector forbids prefix" };
      }
      if (!("names" in selector) || !Array.isArray(selector.names) || selector.names.length === 0) {
        return { ok: false, reason: "data_query_compile selector requires non-empty concrete names" };
      }
      if (selector.names.some((name) => !name.trim() || name.includes("*"))) {
        return { ok: false, reason: "data_query_compile selector forbids wildcard names" };
      }
    }
  }

  // L25-16 — 控制面 grant 校验（Spec §3.2.1 / §3.2.2 规则 2、4、5）。
  let ops: NonNullable<YamlRole["allow"]>["ops"] | undefined;
  if (allow.ops !== undefined) {
    if (!Array.isArray(allow.ops)) {
      return { ok: false, reason: "allow.ops must be an array" };
    }
    const built: NonNullable<YamlRole["allow"]>["ops"] = [];
    for (const raw of allow.ops as Array<Record<string, unknown>>) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return { ok: false, reason: "allow.ops entry must be an object" };
      }
      for (const key of Object.keys(raw)) {
        if (
          key !== "tools"
          && key !== "actions"
          && key !== "asset_kinds"
          && key !== "connections"
          && key !== "instance_scope"
          && key !== "wiki_keys"
          && key !== "wiki_path_prefixes"
          && key !== "allowed_target_roles"
          && key !== "wiki_initial_readers"
        ) {
          return { ok: false, reason: `allow.ops entry ${key} is not allowed` };
        }
      }
      if (!Array.isArray(raw.tools) || raw.tools.length === 0
        || raw.tools.some((item) => typeof item !== "string" || !item.trim())) {
        return { ok: false, reason: "allow.ops tools must be a non-empty string array" };
      }
      const grantTools = (raw.tools as string[]).map((item) => normalizeGovernanceTool(item.trim())).filter(Boolean);
      const actionGrant = raw.actions === undefined && !grantTools.some(tool => getOpsToolSpec(tool)?.delegatedAction)
        ? undefined : normalizeOpsGrant(raw);
      if (actionGrant && !actionGrant.ok) return { ok: false, reason: "allow.ops actions invalid" };
      if (grantTools.includes("*")) {
        return { ok: false, reason: "allow.ops tools must not contain '*'" };
      }
      for (const tool of grantTools) {
        if (!isControlPlaneTool(tool)) {
          return { ok: false, reason: `allow.ops tools contains unknown control-plane tool ${tool}` };
        }
      }
      if (!Array.isArray(raw.asset_kinds) || raw.asset_kinds.length === 0
        || raw.asset_kinds.some((item) => typeof item !== "string" || !item.trim())) {
        return { ok: false, reason: "allow.ops asset_kinds must be a non-empty string array" };
      }
      const assetKinds = (raw.asset_kinds as string[]).map((item) => item.trim()).filter(Boolean);
      for (const kind of assetKinds) {
        if (!isOpsAssetKind(kind)) {
          return { ok: false, reason: `allow.ops asset_kinds contains unknown kind ${kind}` };
        }
      }
      let grantConnections: string[] | undefined;
      if (raw.connections !== undefined) {
        if (!Array.isArray(raw.connections)
          || raw.connections.some((item) => typeof item !== "string")) {
          return { ok: false, reason: "allow.ops connections must be a string array" };
        }
        grantConnections = (raw.connections as string[]).map((item) => item.trim()).filter(Boolean);
      }
      let instanceScope: "read_only" | undefined;
      if (raw.instance_scope !== undefined) {
        if (raw.instance_scope !== "read_only") {
          return { ok: false, reason: "allow.ops instance_scope must be 'read_only' when set" };
        }
        instanceScope = "read_only";
      }
      if (instanceScope === "read_only") {
        const writeTool = grantTools.find((tool) => getOpsToolSpec(tool)?.write);
        if (writeTool) {
          return { ok: false, reason: `allow.ops instance_scope read_only cannot grant write tool ${writeTool}` };
        }
      }
      // REQ-0175 — 精确 Wiki 目标范围与 ACL 目标角色上限（fail-closed，无隐式实例级）。
      let wikiKeys: string[] | undefined;
      if (raw.wiki_keys !== undefined) {
        if (!Array.isArray(raw.wiki_keys) || raw.wiki_keys.length === 0) {
          return { ok: false, reason: "allow.ops wiki_keys must be a non-empty string array" };
        }
        const normalized = new Set<string>();
        for (const item of raw.wiki_keys) {
          const value = normalizeOpsWikiKey(item);
          if (!value) return { ok: false, reason: "allow.ops wiki_keys contains an invalid wiki key" };
          normalized.add(value);
        }
        wikiKeys = [...normalized].sort();
      }
      let wikiPrefixes: string[] | undefined;
      if (raw.wiki_path_prefixes !== undefined) {
        if (!Array.isArray(raw.wiki_path_prefixes) || raw.wiki_path_prefixes.length === 0) {
          return { ok: false, reason: "allow.ops wiki_path_prefixes must be a non-empty string array" };
        }
        const normalized = new Set<string>();
        for (const item of raw.wiki_path_prefixes) {
          const value = normalizeOpsWikiDirectoryPrefix(item);
          if (!value) return { ok: false, reason: "allow.ops wiki_path_prefixes contains an invalid directory prefix" };
          normalized.add(value);
        }
        wikiPrefixes = [...normalized].sort();
      }
      let allowedTargetRoles: string[] | undefined;
      if (raw.allowed_target_roles !== undefined) {
        const normalized = normalizeOpsTargetRoles(raw.allowed_target_roles);
        if (!normalized) {
          return { ok: false, reason: "allow.ops allowed_target_roles must be a non-empty valid role id array" };
        }
        allowedTargetRoles = normalized;
      }
      const initial = normalizeWikiInitialReaders(raw.wiki_initial_readers);
      if (raw.wiki_initial_readers !== undefined && (!initial || !grantTools.includes("gov_wiki_content_apply") || !assetKinds.includes("wiki"))) {
        return { ok: false, reason: "wiki_initial_readers 需要 Wiki 正文授权、明确的读者集合及有效的 UTC 到期时间（可选）。" };
      }
      for (const tool of grantTools) {
        const spec = getOpsToolSpec(tool);
        if (tool === "ops_semantic_publish" && (!grantConnections?.length ||
            grantConnections.some(id => id.includes("*")) ||
            !spec?.managedAssetKinds.every(kind => assetKinds.includes(kind)))) {
          return { ok: false, reason: "语义发布需要在同一条授权中指定具体连接及 semantic、publish 两个资产域。" };
        }
        if (spec?.wikiScoped) {
          if (!grantHasWikiTargetScope({
            ...(wikiKeys ? { wiki_keys: wikiKeys } : {}),
            ...(wikiPrefixes ? { wiki_path_prefixes: wikiPrefixes } : {})
          })) {
            return { ok: false, reason: `allow.ops tool ${tool} requires wiki_keys or wiki_path_prefixes` };
          }
          if (spec.accessRoleScoped && (!allowedTargetRoles || allowedTargetRoles.length === 0)) {
            return { ok: false, reason: `allow.ops tool ${tool} requires allowed_target_roles` };
          }
        }
      }
      built.push({
        ...(initial ? { wiki_initial_readers: initial } : {}),
        tools: grantTools,
        ...(actionGrant?.ok ? { actions: actionGrant.value.actions } : {}),
        asset_kinds: assetKinds,
        ...(grantConnections ? { connections: grantConnections } : {}),
        ...(instanceScope ? { instance_scope: instanceScope } : {}),
        ...(wikiKeys ? { wiki_keys: wikiKeys } : {}),
        ...(wikiPrefixes ? { wiki_path_prefixes: wikiPrefixes } : {}),
        ...(allowedTargetRoles ? { allowed_target_roles: allowedTargetRoles } : {})
      });
    }
    ops = built;
  }

  return {
    ok: true,
    value: {
      description: obj.description as string | undefined,
      permission_model_version: permissionModelVersion,
      allow: {
        connections,
        source_scope: sourceScope,
        tableSelectors,
        tools,
        ops
      },
      ...(compileDisclosure ? { compileDisclosure } : {})
    }
  };
}

export interface RoleMigration {
  fromVersion: YamlPermissionModelVersion;
  toVersion: 2;
  /** True when the stored shape actually changes (version bump / row_access / prefix). */
  changed: boolean;
  expandedPrefixes: Array<{ prefix: string; names: string[] }>;
}

/**
 * Spec 98 §7 / ADR-AC-04 — every Admin write persists generation 2:
 * explicit `row_access: all` per selector and `prefix` expanded to concrete
 * `names` against the current source map. A prefix that expands to 0 sources
 * fails the save rather than silently narrowing the Role.
 */
export async function migrateRoleToV2(
  role: YamlRole
): Promise<{ ok: true; value: YamlRole; migration: RoleMigration } | { ok: false; reason: string }> {
  const before = normalizePermissionModelVersion(role);
  if (!before.ok) return { ok: false, reason: "role.permission_model_version must be 1 or 2" };

  const selectors = role.allow?.tableSelectors;
  const expandedPrefixes: RoleMigration["expandedPrefixes"] = [];
  let selectorsChanged = false;
  let nextSelectors: YamlTableSelector[] | undefined;

  if (selectors) {
    nextSelectors = [];
    for (let selectorIndex = 0; selectorIndex < selectors.length; selectorIndex += 1) {
      if (selectorIndex % 16 === 0 && selectorIndex > 0) await yieldToEventLoop();
      const selector = selectors[selectorIndex];
      if (selector.row_access === "scoped") {
        // A template reference survives the v1→v2 migration unchanged: the
        // reference form is what is stored, the expansion happens in the runtime.
        const parsed = validateRowPolicyShapeWithTemplate(selector.row_policy);
        if (!parsed.ok) {
          return {
            ok: false,
            reason: `table selector row_access 'scoped' requires valid row_policy (${parsed.reason})`
          };
        }
        if ("prefix" in selector && selector.prefix !== undefined) {
          const names = await expandSelectorSourceNames(selector);
          if (names.length === 0) {
            return { ok: false, reason: `table selector prefix '${selector.prefix}' expands to 0 source` };
          }
          expandedPrefixes.push({ prefix: selector.prefix, names });
          nextSelectors.push({
            connection: selector.connection,
            schema: selector.schema,
            names,
            row_access: "scoped",
            row_policy: parsed.value
          });
          selectorsChanged = true;
          continue;
        }
        nextSelectors.push({
          ...selector,
          row_access: "scoped",
          row_policy: parsed.value
        });
        continue;
      }
      if (selector.row_policy !== undefined) {
        return { ok: false, reason: "table selector row_policy is only valid with row_access 'scoped'" };
      }
      if ("prefix" in selector && selector.prefix !== undefined) {
        const names = await expandSelectorSourceNames(selector);
        if (names.length === 0) {
          return { ok: false, reason: `table selector prefix '${selector.prefix}' expands to 0 source` };
        }
        expandedPrefixes.push({ prefix: selector.prefix, names });
        nextSelectors.push({ connection: selector.connection, schema: selector.schema, names, row_access: "all" });
        selectorsChanged = true;
        continue;
      }
      if (selector.row_access !== "all") selectorsChanged = true;
      nextSelectors.push({ ...selector, row_access: "all" });
    }
  }

  return {
    ok: true,
    value: {
      ...role,
      permission_model_version: 2,
      allow: role.allow ? { ...role.allow, tableSelectors: nextSelectors } : role.allow
    },
    migration: {
      fromVersion: before.version,
      toVersion: 2,
      changed: selectorsChanged || before.assumed || before.version !== 2,
      expandedPrefixes
    }
  };
}

/**
 * The template issue code inside a role-resolution reason, if any.
 *
 * The runtime reports a Role whose template reference cannot be resolved as
 * `role_resolution_failed:<roleId>:row_policy_template_unresolved`. The write
 * path has to name that code instead of a generic `INVALID_ROLE`, so the
 * operator sees that the REFERENCE is the problem (P1-1 §5.1).
 */
function templateIssueCodeOf(reason: string): string | undefined {
  return reason
    .split(":")
    .find((part) => part.startsWith("row_policy_template_"));
}

/**
 * REQ-0172 SC-02 — 目标角色本次内联序列化的谓词计数诊断。
 *
 * 三个计数只覆盖目标角色的**内联** `predicates` 列表（模板引用不参与计数，
 * 引用形态原样保留），不含任何行规则值或凭据，可安全出现在响应与日志中。
 */
export interface RowPolicySaveDiagnostics {
  /** 形状验证后、精确去重前的内联谓词总数（跨本角色全部选择器求和）。 */
  inputPredicateCount: number;
  /** 精确去重后的内联谓词总数。 */
  normalizedPredicateCount: number;
  /** 被折叠的同形重复条数（= inputPredicateCount − normalizedPredicateCount）。 */
  duplicatePredicatesRemoved: number;
}

/**
 * REQ-0172 SC-01/SC-02 — 写路径内联谓词规范化。
 *
 * 输入必须是已通过 `validateRoleShape` + `migrateRoleToV2` 形状验证的候选
 * （先验证全部输入，再去重）：每条选择器的 AND 列表独立按
 * `exactDistinctRowPolicyPredicates` 折叠同形重复项，保留值类型、字符串
 * 大小写/空白、`in` 的原始有序列表，且不做跨选择器折叠。模板引用
 * （`row_policy.template`）、不同运算与不同值类型原样保留。
 *
 * 只重写本角色自己的内联列表；不触碰配置里的其它角色，也不对旧 YAML 做
 * 读时写回或批量迁移。无内联谓词列表的角色不产生诊断（响应字段保持可选）。
 */
async function normalizeInlineRowPolicyPredicatesOfRole(role: YamlRole): Promise<{
  role: YamlRole;
  diagnostics?: RowPolicySaveDiagnostics;
}> {
  const selectors = role.allow?.tableSelectors;
  if (!selectors) return { role };
  let inputPredicateCount = 0;
  let normalizedPredicateCount = 0;
  let hasInline = false;
  let changed = false;
  const nextSelectors: YamlTableSelector[] = [];
  for (let selectorIndex = 0; selectorIndex < selectors.length; selectorIndex += 1) {
    if (selectorIndex % 16 === 0 && selectorIndex > 0) await yieldToEventLoop();
    const selector = selectors[selectorIndex];
    const rowPolicy = selector.row_policy;
    if (!rowPolicy || !Array.isArray(rowPolicy.predicates)) {
      nextSelectors.push(selector);
      continue;
    }
    hasInline = true;
    inputPredicateCount += rowPolicy.predicates.length;
    const distinct = exactDistinctRowPolicyPredicates(rowPolicy.predicates);
    normalizedPredicateCount += distinct.length;
    if (distinct.length === rowPolicy.predicates.length) {
      nextSelectors.push(selector);
      continue;
    }
    changed = true;
    nextSelectors.push({ ...selector, row_policy: { ...rowPolicy, predicates: distinct } });
  }
  if (!hasInline) return { role };
  const diagnostics = {
    inputPredicateCount,
    normalizedPredicateCount,
    duplicatePredicatesRemoved: inputPredicateCount - normalizedPredicateCount
  };
  if (!changed) return { role, diagnostics };
  return {
    role: { ...role, allow: { ...role.allow, tableSelectors: nextSelectors } },
    diagnostics
  };
}

/**
 * Spec §14.2.1 — normalize a Role draft the way the WRITE path normalizes it.
 *
 * The preview and the save must build the SAME candidate, otherwise the
 * candidate digest could never match. Both sides therefore run the identical
 * normalization (`resolveRoleForWrite`) before the candidate is assembled.
 */
export async function normalizeRoleForSave(
  roleId: string,
  role: unknown,
  /** REQ-0171 T09 full route slice — WAL 剖面可选注入调用方自带权威配置。 */
  reuse?: RoleCatalogReuse,
  /**
   * REQ-0172 W2a follow-up — optional request-scoped preview window's
   * role-compile memo. The standalone preview route hands in the memo of the
   * ONE window it created for the validated request, so the semantic
   * validation compile inside `resolveRoleForWrite` is recorded for the
   * preview session that follows: the same candidate compiles ONCE per
   * request instead of in two successive windows. Forwarded verbatim to
   * `resolveRoleForWrite` (which already threads it into
   * `previewRolePermissionsForAdmin`); the migration / shape / authorization
   * validation order is untouched. Omitting it keeps the historical
   * behavior (legacy callers and every strict write path).
   */
  roleCompileMemo?: RoleCompileMemo
): Promise<
  { ok: true; value: YamlRole; rowPolicyDiagnostics?: RowPolicySaveDiagnostics }
  | { ok: false; code: string; message: string; status: number; detail?: Record<string, unknown> }
> {
  const resolved = await resolveRoleForWrite(roleId, role as YamlRole, { allowTemplateId: true, ...(reuse ? { reuse } : {}), ...(roleCompileMemo ? { roleCompileMemo } : {}) });
  if (!resolved.ok) return resolved;
  return { ok: true, value: resolved.value, ...(resolved.rowPolicyDiagnostics ? { rowPolicyDiagnostics: resolved.rowPolicyDiagnostics } : {}) };
}

/**
 * Spec §14.2.1 — does this Role carry a row-policy surface at all?
 *
 * A write entry point that can carry or change a row policy must consume the
 * preview confirmation; a Role that never touches one has no row-policy impact
 * to confirm.
 */
export function roleCarriesRowPolicy(role: YamlRole | undefined): boolean {
  for (const selector of role?.allow?.tableSelectors ?? []) {
    if (selector.row_access === "scoped") return true;
    if (selector.row_policy !== undefined) return true;
  }
  return false;
}

/**
 * Spec §14.2.2 — `requireAccessRecoveryClearOrFailClosed()`.
 *
 * The recovery gate is checked INSIDE the shared publish window and BEFORE the
 * candidate is rebuilt: an unresolved recovery is the real reason, and it must
 * not be reported as a stale preview confirmation.
 */
async function accessRecoveryRejection(
  projectRoot: string
): Promise<{ code: string; message: string } | undefined> {
  const state = await readAccessRecoveryState(projectRoot);
  if (!state.required) return undefined;
  return {
    code: "ACCESS_RECOVERY_REQUIRED",
    message: "访问控制配置处于待恢复状态，已阻断后续写入；请先完成恢复核验。"
  };
}

async function resolveRoleForWrite(
  roleId: string,
  role: YamlRole,
  options: { allowTemplateId?: boolean; reuse?: RoleCatalogReuse; roleCompileMemo?: RoleCompileMemo; denyTools?: readonly string[] } = {}
): Promise<
  { ok: true; value: YamlRole; migration: RoleMigration; rowPolicyDiagnostics?: RowPolicySaveDiagnostics }
  | { ok: false; code: string; message: string; status: number; detail?: Record<string, unknown> }
> {  if (!ROLE_ID_RE.test(roleId)) {
    return {
      ok: false,
      code: "INVALID_ROLE_ID",
      message: "roleId must match ^[A-Za-z0-9_-]{1,64}$",
      status: 400
    };
  }
  const denyTools = options.denyTools
    ?? options.reuse?.accessConfig?.defaults?.deny_tools
    ?? (await getAccessConfig().catch(() => null))?.defaults?.deny_tools
    ?? [];
  const shape = validateRoleShape(role, { denyTools });
  if (!shape.ok) {
    return { ok: false, code: "INVALID_ROLE", message: shape.reason, status: 400 };
  }
  if (!options.allowTemplateId && ROLE_TEMPLATES[roleId]) {
    return { ok: false, code: "ROLE_ID_TAKEN", message: `role id '${roleId}' conflicts with built-in template`, status: 409 };
  }
  const migrated = await migrateRoleToV2(shape.value);
  if (!migrated.ok) {
    return { ok: false, code: "INVALID_ROLE", message: migrated.reason, status: 400 };
  }
  // REQ-0172 SC-01/SC-02 — 形状验证之后、预览编译之前做精确去重：预览
  // （normalizeRoleForSave → previewRowPolicyDraft）与提交（本函数的
  // validated.value）消费同一份规范化候选，候选摘要在两侧天然一致；
  // 落盘的即是这份唯一结果。上限仍由最终约束入口（enforceFinalRowsLimits
  // 经 preview 编译）判定，去重只折叠逐字节相同的谓词。
  const inlineNormalization = await normalizeInlineRowPolicyPredicatesOfRole(migrated.value);
  migrated.value = inlineNormalization.role;
  const allow = migrated.value.allow;
  if (allow?.connections?.includes("*") && !isCatalogExplorerRoleId(roleId)) {
    return { ok: false, code: "INVALID_ROLE", message: "connections '*' is only valid on lucy_admin / system_catalog_explorer", status: 400 };
  }
  if (isCatalogExplorerRoleId(roleId) && allow?.source_scope === "catalog_bound" && allow) {
    migrated.value = { ...migrated.value, allow: { ...allow, connections: ["*"] } };
  }
  const resolved = await previewRolePermissionsForAdmin(roleId, {
    role: migrated.value,
    ...(options.reuse?.sourceMap ? { sourceMap: options.reuse.sourceMap } : {}),
    ...(options.reuse?.enabledTables ? { enabledTables: options.reuse.enabledTables } : {}),
    ...(options.roleCompileMemo ? { roleCompileMemo: options.roleCompileMemo } : {}),
    ...(options.reuse?.accessConfig ? { config: options.reuse.accessConfig } : {})
  });
  if (!resolved.ok) {
    // A Role that references a template which cannot be resolved gets the
    // TEMPLATE code, not a generic `INVALID_ROLE`: the operator has to know
    // that the reference is the problem (P1-1 §5.1, P2-2).
    return {
      ok: false,
      code: templateIssueCodeOf(resolved.reason) ?? "INVALID_ROLE",
      message: resolved.reason,
      status: 400,
      // REQ-0172 SC-02 — 真实超限保留现行错误码与原因串，仅在 detail 附
      // 精确（去重后）分支计数与上限；detail 永远不含谓词值。
      ...(resolved.detail ? { detail: resolved.detail } : {})
    };
  }
  if (resolved.permissions.sources.length === 0 && (migrated.value.allow?.tableSelectors?.length ?? 0) > 0) {
    return { ok: false, code: "INVALID_ROLE", message: "role resolves to 0 source", status: 400 };
  }
  return {
    ok: true,
    value: migrated.value,
    migration: migrated.migration,
    ...(inlineNormalization.diagnostics ? { rowPolicyDiagnostics: inlineNormalization.diagnostics } : {})
  };
}

/** Same semantic compiler, advisory rules, first-write transition and durable
 * publisher as the site. Delegation never accepts an override or a template ID.
 * Caller owns the publish window and the site-account write queue at commit. */
export async function prepareDelegatedRoleWrite(
  config: YamlAccessConfig, roleId: string, role: YamlRole, impacted: YamlUser[]
) {
  const oldRole = config.roles?.[roleId];
  if (!oldRole && await guardRoleIdForCreate(roleId, false)) return null;
  const reuse = { accessConfig: config };
  const validated = await resolveRoleForWrite(roleId, role, { reuse });
  if (!validated.ok) return null;
  const candidate = mergeConfigWithRole(config, roleId, validated.value);
  const gate = evaluateAccessGovernanceGate(await buildRoleGateInput({
    targetKind: "role", targetId: roleId, oldRole, newRole: validated.value, reuse
  }));
  if (gate.decision !== "allow" && gate.decision !== "warn") return null;
  const firstGrant = await enforceFirstGrantRevocationInvariant({
    previousConfig: config, candidateConfig: candidate, agents: impacted.map(user => {
      const resolved = resolveRoleIds(user);
      if (!resolved.ok) throw new Error("invalid_role_binding");
      return { agentId: user.id, previousRoleIds: resolved.roleIds, candidateRoleIds: resolved.roleIds, tokens: user.tokens ?? [] };
    })
  });
  if (!firstGrant.ok) return null;
  const compileDigest = await readRolesAgentCompileInputsDigest("role", roleId, candidate, { role: oldRole });
  const persist = async (projectRoot: string, audit: {
    actor: string; requestId: string; expectedVersion: string; beforeFileWrite: () => Promise<void>;
    tool: string; delegationId: string; issuerUid: string; subjectUid?: string;
  }) => {
    const rowPolicy = buildRowPolicyAuditAttribution(roleId, oldRole, validated.value, config, audit.requestId);
    const beforeFileWrite = async () => {
      if ((!oldRole && await guardRoleIdForCreate(roleId, false))
          || await readRolesAgentCompileInputsDigest("role", roleId, candidate, { role: oldRole }) !== compileDigest)
        throw new Error("ops_plan_stale");
      await audit.beforeFileWrite();
    };
    // REQ-0377 T3 — delegated writes (gov_role_apply / gov_row_policy_apply)
    // invalidate affected compile confirmations synchronously before visibility.
    invalidateCompileForRoleMutation(projectRoot, oldRole, validated.value, rowPolicy ? "row_policy" : "role_write");
    const result = await writeAccessYaml(projectRoot, candidate, {
      enabled: true, expectedVersion: audit.expectedVersion, actor: audit.actor, requestId: audit.requestId,
      changeType: rowPolicy ? "row_policy_update" : oldRole ? "role_patch" : "role_create", targetId: roleId,
      operation: rowPolicy ? "row_policy.update" : undefined,
      actorType: "mcp_control_plane", source: "mcp:" + audit.tool,
      oldSummary: { digest: computeCandidateDigest(oldRole ?? null) },
      newSummary: { digest: computeCandidateDigest(validated.value), delegation_id: audit.delegationId,
        issuer_account_uid: audit.issuerUid, subject_account_uid: audit.subjectUid ?? null,
        affected_agent_count: impacted.length, ...(rowPolicy ? { rowPolicy } : {}) }
    }, undefined, { beforeFileWrite });
    if (result.status === "committed" && result.written && result.runtimeAck && !result.recoveryRequired)
      return "activated" as const;
    if (!result.recoveryRequired && (result.status === "rolled_back" || result.status === "guard_sync_unavailable"))
      return "not_committed" as const;
    return "recovery_required" as const;
  };
  return { persist, candidate, role: validated.value, compileDigest, warnings: gate.findings.map(f => f.code).sort() };
}

type RoleContextGuardFailure = { status: number; code: string; message: string; detail?: unknown };

/**
 * Spec §4.3 — a retired Role id is never reusable, and a new Role must not silently activate
 * historical Wiki / Skill ACL references to its id (acknowledgement is an explicit, audited choice).
 */
async function guardRoleIdForCreate(roleId: string, acknowledged: boolean): Promise<RoleContextGuardFailure | undefined> {
  const store = await getSecurityStore();
  const retired = store.ok ? store.value.isRoleIdTombstoned(roleId) : store;
  if (!store.ok || !retired.ok) {
    return { status: 503, code: "SECURITY_STORE_UNAVAILABLE", message: "Role id retirement state is unavailable; try again after the security store recovers" };
  }
  if (retired.value) {
    return { status: 409, code: "ROLE_ID_RETIRED", message: `role id '${roleId}' was deleted and cannot be reused` };
  }
  const refs = contextReferencesToRole(await listContextInventory(), roleId);
  if (hasContextReferences(refs) && !acknowledged) {
    return {
      status: 409,
      code: "ROLE_ID_HAS_CONTEXT_REFERENCES",
      message: `existing Wiki/Skill ACLs already name '${roleId}'; clean them up or acknowledge before creating the role`,
      detail: refs
    };
  }
  return undefined;
}

function templateConnectionIds(role: { allow?: { connections?: string[]; tableSelectors?: Array<{ connection?: string }> } }): string[] {
  const ids = new Set<string>();
  for (const id of role.allow?.connections ?? []) {
    if (id && id !== "*") ids.add(id);
  }
  for (const selector of role.allow?.tableSelectors ?? []) {
    if (selector.connection && selector.connection !== "*") ids.add(selector.connection);
  }
  return [...ids];
}

function templateIdsForConfig(config: YamlAccessConfig): string[] {
  const nonBuiltin = Object.keys(ROLE_TEMPLATES).filter((id) => !isBuiltinRoleId(id));
  const builtin = builtinIdSchemaVersionOf(config as unknown) === BUILTIN_ID_SCHEMA_VERSION
    ? [...CANONICAL_BUILTIN_ROLE_IDS]
    : [...LEGACY_BUILTIN_ROLE_IDS];
  return [...builtin, ...nonBuiltin];
}

function roleListEntries(
  config: YamlAccessConfig,
  includeTemplates: boolean,
  presentConnections: ReadonlySet<string>
): ResolvedRole[] {
  const yamlEntries: ResolvedRole[] = Object.entries(config.roles ?? {})
    .filter(([, role]) => role.allow !== undefined)
    .map(([id, role]) => ({ id, role, source: "yaml" as const }));
  const templateEntries: ResolvedRole[] = includeTemplates
    ? templateIdsForConfig(config).flatMap((id) => {
        if (config.roles?.[id]?.allow) return [];
        const expanded = expandTemplate(id);
        if (!expanded) return [];
        const required = templateConnectionIds(expanded);
        if (required.some((connectionId) => ![...presentConnections].some((present) => connectionIdsEquivalent(connectionId, present)))) return [];
        return [{ id, role: expanded, source: "template" as const }];
      })
    : [];
  return [...yamlEntries, ...templateEntries];
}

function listConfigWithTemplates(config: YamlAccessConfig, entries: ResolvedRole[]): YamlAccessConfig {
  const templateEntries = entries.filter((entry) => entry.source === "template");
  return {
    ...config,
    roles: {
      ...(config.roles ?? {}),
      ...Object.fromEntries(templateEntries.map((entry) => [entry.id, entry.role]))
    }
  };
}

type CachedRoleListSection = { rows: RoleListDisplayRow[] };

async function roleListSection(
  projectRoot: string,
  config: YamlAccessConfig,
  raw: string,
  version: string,
  includeTemplates: boolean,
  budget?: DisplayRequestBudget
): Promise<CachedRoleListSection & { snapshotVersion: string }> {
  let presentConnections = new Set<string>();
  try {
    presentConnections = new Set((await readConnections(projectRoot)).map((connection) => connection.id));
  } catch {
    presentConnections = new Set();
  }
  const entries = roleListEntries(config, includeTemplates, presentConnections);
  const listConfig = listConfigWithTemplates(config, entries);
  const extraKey = `${version}\u0000${includeTemplates ? "templates" : "yaml-only"}`;
  const snapshot = await getDisplaySnapshot("role-list", AGENT_PERMISSION_SCOPES, async () => {
    const accessSnapshot = await readAccessSnapshot(projectRoot, raw, version);
    if (!accessSnapshot.runtimeConfig) {
      return JSON.stringify({ rows: [] } satisfies CachedRoleListSection);
    }
    const compiled = await compileAdminRoleListRows(listConfig, entries);
    return JSON.stringify({ rows: compiled.rows } satisfies CachedRoleListSection);
  }, { extraKey, budget, requireMatchingStaleInputs: true });
  return {
    ...(JSON.parse(snapshot.payload) as CachedRoleListSection),
    snapshotVersion: snapshot.version
  };
}

async function buildRolesListResponse(
  projectRoot: string,
  includeTemplates: boolean,
  budget?: DisplayRequestBudget,
  listPage?: { page: number; pageSize: number },
  search?: string,
  table?: string,
  includeSnapshotVersion = false,
  /** REQ-0171 T09 R2 — split-WAL profile: the caller's verified authority file; no YAML re-read. */
  verifiedAccess?: { config: YamlAccessConfig; raw: string; version: string; mtimeMs: number }
) {
  const { config, raw, version, mtimeMs } =
    verifiedAccess ?? await timeAsync("access", () => readAccessYaml(projectRoot));
  const configUpdatedAt = new Date(mtimeMs).toISOString();
  const section = await timeAsync("permissions", () =>
    roleListSection(projectRoot, config, raw, version, includeTemplates, budget)
  );
  const rolesAll = section.rows.map((row) => ({
    ...row,
    configUpdatedAt: row.source === "yaml" ? configUpdatedAt : null
  }));
  // REQ-0145 v1.1 — table filter moved server-side: cached rows still carry the
  // full sourceNames for matching, but list responses never emit them.
  const tableQuery = normalizeAdminListSearchQuery(table);
  const rolesFiltered = filterRolesListBySearch(rolesAll, search).filter((role) => {
    if (!tableQuery) return true;
    return role.sourceNames.some((name) => name.toLowerCase().includes(tableQuery.toLowerCase()));
  });
  const paged = sliceAdminListPage(
    rolesFiltered,
    listPage?.page ?? 1,
    listPage?.pageSize ?? (rolesFiltered.length || ADMIN_LIST_PAGE_SIZE)
  );
  return {
    ok: true as const,
    data: {
      roles: paged.items.map(stripRoleListSourceNames),
      page: paged.page,
      ...(includeSnapshotVersion ? { snapshotVersion: section.snapshotVersion } : {})
    }
  };
}

/** REQ-0145 v1.1 — list rows are list-level: the full sourceNames inventory never leaves the server. */
function stripRoleListSourceNames(row: RoleListDisplayRow) {
  const { sourceNames: _sourceNames, ...rest } = row;
  return rest;
}

registerDisplayPrewarmer("role-list", async () => {
  const projectRoot = await resolveProjectRoot();
  const { config, raw, version } = await readAccessYaml(projectRoot);
  await roleListSection(projectRoot, config, raw, version, true);
});

const SPLIT_WAL_DESCRIPTION_MAX_LENGTH = 2_048;

// ── REQ-0171 T09 full route slice — opt-in typed WAL port for canonical Role routes ──
//
// Scope: while wired, EVERY access read of the six canonical Role flows (list,
// detail incl. the context-access second path, draft preview, POST create,
// PATCH description/bindings, DELETE, POST copy) is served from the verified
// WAL projection supplied here, and every write commits through the sole WAL
// writer chain the runtime builder maps onto the validated
// `WalAccessWriteService`. The selected branch NEVER falls back to legacy
// `access.yaml` reads, legacy idempotency/receipt rows
// (`config_change_log`-carried) or materialization writes; the audit-closure
// write path is bypassed in favour of the WAL claims kernel + policy revision
// receipts owned by the service.
//
// Route-layer semantics preserved bit-for-bit: request shape validation,
// semantic validation (`resolveRoleForWrite`), existing permission checks
// (incl. `requireOwnerForOps` and the RoleCopy owner restriction), governance
// gate evaluation + traces + overrides, legacy `version` CAS, object-mode
// `baseObjectVersion`/`previewToken` CAS, the pending-runtime-confirmation
// delay, the tombstoned-id + Wiki/Skill context-reference contract, the
// REQ-0161 first-grant revocation invariant and the REQ-0172 preview-proof
// admission (durable replay is recognized BEFORE an uncertain proof claim is
// consumed). Only the storage boundary underneath changes.

/** The verified WAL projection serving the route read path while this profile is active. */
export type WalRoleRouteSnapshot = Readonly<{
  /** Validated ACL of the committed WAL projection (`users` normalized). */
  config: YamlAccessConfig;
  /** Exact serialized bytes of the projection (the digest input). */
  raw: string;
  /** Projection content version (the WAL-owned `wal-<policyRev>-<digest>` value). */
  version: string;
  mtimeMs: number;
  /** Monotonic WAL policy revision — the shared lock writer generation. */
  policyRev: number;
  /** Dependency generations the commit transaction re-pins. */
  deps: PolicyDependencies;
}>;

export type WalRoleRouteReadResult =
  | Readonly<{ status: "ok"; snapshot: WalRoleRouteSnapshot }>
  | Readonly<{ status: "unavailable" }>
  | Readonly<{ status: "recovery_required" }>;

export type WalRoleRouteWriteKind = "create" | "patch" | "delete" | "copy";

/**
 * One fully authorized + compiled Role write. Everything the service needs to
 * commit (or honestly refuse) is frozen in this command; the service re-proves
 * the digests itself and MUST NOT trust the caller beyond the reviewed seam.
 */
export type WalRoleRouteWriteCommand = Readonly<{
  /** Which canonical Role entry point authorized this command. */
  kind: WalRoleRouteWriteKind;
  /** Target role id (for `copy`: the NEW role id). */
  roleId: string;
  /** `copy` only: the role id cloned from, for revision attribution. */
  copySourceRoleId?: string;
  /** Stable trusted actor: `stableWalOperationActorKey(trustedActorFromRequest(request))`. */
  actor: string;
  actorIsOwner: boolean;
  /**
   * Exact operation identity: the validated client UUID when supplied, else a
   * server-minted `randomUUID()` for this attempt.
   */
  operationId: string;
  /**
   * Exact request identity for replay arbitration: `rolesAgentRequestDigest`
   * over the original protocol fields, with the same normalized
   * `{ action, value, copySourceId }` patch envelope the legacy receipt keys on.
   */
  requestDigest: string;
  /**
   * The committed-projection version the candidate was built from, read FRESH
   * inside the shared publish window. Refuse `version_conflict` unless the
   * current verified projection still equals it.
   */
  expectedVersion: string;
  /**
   * The shared lock writer generation (WAL policyRev) the candidate was built
   * from, from the same fresh read as `expectedVersion`.
   */
  expectedPolicyRev: number;
  /** Dependency generations pinned inside the commit transaction. */
  expectedDeps: PolicyDependencies;
  /** Fresh candidate configuration with THE change applied (already validated). */
  candidateConfig: YamlAccessConfig;
  /**
   * `computeAccessConfigDigest(parseAccessConfigText(stringifySafe(candidateConfig, { lineWidth: 0 })))`
   * — the digest through the EXACT path the WAL reader re-proofs after commit.
   * The service MUST recompute and refuse a mismatch before claiming.
   */
  candidateAccessDigest: string;
  /**
   * The exact validated Role spec after the change (`patch` re-check tolerates
   * NO other drift). `undefined` iff `kind === "delete"`.
   */
  changedRole?: YamlRole;
  /**
   * Delete/patch context: the exact Role spec stored in the fresh snapshot the
   * change was authorized against. `undefined` iff `kind` is `create`/`copy`
   * (their CAS context is target ABSENCE).
   */
  previousRole?: YamlRole;
  /** Enabled agents bound to the target role in the fresh candidate (revision attribution). */
  changedAgentIds: readonly string[];
}>;

/**
 * WAL write outcomes. `committed.runtimeAck` mirrors the DURABLE receipt:
 * `false` means persisted-but-runtime-unconfirmed (the caller reports a save
 * result awaiting confirmation — never a false runtime acknowledgement).
 */
export type WalRoleRouteWriteOutcome =
  | Readonly<{ kind: "authority_unavailable" }>
  | Readonly<{ kind: "recovery_required" }>
  | Readonly<{ kind: "runtime_confirmation_pending" }>
  | Readonly<{ kind: "version_conflict" }>
  | Readonly<{ kind: "object_conflict"; roleId: string }>
  | Readonly<{ kind: "replayed"; operationId: string; policyRev: number; runtimeAck: boolean; receipt: unknown }>
  | Readonly<{
      kind: "claim_refused";
      code:
        | "OPERATION_IN_PROGRESS"
        | "OPERATION_CONFLICT"
        | "OPERATION_NOT_COMMITTED"
        | "IDEMPOTENCY_ACTOR_MISMATCH"
        | "IDEMPOTENCY_PAYLOAD_MISMATCH";
    }>
  | Readonly<{ kind: "not_committed"; operationId: string; reason: string }>
  | Readonly<{
      kind: "committed";
      operationId: string;
      policyRev: number;
      version: string;
      runtimeAck: boolean;
    }>;

/** Exact (operationId, actor, requestDigest) triple the claims kernel arbitrates on. */
export type WalRoleRouteReplayIdentity = Readonly<{
  operationId: string;
  actor: string;
  requestDigest: string;
}>;

/**
 * Durable-replay recognition consulted BEFORE any uncertain preview proof is
 * consumed. `replayed.runtimeAck` mirrors the durable receipt — the route
 * reports it verbatim and never upgrades it.
 */
export type WalRoleRouteReplayOutcome =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "replayed"; operationId: string; policyRev: number; runtimeAck: boolean; receipt: unknown }>
  | Readonly<{ kind: "in_progress" }>
  | Readonly<{ kind: "actor_mismatch" }>
  | Readonly<{ kind: "payload_mismatch" }>
  | Readonly<{ kind: "not_committed" }>
  | Readonly<{ kind: "authority_unavailable" }>
  | Readonly<{ kind: "recovery_required" }>;

/**
 * The opt-in typed boundary the runtime builder maps onto the validated
 * `WalAccessWriteService`. Route holds the shared publish window; the service
 * owns claims arbitration, the commit transaction and the two-phase receipt.
 */
export type WalRoleRoutePort = Readonly<{
  /** Fresh verified WAL projection; `unavailable` / `recovery_required` fail the route closed. */
  readSnapshot(): Promise<WalRoleRouteReadResult>;
  /** Exact confirmed WAL baseline; absent/unproved always uses strict verification. */
  readPermissionAuthority?(snapshot: WalRoleRouteSnapshot): Promise<PermissionAuthorityBinding | null>;
  /**
   * Durable replay arbitration for a client-supplied operation identity,
   * consulted before the publish window and before any proof consumption.
   */
  replayRoleWrite(identity: WalRoleRouteReplayIdentity): Promise<WalRoleRouteReplayOutcome>;
  /**
   * Orchestrate ONE fully authorized Role commit against the supplied fresh
   * candidate. Replay arbitration is re-run by the service inside the commit
   * claim, so a concurrent exact retry resolves as `replayed`.
   */
  commitRoleWrite(command: WalRoleRouteWriteCommand): Promise<WalRoleRouteWriteOutcome>;
}>;

/** Enabled agents bound to the role — revision attribution (mirrors the sole writer's listing). */
function walChangedAgentIds(config: YamlAccessConfig, roleId: string): string[] {
  const referencer = (user: YamlUser) =>
    user.role === roleId || (Array.isArray(user.roles) && user.roles.includes(roleId));
  return (config.users ?? [])
    .filter((user) => user.enabled !== false && referencer(user))
    .map((user) => user.id)
    .sort();
}

/** Candidate raw bytes + digest through the exact re-proof path (route-computed, service-verified). */
async function walCandidateAccessDigest(config: YamlAccessConfig): Promise<{ raw: string; digest: string }> {
  const raw = await stringifyAccessYamlDocument(config);
  return { raw, digest: computeAccessConfigDigest(await parseAccessConfigTextAsync(raw)) };
}

/** Read failure reply shared by the WAL-profile routes (writes distinguish recovery from outage). */
function walReadRefusal(
  read: WalRoleRouteReadResult,
  reply: FastifyReply,
  phase: "read" | "write"
): FastifyReply | undefined {
  if (read.status === "ok") return undefined;
  if (read.status === "recovery_required" && phase === "write") {
    return reply.status(503).send({
      ok: false,
      error: {
        code: "ACCESS_RECOVERY_REQUIRED",
        message: "访问控制配置处于待恢复状态，已阻断后续写入；请先完成恢复核验。"
      }
    });
  }
  return reply.status(503).send({
    ok: false,
    error: {
      code: "ACCESS_GUARD_SYNC_UNAVAILABLE",
      message: phase === "write" ? "配置写入暂不可用，请在服务恢复后重试。" : "配置读取暂不可用，请在服务恢复后重试。"
    }
  });
}

/**
 * Validate a client-supplied operationId; mint a fresh one otherwise. The WAL
 * profile requires a UUID identity for the claims kernel in BOTH version
 * protocols (legacy YAML mode had no durable idempotency at all).
 */
function walOperationIdOrReject(body: Record<string, unknown>, reply: FastifyReply): string | undefined {
  if (body.operationId === undefined) return randomUUID();
  if (typeof body.operationId !== "string" || !isValidClientOperationId(body.operationId.trim())) {
    reply.status(400).send({
      ok: false,
      error: { code: "INVALID_OPERATION_ID", message: "operationId 必须是客户端 UUID。" }
    });
    return undefined;
  }
  return body.operationId.trim();
}

/**
 * Durable-replay recognition BEFORE any uncertain preview-proof consumption.
 * Returns the identity when NO durable claim blocks this attempt; otherwise the
 * reply is already sent. `settleProof` is the REQ-0172 claim settle callback.
 */
async function walReplayGate(
  port: WalRoleRoutePort,
  identity: WalRoleRouteReplayIdentity,
  reply: FastifyReply,
  settleProof?: (terminal: PreviewProofTerminal) => void
): Promise<boolean> {
  const outcome = await port.replayRoleWrite(identity);
  const send = (status: number, code: string, message: string) =>
    reply.status(status).send({ ok: false, error: { code, message } });
  switch (outcome.kind) {
    case "none":
      return true;
    case "replayed":
      // A matching durable receipt means the ORIGINAL attempt already consumed
      // its proof at commit: replayed == committed, never "uncertain".
      settleProof?.("committed");
      reply.send({
        ok: true,
        data: {
          status: "committed",
          written: true,
          persisted: true,
          replayed: true,
          runtimeAck: outcome.runtimeAck === true,
          recoveryRequired: false,
          operationId: outcome.operationId,
          policyRev: outcome.policyRev
        }
      });
      return false;
    case "in_progress":
      await send(409, "OPERATION_IN_PROGRESS", "相同请求正在处理中，请稍后查询结果。");
      return false;
    case "actor_mismatch": {
      const mapped = mapRacsIdempotencyRejectToHttp("idempotency_actor_mismatch");
      await send(mapped.status, mapped.code, mapped.message);
      return false;
    }
    case "payload_mismatch": {
      const mapped = mapRacsIdempotencyRejectToHttp("idempotency_payload_mismatch");
      await send(mapped.status, mapped.code, mapped.message);
      return false;
    }
    case "not_committed":
      await send(409, "OPERATION_NOT_COMMITTED", "该 operationId 此前的提交未生效，请使用新的 operationId 重试。");
      return false;
    case "recovery_required":
      await send(503, "ACCESS_RECOVERY_REQUIRED", "访问控制配置处于待恢复状态，请先完成恢复核验后重试。");
      return false;
    case "authority_unavailable":
      await send(503, "ACCESS_GUARD_SYNC_UNAVAILABLE", "配置写入暂不可用，请在服务恢复后重试。");
      return false;
  }
}

/** REQ-0172 (B-1) — terminal classification for a claimed proof from a WAL write outcome. */
function walProofTerminalFor(outcome: WalRoleRouteWriteOutcome): PreviewProofTerminal {
  switch (outcome.kind) {
    case "committed":
    case "replayed":
      return "committed";
    case "version_conflict":
    case "object_conflict":
    case "claim_refused":
    case "not_committed":
    case "runtime_confirmation_pending":
      // Every refusal above leaves the attempt PROVEN not-committed.
      return "confirmed_not_committed";
    case "authority_unavailable":
    case "recovery_required":
      // The commit drain could not be proven either way: consume, never reuse.
      return "uncertain";
  }
}

/** Commit outcome → HTTP, mirroring the legacy tri-state vocabulary (Spec §14.3.2). */
function walRefusalOutcomeReply(
  outcome: Exclude<WalRoleRouteWriteOutcome, { kind: "committed" } | { kind: "replayed" }>,
  reply: FastifyReply
): void {
  const send = (status: number, code: string, message: string) =>
    reply.status(status).send({ ok: false, error: { code, message } });
  switch (outcome.kind) {
    case "authority_unavailable":
      return void send(503, "ACCESS_GUARD_SYNC_UNAVAILABLE", "配置写入暂不可用，请在服务恢复后重试。");
    case "recovery_required":
      return void send(503, "ACCESS_RECOVERY_REQUIRED", "访问控制配置处于待恢复状态，请先完成恢复核验后重试。");
    case "runtime_confirmation_pending":
      return void send(503, "RUNTIME_CONFIRMATION_PENDING", "上一笔保存结果待确认，请稍后重试。");
    case "version_conflict":
      return void send(409, "VERSION_CONFLICT", "yaml has been modified by another source, please refresh");
    case "object_conflict":
      return void send(409, "OBJECT_TARGET_CHANGED", "目标角色已删除或变化，请保留草稿并读取最新状态。");
    case "claim_refused": {
      if (outcome.code === "IDEMPOTENCY_ACTOR_MISMATCH" || outcome.code === "IDEMPOTENCY_PAYLOAD_MISMATCH") {
        const mapped = mapRacsIdempotencyRejectToHttp(
          outcome.code === "IDEMPOTENCY_ACTOR_MISMATCH" ? "idempotency_actor_mismatch" : "idempotency_payload_mismatch"
        );
        return void send(mapped.status, mapped.code, mapped.message);
      }
      const message = outcome.code === "OPERATION_IN_PROGRESS" ? "相同请求正在处理中，请稍后查询结果。"
        : outcome.code === "OPERATION_NOT_COMMITTED" ? "该 operationId 此前的提交未生效，请使用新的 operationId 重试。"
        : "操作标识冲突，请更换 operationId 重试。";
      return void send(409, outcome.code, message);
    }
    case "not_committed": {
      if (outcome.reason === "OBJECT_VERSION_CHANGED") {
        return void send(409, "OBJECT_TARGET_CHANGED", "目标角色已删除或变化，请保留草稿并读取最新状态。");
      }
      if (outcome.reason === "DEPENDENCIES_CHANGED") {
        return void send(409, "VERSION_CONFLICT", "yaml has been modified by another source, please refresh");
      }
      if (outcome.reason === "INVALID_ROLE_UPDATE_CANDIDATE") {
        return void send(400, "BAD_REQUEST", "invalid role update candidate");
      }
      if (outcome.reason === "FORBIDDEN") {
        return void send(403, "FORBIDDEN", "role update rejected by the commit recheck");
      }
      if (outcome.reason === "JOINT_COMMIT_REJECTED") {
        return void send(409, "JOINT_COMMIT_REJECTED", "首次授予控制面写权限前，请先吊销受影响 Agent 的全部历史凭据，再重新预览并保存。");
      }
      return void send(503, "ACCESS_GUARD_SYNC_UNAVAILABLE", "配置写入暂不可用，请在服务恢复后重试。");
    }
  }
}

/** Replay outcome reported from INSIDE the commit (a concurrent exact retry). */
function walReplayedResponseBody(outcome: { operationId: string; policyRev: number; runtimeAck: boolean }) {
  return {
    ok: true,
    data: {
      status: "committed",
      written: true,
      persisted: true,
      replayed: true,
      runtimeAck: outcome.runtimeAck === true,
      recoveryRequired: false,
      operationId: outcome.operationId,
      policyRev: outcome.policyRev
    }
  };
}

// REQ-0172 (B-1) — preview proof admission at the row-policy write entries.

/**
 * The write-attempt identity a proof binds on its FIRST claim: the RACS
 * operation ID + the RACS business request digest — exactly what the
 * recorded-receipt replay keys on. Legacy entry points bind `null` / `null`
 * (single-use). Proof bytes never reach `rolesAgentRequestDigest`: that
 * digest covers baseObjectVersion + previewToken + normalized patch only.
 */
function rowPolicyProofAttemptIdentity(fields: Record<string, unknown>): {
  operationId: string | null;
  requestDigest: string | null;
} {
  try {
    const mode = resolveAccessWriteVersionMode(fields);
    const racs = resolveRolesAgentRacsOperation(mode, (fields as { operationId?: string }).operationId);
    if (racs.kind === "racs") {
      return { operationId: racs.operationId, requestDigest: rolesAgentRequestDigest(fields) };
    }
  } catch {
    // Mixed / invalid protocol fields are rejected by the EXISTING path
    // afterwards; binding the legacy identity is fail-closed-correct here.
  }
  return { operationId: null, requestDigest: null };
}

/**
 * Terminal classification for settling a claimed proof: committed consumes;
 * rolled_back is PROVEN not-committed (same operation ID + identical request
 * may retry); everything else is uncertain and consumes.
 */
function rowPolicyProofTerminalFor(writeResult: AccessConfigWriteResult): PreviewProofTerminal {
  if (writeResult.status === "committed") return "committed";
  if (writeResult.status === "rolled_back") return "confirmed_not_committed";
  return "uncertain";
}

/**
 * REQ-0172 B-2 — honest permission carrier from lock-internal baseline.
 *
 * Prefers a caller-supplied WAL confirmed revision when every field proves;
 * otherwise builds the compat CAS / content / roles·agents / template /
 * enabled-tables / tool-classification binding from access.yaml + committed
 * ACL prep (or a live enabled-tables digest). Incomplete → null (strict
 * recompute). Never invents CAS, revs, or digests.
 */
async function permissionBindingFromLockInternalBaseline(
  projectRoot: string,
  walBaseline?: LockInternalPermissionBaseline | null
): Promise<PermissionAuthorityBinding | null> {
  if (walBaseline?.carrier === "wal") {
    const wal = buildPermissionAuthorityBindingFromLockBaseline(walBaseline);
    if (wal) return wal;
  }
  try {
    const access = await readAccessYaml(projectRoot);
    const accessContentDigest = computeAccessConfigDigest(
      access.config as Parameters<typeof computeAccessConfigDigest>[0]
    );
    const prepared = captureCommittedAclPreparation();
    const enabledTablesDigest =
      prepared?.enabledTablesDigest && prepared.enabledTablesDigest.trim()
        ? prepared.enabledTablesDigest
        : computeEnabledTablesDigest(await loadEnabledTablesByConnection());
    const toolClassificationVersion =
      prepared?.formatVersion && prepared.formatVersion.trim()
        ? prepared.formatVersion
        : TOOL_CLASSIFICATION_VERSION;
    const templates = (access.config as YamlAccessConfig & { row_policy_templates?: unknown })
      .row_policy_templates;
    return buildPermissionAuthorityBindingFromLockBaseline({
      carrier: "compat",
      accessCasVersion: access.version,
      accessContentDigest,
      rolesAgentsDigest: digestRolesAgentsAuthorityInputs({
        roles: access.config.roles,
        users: access.config.users
      }),
      templateDigest: digestTemplateAuthorityInput(templates),
      enabledTablesDigest,
      toolClassificationVersion
    });
  } catch {
    return null;
  }
}

/**
 * REQ-0172 B-2 — fence-fresh composite for save-path confirmExactCurrentProof.
 *
 * Inside `runRolesAgentPublishWindow` publish + connection fences answer
 * `managed`. Content immutability still defaults to `not_managed` until a
 * protected fixture or content-fence producer answers `managed` — ALS locks
 * alone never invent an immutable generation. Unmanaged / incomplete evidence
 * yields an unavailable composite → verify stays on strict_recompute.
 * Permission is built from lock-internal baseline (compat CAS/version or WAL).
 */
async function authorityCompositeForRowPolicySave(
  projectRoot: string,
  confirmation: unknown,
  wal?: { port: WalRoleRoutePort; snapshot: WalRoleRouteSnapshot }
): Promise<AuthoritativeCompositeVerdict> {
  const parsed = parseRowPolicyConfirmation(confirmation);
  // A missing WAL proof must NEVER fall back to the unrelated access.yaml.
  const permission = wal
    ? await wal.port.readPermissionAuthority?.(wal.snapshot).catch(() => null) ?? null
    : await permissionBindingFromLockInternalBaseline(projectRoot);
  const evidence = await resolveRowPolicyAuthorityEvidence({
    projectRoot,
    connectionIds: connectionIdsFromRowPolicyConfirmation(parsed),
    permission
  });
  return evidence.composite;
}

/**
 * REQ-0171 T09 — 隔离 split-WAL 测试剖面的唯一写口：既有正式 Role 的
 * description-only PATCH。真正的写入链全部由 `SplitWalRoleWritePort`
 * 承载（唯一控制写者 → SQLite 短事务 → 精确 WAL 回执 → KTX/ACL 准备 → 私有
 * UDS 激活回执 → policyRev receipt）；本函数只做请求面校验、既有 admin
 * 认证／发布窗口辅助与结果映射。patch 面上除 `description` 外的任何字段、
 * 以及本剖面不支持的其他变更，都在此被拒绝。
 */
async function handleSplitWalRoleDescriptionPatch(
  port: SplitWalRoleWritePort,
  roleId: string,
  bodyValue: unknown,
  request: FastifyRequest,
  reply: FastifyReply
): Promise<unknown> {
  const body: Record<string, unknown> =
    bodyValue && typeof bodyValue === "object" && !Array.isArray(bodyValue) ? bodyValue as Record<string, unknown> : {};
  for (const key of Object.keys(body)) {
    if (key !== "dryRun" && key !== "version" && key !== "operationId" && key !== "patch") {
      return reply.status(400).send({ ok: false, error: { code: "BAD_REQUEST", message: `body.${key} is not editable` } });
    }
  }
  const patchInput = body.patch ?? {};
  if (!patchInput || typeof patchInput !== "object" || Array.isArray(patchInput)) {
    return reply.status(400).send({ ok: false, error: { code: "BAD_REQUEST", message: "patch must be an object" } });
  }
  if (bodyHasOwn(patchInput, "id") || bodyHasOwn(patchInput, "roleId")) {
    return reply.status(400).send({ ok: false, error: { code: "BAD_REQUEST", message: "role id cannot be changed" } });
  }
  for (const key of Object.keys(patchInput)) {
    if (key !== "description") {
      return reply.status(400).send({ ok: false, error: { code: "BAD_REQUEST", message: `patch.${key} is not editable` } });
    }
  }
  const patch = patchInput as { description?: unknown };
  if (typeof patch.description !== "string" || patch.description.length > SPLIT_WAL_DESCRIPTION_MAX_LENGTH) {
    return reply.status(400).send({
      ok: false,
      error: { code: "BAD_REQUEST", message: `patch.description must be a string of at most ${SPLIT_WAL_DESCRIPTION_MAX_LENGTH} characters` }
    });
  }
  const description = patch.description;
  const version = body.version;
  if (version !== undefined && typeof version !== "string") {
    return reply.status(400).send({ ok: false, error: { code: "BAD_REQUEST", message: "version must be a string" } });
  }
  let operationId: string | undefined;
  if (body.operationId !== undefined) {
    if (typeof body.operationId !== "string" || !isValidClientOperationId(body.operationId.trim())) {
      return reply.status(400).send({ ok: false, error: { code: "INVALID_OPERATION_ID", message: "operationId 必须是客户端 UUID。" } });
    }
    operationId = body.operationId.trim();
  }
  // 既有 admin 认证辅助：本写口要求 authenticated owner（open 模式视作已满足）。
  if (!(await requireOwnerForOps(request, reply))) return;
  // 本模式的读路径只以验证过的 WAL 快照为准；快照不可用 = 关闭写入。
  const snapshot = await port.readSnapshot();
  if (!snapshot) {
    return reply.status(503).send({
      ok: false,
      error: { code: "ACCESS_GUARD_SYNC_UNAVAILABLE", message: "配置写入暂不可用，请在服务恢复后重试。" }
    });
  }
  const existing = snapshot.config.roles?.[roleId];
  if (!existing?.allow) {
    if (ROLE_TEMPLATES[roleId]) {
      return reply.status(400).send({ ok: false, error: { code: "TEMPLATE_ROLE_READONLY", message: "template roles are read-only" } });
    }
    return reply.status(404).send({ ok: false, error: { code: "ROLE_NOT_FOUND", message: `role '${roleId}' not found` } });
  }
  if (roleCarriesRowPolicy(existing)) {
    return reply.status(400).send({
      ok: false,
      error: { code: "BAD_REQUEST", message: "当前测试剖面仅支持修改无行级策略角色的 description。" }
    });
  }
  const dryRun = body.dryRun !== false;
  if (dryRun) {
    if (typeof version === "string" && version !== snapshot.version) {
      return reply.status(409).send({
        ok: false,
        error: { code: "VERSION_CONFLICT", message: "yaml has been modified by another source, please refresh" }
      });
    }
    const proposedYaml = await stringifyAccessYamlDocument(
      { ...snapshot.config, roles: { ...(snapshot.config.roles ?? {}), [roleId]: { ...existing, description } } }
    );
    return {
      ok: true,
      data: { diff: makeDiff(snapshot.raw, proposedYaml), proposedYaml, version: snapshot.version, policyRev: snapshot.policyRev }
    };
  }
  if (typeof version !== "string" || !version) {
    return reply.status(400).send({ ok: false, error: { code: "BAD_REQUEST", message: "version is required" } });
  }
  const projectRoot = await resolveProjectRoot();
  // 与 legacy 写路径同一个发布窗口辅助：窗口内重验认证与恢复态，落盘与运行时
  // 交接全部串行化后才放行响应。
  return runRolesAgentPublishWindow("role_policy_save", projectRoot, reply, async (deferred) => {
    if (!(await recheckRolesAgentWriteAccess(request, deferred, projectRoot))) return;
    // 窗口内二次 owner 复核（REQ-0171 T09 R2）：等待发布窗口期间 owner 可能已被
    // 降级为 operator——刚才的认证复核已按活态会话重解上下文；任何 claim/SQL
    // 变更都只发生在这之后。
    if (!(await requireOwnerForOps(request, deferred))) return;
    const outcome = await port.commitDescriptionPatch({
      ...(operationId ? { operationId } : {}),
      actor: stableWalOperationActorKey(trustedActorFromRequest(request)),
      roleId,
      description,
      expectedVersion: version
    });
    switch (outcome.kind) {
      case "authority_unavailable":
        return deferred.status(503).send({
          ok: false,
          error: { code: "ACCESS_GUARD_SYNC_UNAVAILABLE", message: "配置写入暂不可用，请在服务恢复后重试。" }
        });
      case "recovery_required":
        return deferred.status(503).send({
          ok: false,
          error: { code: "ACCESS_RECOVERY_REQUIRED", message: "访问控制配置处于待恢复状态，请先完成恢复核验后重试。" }
        });
      case "runtime_confirmation_pending":
        return deferred.status(503).send({
          ok: false,
          error: { code: "RUNTIME_CONFIRMATION_PENDING", message: "上一笔保存结果待确认，请稍后重试。" }
        });
      case "version_conflict":
        return deferred.status(409).send({
          ok: false,
          error: { code: "VERSION_CONFLICT", message: "yaml has been modified by another source, please refresh" }
        });
      case "role_changed":
        return deferred.status(409).send({
          ok: false,
          error: { code: "ROLE_CHANGED", message: "role changed while saving, please refresh" }
        });
      case "slice_refused":
        return deferred.status(400).send({
          ok: false,
          error: { code: "BAD_REQUEST", message: "当前测试剖面仅支持修改无行级策略角色的 description。" }
        });
      case "claim_refused": {
        const message = outcome.code === "OPERATION_IN_PROGRESS" ? "相同请求正在处理中，请稍后查询结果。"
          : outcome.code === "OPERATION_NOT_COMMITTED" ? "该 operationId 此前的提交未生效，请使用新的 operationId 重试。"
          : "操作标识冲突，请更换 operationId 重试。";
        return deferred.status(409).send({ ok: false, error: { code: outcome.code, message } });
      }
      case "not_committed": {
        if (outcome.reason === "OBJECT_VERSION_CHANGED") {
          return deferred.status(409).send({
            ok: false,
            error: { code: "OBJECT_TARGET_CHANGED", message: "目标角色已删除或变化，请保留草稿并读取最新状态。" }
          });
        }
        if (outcome.reason === "DEPENDENCIES_CHANGED") {
          return deferred.status(409).send({
            ok: false,
            error: { code: "VERSION_CONFLICT", message: "yaml has been modified by another source, please refresh" }
          });
        }
        if (outcome.reason === "INVALID_ROLE_UPDATE_CANDIDATE") {
          return deferred.status(400).send({ ok: false, error: { code: "BAD_REQUEST", message: "invalid role update candidate" } });
        }
        if (outcome.reason === "FORBIDDEN") {
          return deferred.status(403).send({ ok: false, error: { code: "FORBIDDEN", message: "role update rejected by the commit recheck" } });
        }
        return deferred.status(503).send({
          ok: false,
          error: { code: "ACCESS_GUARD_SYNC_UNAVAILABLE", message: "配置写入暂不可用，请在服务恢复后重试。" }
        });
      }
      case "replayed": {
        const receipt = outcome.receipt as { runtimeAck?: unknown } | undefined;
        return {
          ok: true,
          data: {
            status: "committed",
            written: true,
            persisted: true,
            replayed: true,
            runtimeAck: receipt?.runtimeAck === true,
            recoveryRequired: false,
            operationId: outcome.operationId,
            policyRev: outcome.policyRev
          }
        };
      }
      case "committed":
        return {
          ok: true,
          data: {
            status: "committed",
            written: true,
            persisted: true,
            runtimeAck: outcome.runtimeAck,
            recoveryRequired: false,
            operationId: outcome.operationId,
            policyRev: outcome.policyRev,
            version: outcome.version,
            roleId,
            role: outcome.role
          }
        };
    }
  }, { mapPublishBusyToAccessWrite: true });
}

/**
 * REQ-0171 T09 full route slice — PATCH /api/admin/roles/:roleId through the
 * WAL route port. Covers BOTH description and binding edits (incl. row
 * policy); the verified WAL projection is the only read of access, the WAL
 * port the only write (no YAML reads, no legacy idempotency/receipt, no
 * materialization writes in this branch).
 */
async function handleWalRolePatch(
  port: WalRoleRoutePort,
  roleId: string,
  bodyValue: unknown,
  request: FastifyRequest,
  reply: FastifyReply
): Promise<unknown> {
  const body: Record<string, unknown> =
    bodyValue && typeof bodyValue === "object" && !Array.isArray(bodyValue) ? bodyValue as Record<string, unknown> : {};
  const projectRoot = await resolveProjectRoot();
  const dryRun = body.dryRun !== false;
  let versionMode;
  try {
    versionMode = resolveAccessWriteVersionMode(body);
  } catch (error) {
    const mapped = mapConcurrentEditError(error);
    if (mapped) {
      return reply.status(mapped.status).send({ ok: false, error: { code: mapped.code, message: mapped.message, ...(mapped.detail ? { detail: mapped.detail } : {}) } });
    }
    throw error;
  }
  // RACS-mode operation identity is validated BEFORE the durable replay check —
  // exactly the order of the legacy replayRecordedRolesAgentWrite path.
  // dryRun 仅取预览，不需要 RACS 操作身份；非 dryRun 的对象模式才解析/拒绝。
  const racsOp: ReturnType<typeof resolveRolesAgentRacsOperation> | undefined = !dryRun && versionMode.mode === "object"
    ? resolveRolesAgentRacsOperation(versionMode, typeof body.operationId === "string" ? body.operationId : undefined)
    : undefined;
  if (racsOp?.kind === "reject") {
    return reply.status(racsOp.status).send({ ok: false, error: { code: racsOp.code, message: racsOp.message } });
  }
  const actorKey = stableWalOperationActorKey(trustedActorFromRequest(request));
  const patchIdentity = rolesAgentRequestDigest(body);
  // Recognize a durable replay BEFORE any uncertain preview proof is consumed.
  if (racsOp?.kind === "racs") {
    if (!(await walReplayGate(port, { operationId: racsOp.operationId, actor: actorKey, requestDigest: patchIdentity }, reply))) return;
  }
  const compileFields = parseCompileRequestFields(body);
  if (compileFields.error) return sendCompileAdminError(reply, compileFields.error);
  if (!dryRun && compileFields.intent && compileFields.confirmation && typeof body.operationId === "string" && respondCompileReplayIfAny(request, reply, body, compileFields, roleId)) return;
  // The verified WAL projection is the ONLY read of access while wired.
  const initialRead = await port.readSnapshot();
  if (walReadRefusal(initialRead, reply, "write")) return;
  const initial = (initialRead as { status: "ok"; snapshot: WalRoleRouteSnapshot }).snapshot;
  if (versionMode.mode === "legacy" && typeof body.version === "string" && body.version && body.version !== initial.version) {
    return reply.status(409).send({ ok: false, error: { code: "VERSION_CONFLICT", message: "yaml has been modified by another source, please refresh" } });
  }
  const existing = initial.config.roles?.[roleId];
  if (!existing || !existing.allow) {
    if (versionMode.mode === "object") {
      return reply.status(409).send({ ok: false, error: { code: "OBJECT_TARGET_CHANGED", message: "目标角色已删除或变化，请保留草稿并读取最新状态。" } });
    }
    if (ROLE_TEMPLATES[roleId]) {
      return reply.status(400).send({ ok: false, error: { code: "TEMPLATE_ROLE_READONLY", message: "template roles are read-only" } });
    }
    return reply.status(404).send({ ok: false, error: { code: "ROLE_NOT_FOUND", message: `role '${roleId}' not found` } });
  }
  if (versionMode.mode === "object") {
    try {
      assertRoleObjectBaseline(initial.config, roleId, versionMode.baseObjectVersion);
    } catch (error) {
      const mapped = mapConcurrentEditError(error);
      if (mapped) {
        return reply.status(mapped.status).send({ ok: false, error: { code: mapped.code, message: mapped.message, ...(mapped.detail ? { detail: mapped.detail } : {}) } });
      }
      throw error;
    }
  }
  const rowPolicyConfirmationRequired =
    roleCarriesRowPolicy(existing) ||
    roleCarriesRowPolicy(
      (body.patch as { allow?: unknown } | undefined)?.allow
        ? ({ allow: (body.patch as { allow?: unknown }).allow } as YamlRole)
        : undefined
    );
  const patch: { description?: unknown; allow?: unknown; permission_model_version?: unknown } = {
    ...((body.patch ?? {}) as Record<string, unknown>)
  };
  if (bodyHasOwn(patch, "id") || bodyHasOwn(patch, "roleId")) {
    return reply.status(400).send({ ok: false, error: { code: "BAD_REQUEST", message: "role id cannot be changed" } });
  }
  if (
    bodyHasOwn(patch, "permission_model_version")
    && existing.permission_model_version !== undefined
    && patch.permission_model_version === existing.permission_model_version
  ) {
    delete patch.permission_model_version;
  }
  for (const key of Object.keys(patch)) {
    if (key !== "description" && key !== "allow") {
      return reply.status(400).send({ ok: false, error: { code: "BAD_REQUEST", message: `patch.${key} is not editable` } });
    }
  }
  const next: YamlRole = {
    ...existing,
    description: patch.description !== undefined
      ? (typeof patch.description === "string" ? patch.description : existing.description)
      : existing.description,
    allow: mergeStoredOpsForPatch(patch.allow, existing.allow)
  };
  // L25-16 / G13 — 旧角色或改完后的角色带 allow.ops，都必须是 owner。
  if (roleCarriesOpsGrant(existing) || roleCarriesOpsGrant(next)) {
    if (!(await requireOwnerForOps(request, reply, "仅所有者可修改带控制面授权（allow.ops）的角色"))) return;
  }
  // REQ-0170 SC-06 — 全启用表／等价宽包变更：Ops 可预览，提交须 owner。
  if (!(await requireOwnerForAllEnabledWidePackageIfNeeded(request, reply, {
    dryRun, roleId, role: next, sourceRoleId: roleId, sourceRole: existing
  }))) return;
  const runPreflight = async () => {
    const preWindowCatalog = await resolveCatalogReuseForRolePatch(existing, next);
    const preWindowReuse = { ...preWindowCatalog.reuse, accessConfig: initial.config };
    const validated = await resolveRoleForWrite(roleId, next, { allowTemplateId: true, reuse: preWindowReuse });
    if (!validated.ok) {
      return { kind: "validated_error" as const, validated };
    }
    const newConfig = mergeConfigWithRole(initial.config, roleId, validated.value);
    const templateDiagnostics = roleTemplateDiagnostics(newConfig);
    if (templateDiagnostics.blocking) {
      return { kind: "template_error" as const, blocking: templateDiagnostics.blocking };
    }
    const proposedYaml = await stringifyAccessYamlDocument(newConfig);
    const diff = makeDiff(initial.raw, proposedYaml);
    const gateInput = await buildRoleGateInput({
      targetKind: "role",
      targetId: roleId,
      oldRole: existing,
      newRole: validated.value,
      reuse: preWindowReuse
    });
    const gate = evaluateAccessGovernanceGate(gateInput);
    const compileInputsDigest = versionMode.mode === "object"
      ? await readRolesAgentCompileInputsDigest("role", roleId, newConfig, { role: existing }, preWindowReuse) : "";
    return {
      kind: "ok" as const,
      validated,
      newConfig,
      templateDiagnostics,
      proposedYaml,
      diff,
      gate,
      compileInputsDigest
    };
  };
  let preflightResult: Awaited<ReturnType<typeof runPreflight>>;
  if (!dryRun) {
    const prep = await runPreparationWithBudget({
      budgetMs: preparationWallBudgetMsFromEnv(),
      roleId,
      operationId: racsOp?.kind === "racs" ? racsOp.operationId : undefined,
      fn: () => runPreflight()
    });
    if (!prep.ok) {
      return sendAccessWriteRefusal(reply, prep.refusal);
    }
    preflightResult = prep.value;
  } else {
    preflightResult = await runPreflight();
  }
  if (preflightResult.kind === "validated_error") {
    const { validated } = preflightResult;
    return reply.status(validated.status).send({
      ok: false,
      error: {
        code: validated.code,
        message: validated.message,
        ...(validated.detail ? { detail: validated.detail } : {})
      }
    });
  }
  if (preflightResult.kind === "template_error") {
    return reply.status(400).send({
      ok: false,
      error: { code: preflightResult.blocking.code, message: preflightResult.blocking.message }
    });
  }
  const { validated, newConfig, templateDiagnostics, proposedYaml, diff, gate, compileInputsDigest } = preflightResult;
  const compileBoundChange = detectCompileBoundChange(existing, validated.value);
  if (!compileFields.intent && compileBoundChange.required) {
    return sendCompileAdminError(reply, {
      ok: false,
      status: 400,
      code: "COMPILE_INTENT_REQUIRED",
      message: "修改 SQL 编译绑定来源、行策略或工具时必须携带 compileIntent 并先完成预览确认。"
    });
  }
  if (!dryRun && compileFields.intent) {
    if (!compileFields.confirmation) {
      return sendCompileAdminError(reply, {
        ok: false,
        status: 400,
        code: "COMPILE_CONFIRMATION_REQUIRED",
        message: "提交 SQL 编译授权变更前必须携带 compileConfirmation 确认披露内容。"
      });
    }
    if (typeof body.operationId !== "string" || !isValidClientOperationId(body.operationId.trim())) {
      return sendCompileAdminError(reply, {
        ok: false,
        status: 400,
        code: "COMPILE_CONFIRMATION_INVALID",
        message: "operationId 必须是客户端 UUID。"
      });
    }
  }
  const racsPreviewArgs = versionMode.mode === "object"
    ? {
        kind: "role" as const,
        objectId: roleId,
        baseObjectVersion: versionMode.baseObjectVersion,
        config: newConfig,
        patch: body.patch ?? {},
        compileInputsDigest,
        actor: trustedActorFromRequest(request),
        gate
      }
    : undefined;
  const racsPreview = racsPreviewArgs ? computeRoleAgentPreviewBinding(racsPreviewArgs) : undefined;
  if (dryRun) {
    let compilePreviewData: Record<string, unknown> = {};
    if (compileFields.intent) {
      const permission = await checkCompileAdminPermission({
        request,
        projectRoot,
        method: "PATCH",
        routeTemplate: "/api/admin/roles/:roleId",
        sources: compileFields.intent.sources
      });
      if (!permission.ok) return sendCompileAdminError(reply, permission.error);
      const compiled = await buildCompilePreview({
        projectRoot,
        roleId,
        candidateRole: validated.value,
        existingRole: existing,
        config: initial.config,
        intent: compileFields.intent,
        baseObjectVersion: compileBaseObjectVersionFor(roleId, existing),
        actorKey: actorKeyFromRequest(request),
        existingDisclosure: existing.compileDisclosure
      });
      if (!compiled.ok) return sendCompileAdminError(reply, compiled.error);
      compilePreviewData = {
        previewToken: compiled.result.previewToken,
        baseObjectVersion: compiled.result.baseObjectVersion,
        compileInputsDigest: compiled.result.compileInputsDigest,
        expiresAt: compiled.result.expiresAt,
        compilePreview: compiled.result.compilePreview
      };
    }
    return {
      ok: true,
      data: {
        diff,
        proposedYaml,
        version: initial.version,
        gate,
        migration: validated.migration,
        templateWarnings: templateDiagnostics.warnings,
        ...(validated.rowPolicyDiagnostics ? { rowPolicyDiagnostics: validated.rowPolicyDiagnostics } : {}),
        ...(versionMode.mode === "object"
          ? {
              baseObjectVersion: serializeBaseObjectVersion(versionMode.baseObjectVersion),
              previewToken: racsPreview!.previewToken,
              compileInputsDigest
            }
          : {}),
        ...compilePreviewData
      }
    };
  }
  if (gate.decision === "block") {
    await writeGateTrace(gate, undefined, undefined, defaultActor(request));
    return reply.status(409).send({
      ok: false,
      error: {
        code: "GOVERNANCE_GATE_BLOCKED",
        message: "Access Governance Gate blocked this role patch",
        detail: { gate }
      }
    });
  }
  if (gate.decision === "override_required") {
    const override = evaluateGovernanceOverride(body.override as AccessGovernanceOverrideRequest | undefined, gate);
    if (!override.ok) {
      await writeGateTrace(gate, override, body.override as AccessGovernanceOverrideRequest | undefined, defaultActor(request));
      return reply.status(409).send({
        ok: false,
        error: {
          code: "GOVERNANCE_GATE_OVERRIDE_REQUIRED",
          message: `Override required: ${override.reason ?? "missing override fields"}`,
          detail: { gate, override }
        }
      });
    }
    await writeGateTrace(gate, override, body.override as AccessGovernanceOverrideRequest | undefined, defaultActor(request));
  } else {
    await writeGateTrace(gate, undefined, undefined, defaultActor(request));
  }
  // 与 legacy 写路径同一个共享发布窗口的写侧：窗口内重验认证与恢复态，
  // 读写全部串行化，候选从窗口内的「新鲜」WAL 快照重建。
  return runRolesAgentPublishWindow("role_policy_save", projectRoot, reply, async (deferred, publishWindow) => {
    if (!(await recheckRolesAgentWriteAccess(request, deferred, projectRoot))) return;
    /** REQ-0172 (B-1): settled exactly once; undefined when no proof rode the confirmation. */
    let settleRowPolicyProof: ((terminal: PreviewProofTerminal) => void) | undefined;
    let claimedAuthorityProof: string | null | undefined;
    const freshRead = await port.readSnapshot();
    if (walReadRefusal(freshRead, deferred, "write")) return;
    const fresh = (freshRead as { status: "ok"; snapshot: WalRoleRouteSnapshot }).snapshot;
    if (versionMode.mode === "legacy" && typeof body.version === "string" && body.version && body.version !== fresh.version) {
      return deferred.status(409).send({
        ok: false,
        error: { code: "VERSION_CONFLICT", message: "yaml has been modified by another source, please refresh" }
      });
    }
    if (versionMode.mode === "object") {
      try {
        assertRoleObjectBaseline(fresh.config, roleId, versionMode.baseObjectVersion);
      } catch (error) {
        const mapped = mapConcurrentEditError(error);
        if (mapped) {
          return deferred.status(mapped.status).send({
            ok: false,
            error: { code: mapped.code, message: mapped.message, ...(mapped.detail ? { detail: mapped.detail } : {}) }
          });
        }
        throw error;
      }
    }
    const freshExisting = fresh.config.roles?.[roleId];
    if (!freshExisting || !freshExisting.allow) {
      return deferred.status(409).send({
        ok: false,
        error: { code: "ROLE_CHANGED", message: "role changed while saving, please refresh" }
      });
    }
    const freshNext: YamlRole = {
      ...freshExisting,
      description: patch.description !== undefined
        ? (typeof patch.description === "string" ? patch.description : freshExisting.description)
        : freshExisting.description,
      allow: mergeStoredOpsForPatch(patch.allow, freshExisting.allow)
    };
    const savePhaseStart = performance.now();
    const freshRowPolicyConfirmationRequired = roleCarriesRowPolicy(freshExisting) || roleCarriesRowPolicy(freshNext);
    const windowCatalog = await resolveCatalogReuseForRolePatch(
      freshExisting, freshNext, freshRowPolicyConfirmationRequired ? fresh.config : undefined
    );
    const windowReuse = { ...windowCatalog.reuse, accessConfig: fresh.config };
    const phaseWindow = createRowPolicyPreviewWindow(windowReuse);
    try {
    const freshValidated = await resolveRoleForWrite(roleId, freshNext, {
      allowTemplateId: true, reuse: windowReuse, roleCompileMemo: phaseWindow.roleCompileMemo
    });
    if (!freshValidated.ok) {
      return deferred.status(freshValidated.status).send({
        ok: false,
        error: {
          code: freshValidated.code,
          message: freshValidated.message,
          ...(freshValidated.detail ? { detail: freshValidated.detail } : {})
        }
      });
    }
    if ((roleCarriesOpsGrant(freshExisting) || roleCarriesOpsGrant(freshValidated.value)) &&
        !(await requireOwnerForOps(request, deferred))) return;
    // 2) The preview confirmation (spec §14.2.1). Every rejection happens BEFORE
    //    the durable intent and before any WAL claim: identical posture to the
    //    legacy path.
    {
      const admission = admitRowPolicyPreviewProof(body.rowPolicyConfirmation, {
        operation: "role.patch",
        projectId: projectRoot,
        ...proofActorFields(trustedActorFromRequest(request)),
        target: {
          roleId,
          version: roleObjectVersionForProof(fresh.config, roleId) ?? null
        },
        source: null,
        ...rowPolicyProofAttemptIdentity(body)
      });
      if (admission.kind === "rejected") {
        return deferred.status(409).send({
          ok: false,
          error: {
            code: "ROW_POLICY_PREVIEW_REQUIRED",
            message: describePreviewProofClaimFailure(admission.reason),
            detail: { reason: admission.reason }
          }
        });
      }
      if (admission.kind === "claimed") {
        settleRowPolicyProof = admission.claim.settle;
        claimedAuthorityProof = admission.claim.authorityProof;
      }
    }
    if (freshRowPolicyConfirmationRequired) {
      const verification = await verifyRowPolicyPreviewConfirmation({
        roleId,
        role: stripCompileDisclosureForRowPolicyConfirmation(freshValidated.value),
        confirmation: body.rowPolicyConfirmation,
        baseConfig: fresh.config as never,
        baseAccessVersion: fresh.version,
        window: phaseWindow,
        retention: "compact",
        authorityProof: claimedAuthorityProof,
        authorityComposite: await authorityCompositeForRowPolicySave(projectRoot, body.rowPolicyConfirmation, { port, snapshot: fresh })
      });
      if (!verification.ok) {
        settleRowPolicyProof?.("confirmed_not_committed");
        return deferred.status(409).send({
          ok: false,
          error: {
            code: "ROW_POLICY_PREVIEW_REQUIRED",
            message: verification.message ?? "最终行约束预览确认缺失或已失效",
            detail: { reason: verification.reason, ...(verification.detail ?? {}) }
          }
        });
      }
    }
    const compileCommitResolved = await resolveCompileCommitCandidate({
      request,
      projectRoot,
      roleId,
      method: "PATCH",
      routeTemplate: "/api/admin/roles/:roleId",
      candidateRole: freshValidated.value,
      existingRole: freshExisting,
      config: fresh.config,
      body,
      intent: compileFields.intent,
      confirmation: compileFields.confirmation
    });
    if (!compileCommitResolved.ok) {
      settleRowPolicyProof?.("confirmed_not_committed");
      return sendCompileAdminError(deferred, compileCommitResolved.error);
    }
    const compileCandidate = compileCommitResolved.candidateRole;
    const compileStatus = compileCommitResolved.compileStatus;
    const freshConfigWithRole = mergeConfigWithRole(fresh.config, roleId, compileCandidate);
    const freshGate = evaluateAccessGovernanceGate(await buildRoleGateInput({
      targetKind: "role", targetId: roleId, oldRole: freshExisting, newRole: compileCandidate,
      reuse: windowReuse, roleCompileMemo: phaseWindow.roleCompileMemo
    }));
    const verifyDoneAt = performance.now();
    if (freshGate.decision === "block" || (freshGate.decision === "override_required"
        && !evaluateGovernanceOverride(body.override as AccessGovernanceOverrideRequest | undefined, freshGate).ok)) {
      settleRowPolicyProof?.("confirmed_not_committed");
      return deferred.status(409).send({
        ok: false,
        error: { code: "GOVERNANCE_GATE_BLOCKED", message: "当前权限影响已变化，请重新预览并确认。", detail: { gate: freshGate } }
      });
    }
    // The sole writer checks first-grant revocations over the current WAL rows.
    if (versionMode.mode === "object") {
      try {
        const freshCompileInputsDigest = await readRolesAgentCompileInputsDigest(
          "role", roleId, freshConfigWithRole, { role: freshExisting },
          { ...windowReuse, roleCompileMemo: phaseWindow.roleCompileMemo }
        );
        const freshBinding = computeRoleAgentPreviewBinding({
          kind: "role",
          objectId: roleId,
          baseObjectVersion: versionMode.baseObjectVersion,
          config: freshConfigWithRole,
          patch: body.patch ?? {},
          compileInputsDigest: freshCompileInputsDigest,
          actor: trustedActorFromRequest(request),
          gate: freshGate
        });
        assertPreviewTokenMatches(typeof body.previewToken === "string" ? body.previewToken : undefined, freshBinding.previewEffectDigest);
      } catch (error) {
        const mapped = mapConcurrentEditError(error);
        if (mapped) {
          settleRowPolicyProof?.("confirmed_not_committed");
          return deferred.status(mapped.status).send({
            ok: false,
            error: { code: mapped.code, message: mapped.message, ...(mapped.detail ? { detail: mapped.detail } : {}) }
          });
        }
        throw error;
      }
    }
    // REQ-0172 H-01 — all locked verification / gate / RACS compile consumers
    // have finished; release parsed manifests and field Sets BEFORE WAL commit
    // and runtime reload (counts remain readable).
    phaseWindow.dispose();
    const operationId = racsOp?.kind === "racs" ? racsOp.operationId : walOperationIdOrReject(body, deferred);
    if (!operationId) return;
    const freshAttribution = buildRowPolicyAuditAttribution(
      roleId,
      freshExisting,
      compileCandidate,
      fresh.config,
      operationId
    );
    stampWikiInitialReaders(compileCandidate, request, freshExisting);
    const candidate = await walCandidateAccessDigest(freshConfigWithRole);
    const command: WalRoleRouteWriteCommand = {
      kind: "patch",
      roleId,
      actor: actorKey,
      actorIsOwner: trustedActorFromRequest(request).role === "owner",
      operationId,
      requestDigest: patchIdentity,
      expectedVersion: fresh.version,
      expectedPolicyRev: fresh.policyRev,
      expectedDeps: fresh.deps,
      candidateConfig: freshConfigWithRole,
      candidateAccessDigest: candidate.digest,
      changedRole: compileCandidate,
      previousRole: freshExisting,
      changedAgentIds: walChangedAgentIds(fresh.config, roleId)
    };
    const commitDoneBase = performance.now();
    const outcome = await port.commitRoleWrite(command);
    settleRowPolicyProof?.(walProofTerminalFor(outcome));
    const commitDoneAt = performance.now();
    if (outcome.kind === "replayed") {
      return deferred.send(walReplayedResponseBody(outcome));
    }
    if (outcome.kind !== "committed") {
      return walRefusalOutcomeReply(outcome, deferred);
    }
    recordCausalDiagnostic({
      kind: "role_save",
      faultDomain: "role_save",
      projectRoot,
      roleId,
      requestId: request.id,
      operationId,
      origin: "admin_roles_patch",
      outcome: outcome.runtimeAck ? "committed" : "unconfirmed",
      timingsMs: {
        // verifyMs / compileMs retain their legacy partial-phase meanings.
        // The full precommit fence interval also includes actor / baseline
        // checks and the RACS verification performed after verifyDoneAt.
        lockedVerifyMs: publishWindow.firstDurableAtMs === undefined ? undefined : publishWindow.firstDurableAtMs - publishWindow.enteredAtMs,
        lockedRouteVerifyMs: commitDoneBase - publishWindow.enteredAtMs,
        publishWaitMs: publishWindow.waitMs,
        lockedTotalMs: commitDoneAt - publishWindow.enteredAtMs,
        verifyMs: verifyDoneAt - savePhaseStart,
        compileMs: commitDoneBase - verifyDoneAt,
        commitMs: commitDoneAt - commitDoneBase,
        totalMs: commitDoneAt - savePhaseStart,
        eventLoopP99Ms: eventLoopDelaySnapshot().p99Ms
      },
      evidence: {
        lockedVerifyBoundary: publishWindow.firstDurableBoundary ?? "unobserved",
        lockedVerifyStartedAtMs: publishWindow.enteredAtMs,
        lockedVerifyEndedAtMs: publishWindow.firstDurableAtMs,
        toolOnly: windowCatalog.toolOnly,
        reusedCommittedCatalog: windowCatalog.reusedCommittedCatalog,
        policyRuntimeAck: outcome.runtimeAck
      }
    });
    const walPatchResponse = {
      ok: true,
      data: {
        status: "committed",
        written: true,
        persisted: true,
        runtimeAck: outcome.runtimeAck === true,
        recoveryRequired: false,
        version: outcome.version,
        policyRev: outcome.policyRev,
        policyVersion: outcome.version,
        policyRuntimeAck: outcome.runtimeAck === true,
        rowPolicy: freshAttribution,
        gate,
        templateWarnings: templateDiagnostics.warnings,
        operationId,
        ...(freshValidated.rowPolicyDiagnostics ? { rowPolicyDiagnostics: freshValidated.rowPolicyDiagnostics } : {}),
        ...(compileStatus ? { compileStatus } : {}),
        ...(versionMode.mode === "object"
          ? {
              baseObjectVersion: serializeBaseObjectVersion(
                computeRoleBaseObjectVersion(roleId, compileCandidate)
              )
            }
          : {})
      }
    };
    recordCompileReplyReceipt(request, body, compileFields, roleId, walPatchResponse);
    return walPatchResponse;
    } finally {
      phaseWindow.dispose();
    }
  }, { mapPublishBusyToAccessWrite: true });
}

/**
 * REQ-0171 T09 full route slice — RACS dryRun preview keys for create/copy/
 * delete, mirroring prepareRolesAgentMutation's dry-run preview exactly:
 * absence/object baseline assert, preview binding over the SAME config the
 * commit binds, minted previewToken + compileInputsDigest. Throws the
 * concurrent-edit error classes; callers map with mapConcurrentEditError.
 */
async function walRacsPreviewKeys(args: {
  action: "create" | "delete";
  objectId: string;
  config: YamlAccessConfig;
  candidate: YamlAccessConfig;
  fields: Record<string, unknown>;
  gate: AccessGovernanceGateDecision;
  request?: FastifyRequest;
  value?: unknown;
  copySourceId?: string;
}): Promise<Record<string, string>> {
  const { fields } = args;
  if (typeof fields.baseObjectVersion !== "string" || !fields.baseObjectVersion.trim()) return {};
  const baseline = args.action === "create"
    ? baseObjectVersionForAbsence("role", args.objectId)
    : readRoleBaseObjectVersion(args.config, args.objectId);
  if (!baseline) throw new AccessObjectTargetChangedError();
  const mode = resolveAccessWriteVersionMode({ ...fields, baseObjectVersion: fields.baseObjectVersion });
  if (mode.mode !== "object") throw new MixedVersionProtocolError();
  if (args.action === "create") {
    assertRoleCreateAbsenceBaseline(args.config, args.objectId, mode.baseObjectVersion);
  } else {
    assertRoleObjectBaseline(args.config, args.objectId, mode.baseObjectVersion);
  }
  const bindingConfig = args.action === "create" ? args.candidate : args.config;
  const compileInputsDigest = await readRolesAgentCompileInputsDigest("role", args.objectId, bindingConfig);
  const binding = computeRoleAgentPreviewBinding({
    kind: "role",
    objectId: args.objectId,
    baseObjectVersion: mode.baseObjectVersion,
    config: bindingConfig,
    patch: { action: args.action, value: args.value ?? null, copySourceId: args.copySourceId ?? null },
    compileInputsDigest,
    gate: args.gate,
    ...(args.request ? { actor: trustedActorFromRequest(args.request) } : {}),
    absence: args.action === "create",
    ...(args.copySourceId ? { copySourceObjectVersion: readRoleBaseObjectVersion(args.config, args.copySourceId) ?? null } : {})
  });
  return {
    baseObjectVersion: serializeBaseObjectVersion(mode.baseObjectVersion),
    previewToken: binding.previewToken,
    compileInputsDigest
  };
}

/**
 * In-window object-mode proof: baseline assert + preview-token assert over the
 * FRESH bind config (identical semantics to prepareRolesAgentMutation's commit
 * branch). Returns the freshly computed previewEffectDigest on success.
 */
async function walAssertObjectPreview(args: {
  action: "create" | "delete";
  objectId: string;
  config: YamlAccessConfig;
  candidate: YamlAccessConfig;
  fields: Record<string, unknown>;
  gate: AccessGovernanceGateDecision;
  request?: FastifyRequest;
  value?: unknown;
  copySourceId?: string;
}): Promise<string> {
  const baseline = args.action === "create"
    ? baseObjectVersionForAbsence("role", args.objectId)
    : readRoleBaseObjectVersion(args.config, args.objectId);
  if (!baseline) throw new AccessObjectTargetChangedError();
  const mode = resolveAccessWriteVersionMode({ ...args.fields, baseObjectVersion: typeof args.fields.baseObjectVersion === "string" ? args.fields.baseObjectVersion : undefined });
  if (mode.mode !== "object") throw new MixedVersionProtocolError();
  if (args.action === "create") {
    assertRoleCreateAbsenceBaseline(args.config, args.objectId, mode.baseObjectVersion);
  } else {
    assertRoleObjectBaseline(args.config, args.objectId, mode.baseObjectVersion);
  }
  const bindingConfig = args.action === "create" ? args.candidate : args.config;
  const binding = computeRoleAgentPreviewBinding({
    kind: "role",
    objectId: args.objectId,
    baseObjectVersion: mode.baseObjectVersion,
    config: bindingConfig,
    patch: { action: args.action, value: args.value ?? null, copySourceId: args.copySourceId ?? null },
    compileInputsDigest: await readRolesAgentCompileInputsDigest("role", args.objectId, bindingConfig),
    gate: args.gate,
    ...(args.request ? { actor: trustedActorFromRequest(args.request) } : {}),
    absence: args.action === "create",
    ...(args.copySourceId ? { copySourceObjectVersion: readRoleBaseObjectVersion(args.config, args.copySourceId) ?? null } : {})
  });
  assertPreviewTokenMatches(
    typeof args.fields.previewToken === "string" ? args.fields.previewToken : undefined,
    binding.previewEffectDigest
  );
  return binding.previewEffectDigest;
}

/**
 * REQ-0171 T09 full route slice — POST /api/admin/roles through the WAL route
 * port. Same create contract as the legacy entry; reads and writes stay on the
 * verified WAL projection + WAL port.
 */
async function handleWalRoleCreate(
  port: WalRoleRoutePort,
  bodyValue: unknown,
  request: FastifyRequest,
  reply: FastifyReply
): Promise<unknown> {
  const body: Record<string, unknown> =
    bodyValue && typeof bodyValue === "object" && !Array.isArray(bodyValue) ? bodyValue as Record<string, unknown> : {};
  const projectRoot = await resolveProjectRoot();
  const dryRun = body.dryRun !== false;
  const roleId = typeof body.roleId === "string" ? body.roleId : undefined;
  if (!roleId || !roleId.trim()) {
    return reply.status(400).send({ ok: false, error: { code: "BAD_REQUEST", message: "roleId is required" } });
  }
  let versionMode: ReturnType<typeof resolveAccessWriteVersionMode> = { mode: "legacy" };
  if (typeof body.baseObjectVersion === "string" && body.baseObjectVersion.trim().length > 0) {
    try {
      versionMode = resolveAccessWriteVersionMode(body);
    } catch (error) {
      const mapped = mapConcurrentEditError(error);
      if (mapped) {
        return reply.status(mapped.status).send({ ok: false, error: { code: mapped.code, message: mapped.message, ...(mapped.detail ? { detail: mapped.detail } : {}) } });
      }
      throw error;
    }
  }
  const initialRead = await port.readSnapshot();
  if (walReadRefusal(initialRead, reply, "write")) return;
  const initial = (initialRead as { status: "ok"; snapshot: WalRoleRouteSnapshot }).snapshot;
  const validated = await resolveRoleForWrite(roleId, body.role as YamlRole, { allowTemplateId: true, reuse: { accessConfig: initial.config } });
  if (!validated.ok) {
    return reply.status(validated.status).send({
      ok: false,
      error: {
        code: validated.code,
        message: validated.message,
        ...(validated.detail ? { detail: validated.detail } : {})
      }
    });
  }
  const compileFields = parseCompileRequestFields(body);
  if (compileFields.error) return sendCompileAdminError(reply, compileFields.error);
  const compileBoundChange = detectCompileBoundChange(undefined, validated.value);
  if (!compileFields.intent && compileBoundChange.required) {
    return sendCompileAdminError(reply, {
      ok: false,
      status: 400,
      code: "COMPILE_INTENT_REQUIRED",
      message: "新增 SQL 编译授权必须携带 compileIntent 并先完成预览确认。"
    });
  }
  if (!dryRun && compileFields.intent) {
    if (!compileFields.confirmation) {
      return sendCompileAdminError(reply, {
        ok: false,
        status: 400,
        code: "COMPILE_CONFIRMATION_REQUIRED",
        message: "提交 SQL 编译授权变更前必须携带 compileConfirmation 确认披露内容。"
      });
    }
    if (typeof body.operationId !== "string" || !isValidClientOperationId(body.operationId.trim())) {
      return sendCompileAdminError(reply, {
        ok: false,
        status: 400,
        code: "COMPILE_CONFIRMATION_INVALID",
        message: "operationId 必须是客户端 UUID。"
      });
    }
    if (respondCompileReplayIfAny(request, reply, body, compileFields, roleId)) return;
  }
  const actorKey = stableWalOperationActorKey(trustedActorFromRequest(request));
  const createIdentity = rolesAgentRequestDigest({
    ...body,
    patch: { action: "create", value: validated.value, copySourceId: null }
  });
  if (!dryRun && versionMode.mode === "object") {
    const racsOp = resolveRolesAgentRacsOperation(versionMode, typeof body.operationId === "string" ? body.operationId : undefined);
    if (racsOp.kind === "reject") {
      return reply.status(racsOp.status).send({ ok: false, error: { code: racsOp.code, message: racsOp.message } });
    }
    if (racsOp.kind === "racs" && !(await walReplayGate(port, { operationId: racsOp.operationId, actor: actorKey, requestDigest: createIdentity }, reply))) return;
  }
  if (initial.config.roles?.[roleId]) {
    return reply.status(409).send({ ok: false, error: { code: "ROLE_ID_TAKEN", message: `role '${roleId}' already exists` } });
  }
  // L25-16 / G13 — 任何 allow.ops 的创建必须 owner。
  if (roleCarriesOpsGrant(validated.value)) {
    if (!(await requireOwnerForOps(request, reply, "仅所有者可授予控制面授权（allow.ops）"))) return;
  }
  // REQ-0170 SC-06 — 全启用表／等价宽包：Ops 可预览，提交须 owner。
  if (!(await requireOwnerForAllEnabledWidePackageIfNeeded(request, reply, {
    dryRun, roleId, role: validated.value
  }))) return;
  const contextGuard = await guardRoleIdForCreate(roleId, body.acknowledgeContextReferences === true);
  if (contextGuard) {
    return reply.status(contextGuard.status).send({
      ok: false,
      error: { code: contextGuard.code, message: contextGuard.message, ...(contextGuard.detail ? { detail: contextGuard.detail } : {}) }
    });
  }
  const newConfig = mergeConfigWithRole(initial.config, roleId, validated.value);
  const templateDiagnostics = roleTemplateDiagnostics(newConfig);
  if (templateDiagnostics.blocking) {
    return reply.status(400).send({
      ok: false,
      error: { code: templateDiagnostics.blocking.code, message: templateDiagnostics.blocking.message }
    });
  }
  const gateInput = await buildRoleGateInput({
    targetKind: "role",
    targetId: roleId,
    oldRole: undefined,
    newRole: validated.value,
    reuse: { accessConfig: initial.config }
  });
  const gate = evaluateAccessGovernanceGate(gateInput);
  if (dryRun) {
    const proposedYaml = await stringifyAccessYamlDocument(newConfig);
    const diff = makeDiff(initial.raw, proposedYaml);
    let preview: Record<string, string> = {};
    try {
      preview = await walRacsPreviewKeys({
        action: "create", objectId: roleId, config: initial.config, candidate: newConfig,
        fields: body, gate, request, value: validated.value
      });
    } catch (error) {
      const mapped = mapConcurrentEditError(error);
      if (mapped) {
        return reply.status(mapped.status).send({ ok: false, error: { code: mapped.code, message: mapped.message, ...(mapped.detail ? { detail: mapped.detail } : {}) } });
      }
      throw error;
    }
    let compilePreviewData: Record<string, unknown> = {};
    if (compileFields.intent) {
      const permission = await checkCompileAdminPermission({
        request,
        projectRoot,
        method: "POST",
        routeTemplate: "/api/admin/roles",
        sources: compileFields.intent.sources
      });
      if (!permission.ok) return sendCompileAdminError(reply, permission.error);
      const compiled = await buildCompilePreview({
        projectRoot,
        roleId,
        candidateRole: validated.value,
        existingRole: undefined,
        config: initial.config,
        intent: compileFields.intent,
        baseObjectVersion: compileBaseObjectVersionFor(roleId, undefined),
        actorKey: actorKeyFromRequest(request)
      });
      if (!compiled.ok) return sendCompileAdminError(reply, compiled.error);
      compilePreviewData = {
        previewToken: compiled.result.previewToken,
        baseObjectVersion: compiled.result.baseObjectVersion,
        compileInputsDigest: compiled.result.compileInputsDigest,
        expiresAt: compiled.result.expiresAt,
        compilePreview: compiled.result.compilePreview
      };
    }
    return {
      ok: true,
      data: {
        diff,
        proposedYaml,
        gate,
        migration: validated.migration,
        templateWarnings: templateDiagnostics.warnings,
        ...(validated.rowPolicyDiagnostics ? { rowPolicyDiagnostics: validated.rowPolicyDiagnostics } : {}),
        ...preview,
        ...compilePreviewData
      }
    };
  }
  if (gate.decision === "block") {
    await writeGateTrace(gate, undefined, undefined, defaultActor(request));
    return reply.status(409).send({
      ok: false,
      error: {
        code: "GOVERNANCE_GATE_BLOCKED",
        message: "Access Governance Gate blocked this role create",
        detail: { gate }
      }
    });
  }
  if (gate.decision === "override_required") {
    const override = evaluateGovernanceOverride(body.override as AccessGovernanceOverrideRequest | undefined, gate);
    if (!override.ok) {
      await writeGateTrace(gate, override, body.override as AccessGovernanceOverrideRequest | undefined, defaultActor(request));
      return reply.status(409).send({
        ok: false,
        error: {
          code: "GOVERNANCE_GATE_OVERRIDE_REQUIRED",
          message: `Override required: ${override.reason ?? "missing override fields"}`,
          detail: { gate, override }
        }
      });
    }
    await writeGateTrace(gate, override, body.override as AccessGovernanceOverrideRequest | undefined, defaultActor(request));
  } else {
    await writeGateTrace(gate, undefined, undefined, defaultActor(request));
  }
  // ── the create runs INSIDE the shared publish window (spec §14.2.2) ─────
  return runRolesAgentPublishWindow("role_policy_save", projectRoot, reply, async (deferred) => {
    if (!(await recheckRolesAgentWriteAccess(request, deferred, projectRoot))) return;
    let settleRowPolicyProof: ((terminal: PreviewProofTerminal) => void) | undefined;
    let claimedAuthorityProof: string | null | undefined;
    const freshRead = await port.readSnapshot();
    if (walReadRefusal(freshRead, deferred, "write")) return;
    const fresh = (freshRead as { status: "ok"; snapshot: WalRoleRouteSnapshot }).snapshot;
    if (fresh.config.roles?.[roleId]) {
      return deferred.status(409).send({
        ok: false,
        error: { code: "ROLE_ID_TAKEN", message: `role '${roleId}' already exists` }
      });
    }
    if (roleCarriesOpsGrant(validated.value) && !(await requireOwnerForOps(request, deferred))) return;
    {
      const admission = admitRowPolicyPreviewProof(body.rowPolicyConfirmation, {
        operation: "role.create",
        projectId: projectRoot,
        ...proofActorFields(trustedActorFromRequest(request)),
        target: { roleId, version: null },
        source: null,
        ...rowPolicyProofAttemptIdentity({ ...body, patch: { action: "create", value: validated.value, copySourceId: null } })
      });
      if (admission.kind === "rejected") {
        return deferred.status(409).send({
          ok: false,
          error: {
            code: "ROW_POLICY_PREVIEW_REQUIRED",
            message: describePreviewProofClaimFailure(admission.reason),
            detail: { reason: admission.reason }
          }
        });
      }
      if (admission.kind === "claimed") {
        settleRowPolicyProof = admission.claim.settle;
        claimedAuthorityProof = admission.claim.authorityProof;
      }
    }
    if (roleCarriesRowPolicy(validated.value)) {
      const verification = await verifyRowPolicyPreviewConfirmation({
        roleId,
        role: validated.value,
        confirmation: body.rowPolicyConfirmation,
        baseConfig: fresh.config as never,
        baseAccessVersion: fresh.version,
        retention: "compact",
        authorityProof: claimedAuthorityProof,
        authorityComposite: await authorityCompositeForRowPolicySave(projectRoot, body.rowPolicyConfirmation, { port, snapshot: fresh })
      });
      if (!verification.ok) {
        settleRowPolicyProof?.("confirmed_not_committed");
        return deferred.status(409).send({
          ok: false,
          error: {
            code: "ROW_POLICY_PREVIEW_REQUIRED",
            message: verification.message ?? "最终行约束预览确认缺失或已失效",
            detail: { reason: verification.reason, ...(verification.detail ?? {}) }
          }
        });
      }
    }
    const freshGuard = await guardRoleIdForCreate(roleId, body.acknowledgeContextReferences === true);
    if (freshGuard) {
      settleRowPolicyProof?.("confirmed_not_committed");
      return deferred.status(freshGuard.status).send({ ok: false, error: freshGuard });
    }
    const compileCommitResolved = await resolveCompileCommitCandidate({
      request,
      projectRoot,
      roleId,
      method: "POST",
      routeTemplate: "/api/admin/roles",
      candidateRole: validated.value,
      existingRole: undefined,
      config: fresh.config,
      body,
      intent: compileFields.intent,
      confirmation: compileFields.confirmation
    });
    if (!compileCommitResolved.ok) {
      settleRowPolicyProof?.("confirmed_not_committed");
      return sendCompileAdminError(deferred, compileCommitResolved.error);
    }
    const compileCandidate = compileCommitResolved.candidateRole;
    const compileStatus = compileCommitResolved.compileStatus;
    const freshConfigWithRole = mergeConfigWithRole(fresh.config, roleId, compileCandidate);
    const freshGate = evaluateAccessGovernanceGate(await buildRoleGateInput({
      targetKind: "role", targetId: roleId, newRole: compileCandidate, reuse: { accessConfig: fresh.config }
    }));
    if (freshGate.decision === "block" || (freshGate.decision === "override_required"
        && !evaluateGovernanceOverride(body.override as AccessGovernanceOverrideRequest | undefined, freshGate).ok)) {
      settleRowPolicyProof?.("confirmed_not_committed");
      return deferred.status(409).send({
        ok: false,
        error: { code: "GOVERNANCE_GATE_BLOCKED", message: "当前权限影响已变化，请重新预览并确认。" }
      });
    }
    if (versionMode.mode === "object") {
      try {
        await walAssertObjectPreview({
          action: "create", objectId: roleId, config: fresh.config, candidate: freshConfigWithRole,
          fields: body, gate: freshGate, request, value: compileCandidate
        });
      } catch (error) {
        const mapped = mapConcurrentEditError(error);
        if (mapped) {
          settleRowPolicyProof?.("confirmed_not_committed");
          return deferred.status(mapped.status).send({
            ok: false,
            error: { code: mapped.code, message: mapped.message, ...(mapped.detail ? { detail: mapped.detail } : {}) }
          });
        }
        throw error;
      }
    }
    const operationId = versionMode.mode === "object"
      ? (resolveRolesAgentRacsOperation(versionMode, typeof body.operationId === "string" ? body.operationId : undefined) as { operationId: string }).operationId
      : walOperationIdOrReject(body, deferred);
    if (!operationId) return;
    stampWikiInitialReaders(compileCandidate, request);
    const candidate = await walCandidateAccessDigest(freshConfigWithRole);
    const outcome = await port.commitRoleWrite({
      kind: "create",
      roleId,
      actor: actorKey,
      actorIsOwner: trustedActorFromRequest(request).role === "owner",
      operationId,
      requestDigest: createIdentity,
      expectedVersion: fresh.version,
      expectedPolicyRev: fresh.policyRev,
      expectedDeps: fresh.deps,
      candidateConfig: freshConfigWithRole,
      candidateAccessDigest: candidate.digest,
      changedRole: compileCandidate,
      changedAgentIds: walChangedAgentIds(fresh.config, roleId)
    });
    settleRowPolicyProof?.(walProofTerminalFor(outcome));
    if (outcome.kind === "replayed") {
      return deferred.send(walReplayedResponseBody(outcome));
    }
    if (outcome.kind !== "committed") {
      return walRefusalOutcomeReply(outcome, deferred);
    }
    const committedRow: ResolvedRole = { id: roleId, role: compileCandidate, source: "yaml" };
    const summary = buildRoleSummary(freshConfigWithRole, committedRow);
    const preview = await previewRolePermissionsForAdmin(roleId, { role: compileCandidate, config: freshConfigWithRole });
    const walCreateResponse = {
      ok: true,
      data: {
        status: "committed",
        written: true,
        persisted: true,
        runtimeAck: outcome.runtimeAck === true,
        recoveryRequired: false,
        version: outcome.version,
        policyRev: outcome.policyRev,
        policyVersion: outcome.version,
        policyRuntimeAck: outcome.runtimeAck === true,
        rowPolicy: buildRowPolicyAuditAttribution(roleId, undefined, compileCandidate, fresh.config, operationId),
        gate,
        templateWarnings: templateDiagnostics.warnings,
        operationId,
        ...(validated.rowPolicyDiagnostics ? { rowPolicyDiagnostics: validated.rowPolicyDiagnostics } : {}),
        ...(compileStatus ? { compileStatus } : {}),
        role: {
          ...summary,
          sourceCount: preview.ok ? preview.permissions.sources.length : 0,
          sourceNames: sourceNamesFromPreview(preview),
          invalid: !preview.ok,
          warnings: preview.ok ? [] : [preview.reason],
          role: {
            description: compileCandidate.description,
            allow: compileCandidate.allow ?? {}
          },
          effectivePermissions: preview.ok ? effectivePermissionsToPreview(preview.permissions) : undefined
        }
      }
    };
    recordCompileReplyReceipt(request, body, compileFields, roleId, walCreateResponse);
    return walCreateResponse;
  });
}

/**
 * REQ-0171 T09 full route slice — POST /api/admin/roles/:roleId/copy through
 * the WAL route port. The lucy_config copy contract and owner restriction are
 * enforced route-side exactly as before; storage stays on the WAL projection.
 */
async function handleWalRoleCopy(
  port: WalRoleRoutePort,
  sourceRoleId: string,
  bodyValue: unknown,
  request: FastifyRequest,
  reply: FastifyReply
): Promise<unknown> {
  const body: Record<string, unknown> =
    bodyValue && typeof bodyValue === "object" && !Array.isArray(bodyValue) ? bodyValue as Record<string, unknown> : {};
  const projectRoot = await resolveProjectRoot();
  const dryRun = body.dryRun !== false;
  let versionMode: ReturnType<typeof resolveAccessWriteVersionMode> = { mode: "legacy" };
  if (typeof body.baseObjectVersion === "string" && body.baseObjectVersion.trim().length > 0) {
    try {
      versionMode = resolveAccessWriteVersionMode(body);
    } catch (error) {
      const mapped = mapConcurrentEditError(error);
      if (mapped) {
        return reply.status(mapped.status).send({ ok: false, error: { code: mapped.code, message: mapped.message, ...(mapped.detail ? { detail: mapped.detail } : {}) } });
      }
      throw error;
    }
  }
  const initialRead = await port.readSnapshot();
  if (walReadRefusal(initialRead, reply, "write")) return;
  const initial = (initialRead as { status: "ok"; snapshot: WalRoleRouteSnapshot }).snapshot;
  const newRoleId = typeof body.newRoleId === "string" ? body.newRoleId : undefined;
  if (!newRoleId || !newRoleId.trim()) {
    return reply.status(400).send({ ok: false, error: { code: "BAD_REQUEST", message: "newRoleId is required" } });
  }
  const source = findRole(initial.config, sourceRoleId);
  if (!source) {
    return reply.status(404).send({ ok: false, error: { code: "ROLE_NOT_FOUND", message: `role '${sourceRoleId}' not found` } });
  }
  // REQ-0161 §5.3 — 配置运维复制合同入口识别与所有者门禁，同 legacy。
  const isConfigCopy = isTemplateConfigOperatorRoleId(sourceRoleId);
  if (isConfigCopy && !(await requireOwnerForOps(request, reply, "仅所有者可复制配置运维角色（控制面授权）"))) return;
  const description = typeof body.description === "string" ? body.description : undefined;
  const clonedRole: YamlRole = body.role === undefined
    ? {
        description: description ?? source.role.description,
        allow: source.role.allow
      }
    : (body.role as YamlRole);
  // REQ-0377 T3 — copying strips SQL 编译 and its disclosure binding.
  const copyStrip = stripCompileForRoleCopy(clonedRole);
  if (copyStrip.toolsEmpty) {
    return sendCompileAdminError(reply, {
      ok: false,
      status: 400,
      code: "COMPILE_STRIPPED_EMPTY_TOOLS",
      message: "复制时已移除 SQL 编译授权；剥离后工具为空，请先选择至少一个有效工具再保存。"
    });
  }
  const copyNotices = copyStrip.strippedTool || copyStrip.strippedDisclosure ? [COMPILE_COPY_NOTICE] : [];
  const copySourceRole = copyStrip.role;
  // REQ-0170 SC-06 — 复制全启用表／等价宽包：Ops 可预览，提交须 owner。
  if (!(await requireOwnerForAllEnabledWidePackageIfNeeded(request, reply, {
    dryRun,
    roleId: newRoleId,
    role: copySourceRole,
    sourceRoleId,
    sourceRole: source.role
  }))) return;
  let configCopyConnections: ReadonlySet<string> | undefined;
  if (isConfigCopy) {
    try {
      configCopyConnections = new Set((await readConnections(projectRoot)).map((connection) => connection.id));
    } catch {
      return reply.status(503).send({
        ok: false,
        error: { code: "CONNECTIONS_UNAVAILABLE", message: "连接候选读取失败，请稍后重试或到连接概览核对配置。" }
      });
    }
    const pre = validateLucyConfigCopyCandidate(copySourceRole, source.role, configCopyConnections);
    if (!pre.ok) {
      return reply.status(pre.status).send({ ok: false, error: { code: pre.code, message: pre.message } });
    }
  }
  const validated = await resolveRoleForWrite(newRoleId, copySourceRole, { allowTemplateId: true, reuse: { accessConfig: initial.config } });
  if (!validated.ok) {
    return reply.status(validated.status).send({
      ok: false,
      error: {
        code: validated.code,
        message: validated.message,
        ...(validated.detail ? { detail: validated.detail } : {})
      }
    });
  }
  if (isConfigCopy) {
    const verdict = validateLucyConfigCopyCandidate(validated.value, source.role, configCopyConnections!);
    if (!verdict.ok) {
      return reply.status(verdict.status).send({ ok: false, error: { code: verdict.code, message: verdict.message } });
    }
    validated.value = { ...validated.value, allow: { ...validated.value.allow, ops: verdict.ops } };
  }
  const actorKey = stableWalOperationActorKey(trustedActorFromRequest(request));
  const copyIdentity = rolesAgentRequestDigest({
    ...body,
    patch: { action: "create", value: validated.value, copySourceId: sourceRoleId }
  });
  if (!dryRun && versionMode.mode === "object") {
    const racsOp = resolveRolesAgentRacsOperation(versionMode, typeof body.operationId === "string" ? body.operationId : undefined);
    if (racsOp.kind === "reject") {
      return reply.status(racsOp.status).send({ ok: false, error: { code: racsOp.code, message: racsOp.message } });
    }
    if (racsOp.kind === "racs" && !(await walReplayGate(port, { operationId: racsOp.operationId, actor: actorKey, requestDigest: copyIdentity }, reply))) return;
  }
  if (initial.config.roles?.[newRoleId]) {
    return reply.status(409).send({ ok: false, error: { code: "ROLE_ID_TAKEN", message: `role '${newRoleId}' already exists` } });
  }
  const copyGuard = await guardRoleIdForCreate(newRoleId, body.acknowledgeContextReferences === true);
  if (copyGuard) {
    return reply.status(copyGuard.status).send({
      ok: false,
      error: { code: copyGuard.code, message: copyGuard.message, ...(copyGuard.detail ? { detail: copyGuard.detail } : {}) }
    });
  }
  const newConfig = mergeConfigWithRole(initial.config, newRoleId, validated.value);
  const templateDiagnostics = roleTemplateDiagnostics(newConfig);
  if (templateDiagnostics.blocking) {
    return reply.status(400).send({
      ok: false,
      error: { code: templateDiagnostics.blocking.code, message: templateDiagnostics.blocking.message }
    });
  }
  const proposedYaml = await stringifyAccessYamlDocument(newConfig);
  const diff = makeDiff(initial.raw, proposedYaml);
  const gateInput = await buildRoleGateInput({
    targetKind: "role",
    targetId: newRoleId,
    oldRole: source.role,
    newRole: validated.value,
    reuse: { accessConfig: initial.config }
  });
  const gate = evaluateAccessGovernanceGate(gateInput);
  if (dryRun) {
    let preview: Record<string, string> = {};
    try {
      preview = await walRacsPreviewKeys({
        action: "create", objectId: newRoleId, config: initial.config, candidate: newConfig,
        fields: body, gate, request, value: validated.value, copySourceId: sourceRoleId
      });
    } catch (error) {
      const mapped = mapConcurrentEditError(error);
      if (mapped) {
        return reply.status(mapped.status).send({ ok: false, error: { code: mapped.code, message: mapped.message, ...(mapped.detail ? { detail: mapped.detail } : {}) } });
      }
      throw error;
    }
    return {
      ok: true,
      data: {
        diff,
        proposedYaml,
        gate,
        migration: validated.migration,
        templateWarnings: templateDiagnostics.warnings,
        ...(validated.rowPolicyDiagnostics ? { rowPolicyDiagnostics: validated.rowPolicyDiagnostics } : {}),
        ...(copyNotices.length ? { copyNotices } : {}),
        ...preview
      }
    };
  }
  if (gate.decision === "block") {
    await writeGateTrace(gate, undefined, undefined, defaultActor(request));
    return reply.status(409).send({
      ok: false,
      error: {
        code: "GOVERNANCE_GATE_BLOCKED",
        message: "Access Governance Gate blocked this role copy",
        detail: { gate }
      }
    });
  }
  if (gate.decision === "override_required") {
    const override = evaluateGovernanceOverride(body.override as AccessGovernanceOverrideRequest | undefined, gate);
    if (!override.ok) {
      await writeGateTrace(gate, override, body.override as AccessGovernanceOverrideRequest | undefined, defaultActor(request));
      return reply.status(409).send({
        ok: false,
        error: {
          code: "GOVERNANCE_GATE_OVERRIDE_REQUIRED",
          message: `Override required: ${override.reason ?? "missing override fields"}`,
          detail: { gate, override }
        }
      });
    }
    await writeGateTrace(gate, override, body.override as AccessGovernanceOverrideRequest | undefined, defaultActor(request));
  } else {
    await writeGateTrace(gate, undefined, undefined, defaultActor(request));
  }
  // ── the copy runs INSIDE the shared publish window (spec §14.2.2) ────────
  return runRolesAgentPublishWindow("role_policy_save", projectRoot, reply, async (deferred) => {
    if (!(await recheckRolesAgentWriteAccess(request, deferred, projectRoot))) return;
    let settleRowPolicyProof: ((terminal: PreviewProofTerminal) => void) | undefined;
    let claimedAuthorityProof: string | null | undefined;
    const freshRead = await port.readSnapshot();
    if (walReadRefusal(freshRead, deferred, "write")) return;
    const fresh = (freshRead as { status: "ok"; snapshot: WalRoleRouteSnapshot }).snapshot;
    if (fresh.config.roles?.[newRoleId]) {
      return deferred.status(409).send({
        ok: false,
        error: { code: "ROLE_ID_TAKEN", message: `role '${newRoleId}' already exists` }
      });
    }
    const freshSource = findRole(fresh.config, sourceRoleId);
    if (!freshSource) {
      return deferred.status(409).send({ ok: false, error: { code: "OBJECT_TARGET_CHANGED", message: "复制源已删除，请重新选择。" } });
    }
    if ((isConfigCopy || roleCarriesOpsGrant(validated.value)) && !(await requireOwnerForOps(request, deferred))) return;
    if (isConfigCopy) {
      const freshConnections = new Set((await readConnections(projectRoot)).map((connection) => connection.id));
      const verdict = validateLucyConfigCopyCandidate(validated.value, freshSource.role, freshConnections);
      if (!verdict.ok) {
        settleRowPolicyProof?.("confirmed_not_committed");
        return deferred.status(409).send({ ok: false, error: { code: "OBJECT_TARGET_CHANGED", message: verdict.message } });
      }
    }
    {
      const admission = admitRowPolicyPreviewProof(body.rowPolicyConfirmation, {
        operation: "role.copy",
        projectId: projectRoot,
        ...proofActorFields(trustedActorFromRequest(request)),
        target: { roleId: newRoleId, version: null },
        source: {
          roleId: sourceRoleId,
          version: roleObjectVersionForProof(fresh.config, sourceRoleId) ?? null
        },
        ...rowPolicyProofAttemptIdentity({ ...body, patch: { action: "create", value: validated.value, copySourceId: sourceRoleId } })
      });
      if (admission.kind === "rejected") {
        return deferred.status(409).send({
          ok: false,
          error: {
            code: "ROW_POLICY_PREVIEW_REQUIRED",
            message: describePreviewProofClaimFailure(admission.reason),
            detail: { reason: admission.reason }
          }
        });
      }
      if (admission.kind === "claimed") {
        settleRowPolicyProof = admission.claim.settle;
        claimedAuthorityProof = admission.claim.authorityProof;
      }
    }
    if (roleCarriesRowPolicy(validated.value)) {
      const verification = await verifyRowPolicyPreviewConfirmation({
        roleId: newRoleId,
        role: validated.value,
        confirmation: body.rowPolicyConfirmation,
        baseConfig: fresh.config as never,
        baseAccessVersion: fresh.version,
        retention: "compact",
        authorityProof: claimedAuthorityProof,
        authorityComposite: await authorityCompositeForRowPolicySave(projectRoot, body.rowPolicyConfirmation, { port, snapshot: fresh })
      });
      if (!verification.ok) {
        settleRowPolicyProof?.("confirmed_not_committed");
        return deferred.status(409).send({
          ok: false,
          error: {
            code: "ROW_POLICY_PREVIEW_REQUIRED",
            message: verification.message ?? "最终行约束预览确认缺失或已失效",
            detail: { reason: verification.reason, ...(verification.detail ?? {}) }
          }
        });
      }
    }
    const freshConfigWithRole = mergeConfigWithRole(fresh.config, newRoleId, validated.value);
    const freshGate = evaluateAccessGovernanceGate(await buildRoleGateInput({
      targetKind: "role", targetId: newRoleId, oldRole: freshSource.role, newRole: validated.value, reuse: { accessConfig: fresh.config }
    }));
    if (freshGate.decision === "block" || (freshGate.decision === "override_required"
        && !evaluateGovernanceOverride(body.override as AccessGovernanceOverrideRequest | undefined, freshGate).ok)) {
      settleRowPolicyProof?.("confirmed_not_committed");
      return deferred.status(409).send({
        ok: false,
        error: { code: "GOVERNANCE_GATE_BLOCKED", message: "当前权限影响已变化，请重新预览并确认。" }
      });
    }
    if (versionMode.mode === "object") {
      try {
        await walAssertObjectPreview({
          action: "create", objectId: newRoleId, config: fresh.config, candidate: freshConfigWithRole,
          fields: body, gate: freshGate, request, value: validated.value, copySourceId: sourceRoleId
        });
      } catch (error) {
        const mapped = mapConcurrentEditError(error);
        if (mapped) {
          settleRowPolicyProof?.("confirmed_not_committed");
          return deferred.status(mapped.status).send({
            ok: false,
            error: { code: mapped.code, message: mapped.message, ...(mapped.detail ? { detail: mapped.detail } : {}) }
          });
        }
        throw error;
      }
    }
    const freshGuard = await guardRoleIdForCreate(newRoleId, body.acknowledgeContextReferences === true);
    if (freshGuard) {
      settleRowPolicyProof?.("confirmed_not_committed");
      return deferred.status(freshGuard.status).send({ ok: false, error: freshGuard });
    }
    const operationId = versionMode.mode === "object"
      ? (resolveRolesAgentRacsOperation(versionMode, typeof body.operationId === "string" ? body.operationId : undefined) as { operationId: string }).operationId
      : walOperationIdOrReject(body, deferred);
    if (!operationId) return;
    stampWikiInitialReaders(validated.value, request);
    const candidate = await walCandidateAccessDigest(freshConfigWithRole);
    const outcome = await port.commitRoleWrite({
      kind: "copy",
      roleId: newRoleId,
      copySourceRoleId: sourceRoleId,
      actor: actorKey,
      actorIsOwner: trustedActorFromRequest(request).role === "owner",
      operationId,
      requestDigest: copyIdentity,
      expectedVersion: fresh.version,
      expectedPolicyRev: fresh.policyRev,
      expectedDeps: fresh.deps,
      candidateConfig: freshConfigWithRole,
      candidateAccessDigest: candidate.digest,
      changedRole: validated.value,
      changedAgentIds: walChangedAgentIds(fresh.config, newRoleId)
    });
    settleRowPolicyProof?.(walProofTerminalFor(outcome));
    if (outcome.kind === "replayed") {
      return deferred.send(walReplayedResponseBody(outcome));
    }
    if (outcome.kind !== "committed") {
      return walRefusalOutcomeReply(outcome, deferred);
    }
    const committedRow: ResolvedRole = { id: newRoleId, role: validated.value, source: "yaml" };
    const summary = buildRoleSummary(freshConfigWithRole, committedRow);
    const preview = await previewRolePermissionsForAdmin(newRoleId, { role: validated.value, config: freshConfigWithRole });
    return {
      ok: true,
      data: {
        status: "committed",
        written: true,
        persisted: true,
        runtimeAck: outcome.runtimeAck === true,
        recoveryRequired: false,
        version: outcome.version,
        policyRev: outcome.policyRev,
        policyVersion: outcome.version,
        policyRuntimeAck: outcome.runtimeAck === true,
        gate,
        templateWarnings: templateDiagnostics.warnings,
        ...(validated.rowPolicyDiagnostics ? { rowPolicyDiagnostics: validated.rowPolicyDiagnostics } : {}),
        ...(copyNotices.length ? { copyNotices } : {}),
        operationId,
        role: {
          ...summary,
          sourceCount: preview.ok ? preview.permissions.sources.length : 0,
          sourceNames: sourceNamesFromPreview(preview),
          invalid: !preview.ok,
          warnings: preview.ok ? [] : [preview.reason],
          role: {
            description: validated.value.description,
            allow: validated.value.allow ?? {}
          },
          effectivePermissions: preview.ok ? effectivePermissionsToPreview(preview.permissions) : undefined
        }
      }
    };
  });
}

/**
 * REQ-0171 T09 full route slice — DELETE /api/admin/roles/:roleId through the
 * WAL route port. Tombstoned id retires BEFORE the WAL commit (Spec §4.3):
 * a failed commit leaves the stricter state (id retired), never a reusable id.
 */
async function handleWalRoleDelete(
  port: WalRoleRoutePort,
  roleId: string,
  bodyValue: unknown,
  request: FastifyRequest,
  reply: FastifyReply
): Promise<unknown> {
  const body: Record<string, unknown> =
    bodyValue && typeof bodyValue === "object" && !Array.isArray(bodyValue) ? bodyValue as Record<string, unknown> : {};
  const projectRoot = await resolveProjectRoot();
  const dryRun = body.dryRun !== false;
  let versionMode: ReturnType<typeof resolveAccessWriteVersionMode> = { mode: "legacy" };
  if (typeof body.baseObjectVersion === "string" && body.baseObjectVersion.trim().length > 0) {
    try {
      versionMode = resolveAccessWriteVersionMode(body);
    } catch (error) {
      const mapped = mapConcurrentEditError(error);
      if (mapped) {
        return reply.status(mapped.status).send({ ok: false, error: { code: mapped.code, message: mapped.message, ...(mapped.detail ? { detail: mapped.detail } : {}) } });
      }
      throw error;
    }
  }
  const actorKey = stableWalOperationActorKey(trustedActorFromRequest(request));
  const deleteIdentity = rolesAgentRequestDigest({
    ...body,
    patch: { action: "delete", value: null, copySourceId: null }
  });
  if (!dryRun && versionMode.mode === "object") {
    const racsOp = resolveRolesAgentRacsOperation(versionMode, typeof body.operationId === "string" ? body.operationId : undefined);
    if (racsOp.kind === "reject") {
      return reply.status(racsOp.status).send({ ok: false, error: { code: racsOp.code, message: racsOp.message } });
    }
    if (racsOp.kind === "racs" && !(await walReplayGate(port, { operationId: racsOp.operationId, actor: actorKey, requestDigest: deleteIdentity }, reply))) return;
  }
  const executeDelete = async (effectiveReply: FastifyReply) => {
    /** REQ-0172 (B-1): settled exactly once; undefined when no proof rode the confirmation. */
    let settleRowPolicyProof: ((terminal: PreviewProofTerminal) => void) | undefined;
    let claimedAuthorityProof: string | null | undefined;
    const read = await port.readSnapshot();
    if (walReadRefusal(read, effectiveReply, "write")) return;
    const snapshot = (read as { status: "ok"; snapshot: WalRoleRouteSnapshot }).snapshot;
    if (typeof body.version === "string" && body.version && body.version !== snapshot.version) {
      return effectiveReply.status(409).send({ ok: false, error: { code: "VERSION_CONFLICT", message: "yaml has been modified by another source, please refresh" } });
    }
    if (!snapshot.config.roles?.[roleId] || !snapshot.config.roles[roleId].allow) {
      if (versionMode.mode === "object") {
        return effectiveReply.status(409).send({ ok: false, error: { code: "OBJECT_TARGET_CHANGED", message: "目标角色已删除或变化，请保留草稿并读取最新状态。" } });
      }
      if (ROLE_TEMPLATES[roleId]) {
        return effectiveReply.status(400).send({ ok: false, error: { code: "TEMPLATE_ROLE_READONLY", message: "template roles are read-only" } });
      }
      return effectiveReply.status(404).send({ ok: false, error: { code: "ROLE_NOT_FOUND", message: `role '${roleId}' not found` } });
    }
    if (isDeleteProtectedRole(roleId)) {
      return effectiveReply.status(403).send({
        ok: false,
        error: {
          code: "PROTECTED_ROLE",
          message: `role '${roleId}' is a protected system role and cannot be deleted`
        }
      });
    }
    const users = usersReferencingRole(snapshot.config, roleId);
    if (users.length > 0) {
      return effectiveReply.status(409).send({
        ok: false,
        error: {
          code: "ROLE_IN_USE",
          message: `role '${roleId}' is used by ${users.length} agent(s)`,
          detail: {
            users: users.map((user) => ({ id: user.id, name: user.name, enabled: user.enabled !== false }))
          }
        }
      });
    }
    const contextRefs = contextReferencesToRole(await listContextInventory(), roleId);
    if (hasContextReferences(contextRefs)) {
      return effectiveReply.status(409).send({
        ok: false,
        error: {
          code: "ROLE_REFERENCED_BY_CONTEXT",
          message: `role '${roleId}' is named by ${contextRefs.skills.length + contextRefs.wiki.length} Wiki/Skill ACL(s); remove them first`,
          detail: contextRefs
        }
      });
    }
    const existingRole = snapshot.config.roles[roleId];
    if (!dryRun && roleCarriesOpsGrant(existingRole) && !(await requireOwnerForOps(request, effectiveReply))) return;
    if (!dryRun && (roleCarriesRowPolicy(existingRole) || hasExplicitPreviewProofField(body.rowPolicyConfirmation))) {
      const admission = admitRowPolicyPreviewProof(body.rowPolicyConfirmation, {
        operation: "role.delete",
        projectId: projectRoot,
        ...proofActorFields(trustedActorFromRequest(request)),
        target: {
          roleId,
          version: roleObjectVersionForProof(snapshot.config, roleId) ?? null
        },
        source: null,
        ...rowPolicyProofAttemptIdentity({ ...body, patch: { action: "delete", value: null, copySourceId: null } })
      });
      if (admission.kind === "rejected") {
        return effectiveReply.status(409).send({
          ok: false,
          error: {
            code: "ROW_POLICY_PREVIEW_REQUIRED",
            message: describePreviewProofClaimFailure(admission.reason),
            detail: { reason: admission.reason }
          }
        });
      }
      if (admission.kind === "claimed") {
        settleRowPolicyProof = admission.claim.settle;
        claimedAuthorityProof = admission.claim.authorityProof;
      }
      if (roleCarriesRowPolicy(existingRole)) {
        const verification = await verifyRowPolicyPreviewConfirmation({
          roleId,
          removeRole: true,
          confirmation: body.rowPolicyConfirmation,
          baseConfig: snapshot.config as never,
          baseAccessVersion: snapshot.version,
          retention: "compact",
          authorityProof: claimedAuthorityProof,
          authorityComposite: await authorityCompositeForRowPolicySave(projectRoot, body.rowPolicyConfirmation, { port, snapshot: snapshot })
        });
        if (!verification.ok) {
          settleRowPolicyProof?.("confirmed_not_committed");
          return effectiveReply.status(409).send({
            ok: false,
            error: {
              code: "ROW_POLICY_PREVIEW_REQUIRED",
              message: verification.message ?? "最终行约束预览确认缺失或已失效",
              detail: { reason: verification.reason, ...(verification.detail ?? {}) }
            }
          });
        }
      }
    }
    const newConfig: YamlAccessConfig = {
      ...snapshot.config,
      roles: Object.fromEntries(
        Object.entries(snapshot.config.roles ?? {}).filter(([id]) => id !== roleId)
      )
    };
    const proposedYaml = await stringifyAccessYamlDocument(newConfig);
    const diff = makeDiff(snapshot.raw, proposedYaml);
    const gateInput = await buildRoleGateInput({
      targetKind: "role",
      targetId: roleId,
      oldRole: existingRole,
      newRole: { description: existingRole.description },
      reuse: { accessConfig: snapshot.config }
    });
    const gate = evaluateAccessGovernanceGate(gateInput);
    if (dryRun) {
      let preview: Record<string, string> = {};
      try {
        preview = await walRacsPreviewKeys({
          action: "delete", objectId: roleId, config: snapshot.config, candidate: newConfig,
          fields: body, gate, request
        });
      } catch (error) {
        const mapped = mapConcurrentEditError(error);
        if (mapped) {
          return effectiveReply.status(mapped.status).send({ ok: false, error: { code: mapped.code, message: mapped.message, ...(mapped.detail ? { detail: mapped.detail } : {}) } });
        }
        throw error;
      }
      return { ok: true, data: { diff, proposedYaml, version: snapshot.version, gate, ...preview } };
    }
    if (gate.decision === "block") {
      await writeGateTrace(gate, undefined, undefined, defaultActor(request));
      settleRowPolicyProof?.("confirmed_not_committed");
      return effectiveReply.status(409).send({
        ok: false,
        error: {
          code: "GOVERNANCE_GATE_BLOCKED",
          message: "Access Governance Gate blocked this role delete",
          detail: { gate }
        }
      });
    }
    if (gate.decision === "override_required") {
      const override = evaluateGovernanceOverride(body.override as AccessGovernanceOverrideRequest | undefined, gate);
      if (!override.ok) {
        await writeGateTrace(gate, override, body.override as AccessGovernanceOverrideRequest | undefined, defaultActor(request));
        settleRowPolicyProof?.("confirmed_not_committed");
        return effectiveReply.status(409).send({
          ok: false,
          error: {
            code: "GOVERNANCE_GATE_OVERRIDE_REQUIRED",
            message: `Override required: ${override.reason ?? "missing override fields"}`,
            detail: { gate, override }
          }
        });
      }
      await writeGateTrace(gate, override, body.override as AccessGovernanceOverrideRequest | undefined, defaultActor(request));
    } else {
      await writeGateTrace(gate, undefined, undefined, defaultActor(request));
    }
    if (versionMode.mode === "object") {
      try {
        await walAssertObjectPreview({
          action: "delete", objectId: roleId, config: snapshot.config, candidate: newConfig,
          fields: body, gate
        });
      } catch (error) {
        const mapped = mapConcurrentEditError(error);
        if (mapped) {
          settleRowPolicyProof?.("confirmed_not_committed");
          return effectiveReply.status(mapped.status).send({
            ok: false,
            error: { code: mapped.code, message: mapped.message, ...(mapped.detail ? { detail: mapped.detail } : {}) }
          });
        }
        throw error;
      }
    }
    // Spec §4.3: retire the id durably BEFORE the WAL commit; a failed commit
    // leaves the stricter state (id retired), never a reusable id.
    const retireStore = await getSecurityStore();
    const retired = retireStore.ok ? retireStore.value.tombstoneRoleId(roleId, "role_deleted") : retireStore;
    if (!retireStore.ok || !retired.ok) {
      settleRowPolicyProof?.("confirmed_not_committed");
      return effectiveReply.status(503).send({
        ok: false,
        error: { code: "SECURITY_STORE_UNAVAILABLE", message: "Role id retirement could not be recorded; the role was not deleted" }
      });
    }
    const operationId = versionMode.mode === "object"
      ? (resolveRolesAgentRacsOperation(versionMode, typeof body.operationId === "string" ? body.operationId : undefined) as { operationId: string }).operationId
      : walOperationIdOrReject(body, effectiveReply);
    if (!operationId) return;
    invalidateCompileForRoleMutation(projectRoot, existingRole, undefined, "role_write");
    const candidate = await walCandidateAccessDigest(newConfig);
    const outcome = await port.commitRoleWrite({
      kind: "delete",
      roleId,
      actor: actorKey,
      actorIsOwner: trustedActorFromRequest(request).role === "owner",
      operationId,
      requestDigest: deleteIdentity,
      expectedVersion: snapshot.version,
      expectedPolicyRev: snapshot.policyRev,
      expectedDeps: snapshot.deps,
      candidateConfig: newConfig,
      candidateAccessDigest: candidate.digest,
      previousRole: existingRole,
      changedAgentIds: []
    });
    settleRowPolicyProof?.(walProofTerminalFor(outcome));
    if (outcome.kind === "replayed") {
      return effectiveReply.send(walReplayedResponseBody(outcome));
    }
    if (outcome.kind !== "committed") {
      return walRefusalOutcomeReply(outcome, effectiveReply);
    }
    return {
      ok: true,
      data: {
        status: "committed",
        written: true,
        persisted: true,
        runtimeAck: outcome.runtimeAck === true,
        recoveryRequired: false,
        version: outcome.version,
        policyRev: outcome.policyRev,
        policyVersion: outcome.version,
        policyRuntimeAck: outcome.runtimeAck === true,
        gate,
        operationId
      }
    };
  };
  return dryRun ? executeDelete(reply) : runRolesAgentPublishWindow("role_policy_save", projectRoot, reply, executeDelete);
}

export type RegisterRoleRoutesOptions = {
  /**
   * REQ-0171 T09 narrow test profile (legacy toggle, unchanged): a
   * description-only PATCH of an existing formal Role through the WAL writer
   * chain plus verified WAL reads on list/detail. When `walRoleRoutes` is ALSO
   * present, this port keeps ownership of PATCH exactly as before.
   */
  splitWalRoleWrite?: SplitWalRoleWritePort;
  /**
   * REQ-0171 T09 full route slice: verified-WAL reads + WAL-port commits for
   * ALL canonical Role flows (list / detail / context-access / draft preview /
   * create / patch / delete / copy). The runtime builder maps this port onto
   * the validated WalAccessWriteService.
   */
  walRoleRoutes?: WalRoleRoutePort;
};

export function registerRoleRoutes(app: FastifyInstance, options?: RegisterRoleRoutesOptions) {
  // Verified WAL read adapter shared by the read routes while either WAL
  // profile is wired (the narrow profile keeps bit-for-bit ownership when it
  // is the only profile present).
  const walVerifiedReader: { readSnapshot(): Promise<{ config: YamlAccessConfig; raw: string; version: string; mtimeMs: number; policyRev: number } | undefined> } | undefined =
    options?.splitWalRoleWrite
      ? options.splitWalRoleWrite
      : options?.walRoleRoutes
        ? {
            async readSnapshot() {
              const read = await options.walRoleRoutes!.readSnapshot();
              return read.status === "ok" ? read.snapshot : undefined;
            }
          }
        : undefined;

  // GET /api/admin/roles — list with usageCount and users
  app.get<{ Querystring: { includeTemplates?: string; page?: string; pageSize?: string; search?: string; table?: string; snapshot?: string } }>("/api/admin/roles", async (request, reply) => withRequestTiming(request, async () => {
    beginGovernanceListRead();
    try {
    const pageParsed = parseAdminListPageQuery(request.query);
    if (!pageParsed.ok) {
      return reply.status(400).send(adminListPageErrorBody(pageParsed));
    }
    const projectRoot = await resolveProjectRoot();
    const includeTemplates = request.query.includeTemplates !== "false";
    const budget = displayBudgetFor(request);
    // REQ-0171 T09 R2 — split-WAL / WAL 路由剖面下的治理列表同样只消费验证
    // 过的 WAL 配置（同一 display 链路直传 raw/version，不回读 legacy
    // access.yaml）；权威不可用时本列表关闭。
    const verifiedAccess = walVerifiedReader ? await walVerifiedReader.readSnapshot() : undefined;
    if (walVerifiedReader && !verifiedAccess) {
      return reply.status(503).send({
        ok: false,
        error: { code: "ACCESS_GUARD_SYNC_UNAVAILABLE", message: "配置读取暂不可用，请在服务恢复后重试。" }
      });
    }
    for (;;) {
      const accessGeneration = generationKey(["P", "C"]);
      const listing = await buildRolesListResponse(
        projectRoot, includeTemplates, budget, pageParsed, request.query.search, request.query.table,
        request.query.snapshot === "1", verifiedAccess
      );
      if ((generationKey(["P", "C"]) === accessGeneration && !hasPendingDisplayWrite(["P", "C"]))
        || await canSendWritePendingSnapshot(budget)) {
        noteGovernanceReadServed();
        return listing;
      }
      if (budget.attemptsLeft <= 0) break;
    }
    throw new DisplaySnapshotBusyError("generation_changed");
    } finally {
      endGovernanceListRead();
    }
  }));

  // GET /api/admin/roles/:roleId — single role detail
  app.get<{ Params: { roleId: string } }>("/api/admin/roles/:roleId", async (request, reply) => {
    const projectRoot = await resolveProjectRoot();
    let accessFile: { config: YamlAccessConfig; version: string; mtimeMs: number } | undefined;
    if (walVerifiedReader) {
      accessFile = await walVerifiedReader.readSnapshot();
    } else {
      accessFile = await readAccessYaml(projectRoot);
    }
    if (!accessFile) {
      return reply.status(503).send({
        ok: false,
        error: { code: "ACCESS_GUARD_SYNC_UNAVAILABLE", message: "配置读取暂不可用，请在服务恢复后重试。" }
      });
    }
    const { config, version, mtimeMs } = accessFile;
    const resolved = findRole(config, request.params.roleId);
    if (!resolved) {
      return reply.status(404).send({ ok: false, error: { code: "ROLE_NOT_FOUND", message: `Role '${request.params.roleId}' not found` } });
    }
    const summary = buildRoleSummary(config, resolved);
    // REQ-0171 T09 R2 — 本模式下字段与权限出自同一份验证过的 WAL 配置；
    // 预览不得回读 legacy access.yaml。legacy 模式仍走既有文件读取。
    const preview = await previewRolePermissionsForAdmin(
      resolved.id,
      {
        ...(resolved.source === "template" ? { role: resolved.role } : {}),
        ...(walVerifiedReader ? { config } : {})
      }
    );
    const sourceNames = sourceNamesFromPreview(preview);
    // REQ-0377 T3 — readback compile status from current definitions/evidence.
    // Raw writable `compileDisclosure` is never returned.
    let compileStatus: Awaited<ReturnType<typeof computeCompileStatusForRole>> = [];
    try {
      compileStatus = await computeCompileStatusForRole({
        projectRoot,
        roleId: resolved.id,
        role: resolved.role,
        config
      });
    } catch {
      const tools = resolved.role.allow?.tools ?? [];
      compileStatus = tools.includes(DATA_QUERY_COMPILE_TOOL) || resolved.role.compileDisclosure
        ? [{
            connectionId: "",
            sourceName: "",
            status: "unavailable",
            recoverableReason: "compile_status_unavailable"
          }]
        : [];
    }
    // REQ-0151 SC-04 — 全量 Skill／Wiki／上下文清单扫描移出关键 GET；
    // 上下文可见范围字段改由第二路径 GET .../context-access 承载。
    return {
      ok: true,
      data: {
        ...summary,
        version,
        sourceCount: preview.ok ? preview.permissions.sources.length : 0,
        sourceNames,
        invalid: !preview.ok,
        warnings: preview.ok ? [] : [preview.reason],
        configUpdatedAt: resolved.source === "yaml" ? new Date(mtimeMs).toISOString() : null,
        role: {
          description: resolved.role.description,
          allow: resolved.role.allow ?? {}
        },
        compileStatus,
        effectivePermissions: preview.ok ? effectivePermissionsToPreview(preview.permissions) : undefined,
        ...(resolved.source === "yaml" && resolved.role.allow
          ? {
              baseObjectVersion: serializeBaseObjectVersion(
                computeRoleBaseObjectVersion(resolved.id, resolved.role)
              )
            }
          : {})
      }
    };
  });

  // GET /api/admin/roles/:roleId/context-access — REQ-0151 第二路径：上下文可见范围。
  // 全量 Skill／Wiki／上下文清单扫描只在此处执行，不阻塞角色关键读路径。
  app.get<{ Params: { roleId: string } }>("/api/admin/roles/:roleId/context-access", async (request, reply) => {
    const projectRoot = await resolveProjectRoot();
    // REQ-0171 T09 full route slice — the second-path read stays on the SAME
    // verified WAL projection; no legacy access.yaml fallback while wired.
    let config: YamlAccessConfig;
    if (options?.walRoleRoutes) {
      const read = await options.walRoleRoutes.readSnapshot();
      if (read.status !== "ok") {
        return reply.status(503).send({
          ok: false,
          error: { code: "ACCESS_GUARD_SYNC_UNAVAILABLE", message: "配置读取暂不可用，请在服务恢复后重试。" }
        });
      }
      config = read.snapshot.config;
    } else {
      ({ config } = await readAccessYaml(projectRoot));
    }
    const resolved = findRole(config, request.params.roleId);
    if (!resolved) {
      return reply.status(404).send({ ok: false, error: { code: "ROLE_NOT_FOUND", message: `Role '${request.params.roleId}' not found` } });
    }
    const roleTools = resolved.role.allow?.tools ?? [];
    // REQ-0151（方案 a）— enrichment 常态走 mtime 检活快照缓存；未命中（外部改盘／写失效）才全量重扫。
    const snapshot = await loadEnrichmentSnapshot();
    const skillAccess = summarizeRoleSkillAccess(resolved.id, roleTools, snapshot.skills);
    const wikiAccess = summarizeRoleWikiAccess(resolved.id, roleTools, snapshot.entries);
    const contextPolicyVersion = computeContextPolicyVersion(snapshot.entries, `${resolved.id}:${[...roleTools].sort().join(",")}`);
    return {
      ok: true,
      data: {
        skillAccess,
        wikiAccess,
        contextPolicyVersion
      }
    };
  });

  // POST /api/admin/roles/_preview — preview without writing
  app.post<{ Body: { roleId?: string; role?: unknown } }>("/api/admin/roles/_preview", async (request, reply) => {
    const { roleId, role } = request.body ?? {};
    if (typeof roleId !== "string" || !roleId.trim()) {
      return reply.status(400).send({ ok: false, error: { code: "BAD_REQUEST", message: "roleId is required" } });
    }
    if (!ROLE_ID_RE.test(roleId)) {
      return reply.status(400).send({ ok: false, error: { code: "INVALID_ROLE_ID", message: "roleId must match ^[A-Za-z0-9_-]{1,64}$" } });
    }
    const previewDisclosureErr = rejectClientCompileDisclosure(role);
    if (previewDisclosureErr) return sendCompileAdminError(reply, previewDisclosureErr);
    const previewDenyTools = (await getAccessConfig().catch(() => null))?.defaults?.deny_tools ?? [];
    const shape = validateRoleShape(role, { denyTools: previewDenyTools });
    if (!shape.ok) {
      return reply.status(400).send({ ok: false, error: { code: "INVALID_ROLE", message: shape.reason } });
    }
    // REQ-0171 T09 full route slice — the draft preview compiles against the
    // verified WAL projection, never a legacy access.yaml read.
    let walConfig: YamlAccessConfig | undefined;
    if (options?.walRoleRoutes) {
      const read = await options.walRoleRoutes.readSnapshot();
      if (read.status !== "ok") {
        return reply.status(503).send({
          ok: false,
          error: { code: "ACCESS_GUARD_SYNC_UNAVAILABLE", message: "配置读取暂不可用，请在服务恢复后重试。" }
        });
      }
      walConfig = read.snapshot.config;
    }
    const resolved = await previewRolePermissionsForAdmin(roleId, { role: shape.value, ...(walConfig ? { config: walConfig } : {}) });
    if (!resolved.ok) {
      return reply.status(400).send({ ok: false, error: { code: "INVALID_ROLE", message: resolved.reason } });
    }
    return {
      ok: true,
      data: {
        effectivePermissions: effectivePermissionsToPreview(resolved.permissions),
        warnings: []
      }
    };
  });

  // POST /api/admin/roles — create role (dryRun-first)
  app.post<{
    Body: {
      dryRun?: boolean;
      baseObjectVersion?: string; previewToken?: string; operationId?: string;
      override?: AccessGovernanceOverrideRequest;
      roleId?: string;
      role?: unknown;
      acknowledgeContextReferences?: boolean;
      /**
       * Spec §14.2.1 — the preview confirmation. Required when the new Role
       * carries a row policy: a create must not be a way around the
       * confirmation the PATCH entry point requires.
       */
      rowPolicyConfirmation?: unknown;
    };
  }>("/api/admin/roles", async (request, reply) => {
    const dryRun = request.body?.dryRun !== false;
    const projectRoot = await resolveProjectRoot();
    // REQ-0377 T3 — clients never submit `compileDisclosure` (server-managed).
    const createDisclosureErr = rejectClientCompileDisclosure(request.body ?? {});
    if (createDisclosureErr) return sendCompileAdminError(reply, createDisclosureErr);
    // REQ-0171 T09 full route slice — WAL 投影上的 create。
    if (options?.walRoleRoutes) {
      return handleWalRoleCreate(options.walRoleRoutes, request.body, request, reply);
    }
    const executeRequest = async (reply: FastifyReply) => {
    const { roleId, role } = request.body ?? {};
    if (typeof roleId !== "string" || !roleId.trim()) {
      return reply.status(400).send({ ok: false, error: { code: "BAD_REQUEST", message: "roleId is required" } });
    }
    const compileFields = parseCompileRequestFields((request.body ?? {}) as Record<string, unknown>);
    if (compileFields.error) return sendCompileAdminError(reply, compileFields.error);
    if (!dryRun && compileFields.intent && !compileFields.confirmation) {
      return sendCompileAdminError(reply, {
        ok: false,
        status: 400,
        code: "COMPILE_CONFIRMATION_REQUIRED",
        message: "提交 SQL 编译授权变更前必须携带 compileConfirmation 确认披露内容。"
      });
    }
    // Read the document once and reuse it for the write validation preview so
    // large access.yaml files are not re-read/re-parsed per preview call.
    const { config, raw } = await readAccessYaml(projectRoot);
    const validated = await resolveRoleForWrite(roleId, role as YamlRole, {
      allowTemplateId: true,
      reuse: { accessConfig: config }
    });
    if (!validated.ok) {
      return reply.status(validated.status).send({
        ok: false,
        error: {
          code: validated.code,
          message: validated.message,
          ...(validated.detail ? { detail: validated.detail } : {})
        }
      });
    }
    const compileBoundChange = detectCompileBoundChange(undefined, validated.value);
    if (!compileFields.intent && compileBoundChange.required) {
      return sendCompileAdminError(reply, {
        ok: false,
        status: 400,
        code: "COMPILE_INTENT_REQUIRED",
        message: "新增 SQL 编译授权必须携带 compileIntent 并先完成预览确认。"
      });
    }
    if (!dryRun && compileFields.intent && respondCompileReplayIfAny(request, reply, (request.body ?? {}) as Record<string, unknown>, compileFields, roleId)) return;
    if (!dryRun && request.body?.baseObjectVersion && await replayRecordedRolesAgentWrite(request, reply,
      resolveAccessWriteVersionMode(request.body), "role", roleId,
      { ...request.body, patch: { action: "create", value: validated.value, copySourceId: null } })) return;
    if (config.roles?.[roleId]) {
      return reply.status(409).send({ ok: false, error: { code: "ROLE_ID_TAKEN", message: `role '${roleId}' already exists` } });
    }
    // L25-16 / G13 — 任何 allow.ops 都是控制面可达范围，创建时必须 owner。
    // 不能只拦 owner-only 工具：W-A 的两个写工具都不是 owner-only。
    if (roleCarriesOpsGrant(validated.value)) {
      if (!(await requireOwnerForOps(request, reply, "仅所有者可授予控制面授权（allow.ops）"))) return;
    }
    // REQ-0170 SC-06 — 全启用表／等价宽包：Ops 可预览，提交须 owner。
    if (!(await requireOwnerForAllEnabledWidePackageIfNeeded(request, reply, {
      dryRun, roleId, role: validated.value
    }))) return;
    const contextGuard = await guardRoleIdForCreate(roleId, request.body?.acknowledgeContextReferences === true);
    if (contextGuard) {
      return reply.status(contextGuard.status).send({
        ok: false,
        error: { code: contextGuard.code, message: contextGuard.message, ...(contextGuard.detail ? { detail: contextGuard.detail } : {}) }
      });
    }
    const newConfig: YamlAccessConfig = {
      ...config,
      roles: {
        ...(config.roles ?? {}),
        [roleId]: validated.value
      }
    };
    // Lucy v0.25 P1-1 §5.1 — a template reference that cannot be resolved must be
    // refused at write time, not at request time. An illegal template DEFINITION
    // that nothing references is only a warning (P2-2).
    const templateDiagnostics = roleTemplateDiagnostics(newConfig);
    if (templateDiagnostics.blocking) {
      return reply.status(400).send({
        ok: false,
        error: { code: templateDiagnostics.blocking.code, message: templateDiagnostics.blocking.message }
      });
    }
    // Access Governance Gate — Tiered Access Governance Gate (P1 / 64).
    const gateInput = await buildRoleGateInput({
      targetKind: "role",
      targetId: roleId,
      oldRole: undefined,
      newRole: validated.value,
      reuse: { accessConfig: config }
    });
    const gate = evaluateAccessGovernanceGate(gateInput);

    if (dryRun) {
      // Dry-run only: the non-dry-run path serializes the fresh candidate once
      // inside the publish window (shared with the persisted write bytes).
      const proposedYaml = await stringifyAccessYamlDocument(newConfig);
      const diff = makeDiff(raw, proposedYaml);
      const protocol = await prepareRolesAgentMutation({ request, reply, kind: "role", objectId: roleId, action: "create", dryRun: true,
        config, candidate: newConfig, gate, fields: request.body ?? {}, value: validated.value });
      let compilePreviewData: Record<string, unknown> = {};
      if (compileFields.intent) {
        const permission = await checkCompileAdminPermission({
          request,
          projectRoot,
          method: "POST",
          routeTemplate: "/api/admin/roles",
          sources: compileFields.intent.sources
        });
        if (!permission.ok) return sendCompileAdminError(reply, permission.error);
        const baseObjectVersion = compileBaseObjectVersionFor(roleId, undefined);
        const built = await buildCompilePreview({
          projectRoot,
          roleId,
          candidateRole: validated.value,
          existingRole: undefined,
          config,
          intent: compileFields.intent,
          baseObjectVersion,
          actorKey: actorKeyFromRequest(request)
        });
        if (!built.ok) return sendCompileAdminError(reply, built.error);
        compilePreviewData = {
          previewToken: built.result.previewToken,
          baseObjectVersion: built.result.baseObjectVersion,
          compileInputsDigest: built.result.compileInputsDigest,
          expiresAt: built.result.expiresAt,
          compilePreview: built.result.compilePreview
        };
      }
      return {
        ok: true,
        data: {
          diff,
          proposedYaml,
          gate,
          migration: validated.migration,
          templateWarnings: templateDiagnostics.warnings,
          ...(validated.rowPolicyDiagnostics ? { rowPolicyDiagnostics: validated.rowPolicyDiagnostics } : {}),
          ...protocol?.preview,
          ...compilePreviewData
        }
      };
    }

    if (gate.decision === "block") {
      await writeGateTrace(gate, undefined, undefined, defaultActor(request));
      return reply.status(409).send({
        ok: false,
        error: {
          code: "GOVERNANCE_GATE_BLOCKED",
          message: "Access Governance Gate blocked this role create",
          detail: { gate }
        }
      });
    }

    if (gate.decision === "override_required") {
      const override = evaluateGovernanceOverride(request.body?.override, gate);
      if (!override.ok) {
        await writeGateTrace(gate, override, request.body?.override, defaultActor(request));
        return reply.status(409).send({
          ok: false,
          error: {
            code: "GOVERNANCE_GATE_OVERRIDE_REQUIRED",
            message: `Override required: ${override.reason ?? "missing override fields"}`,
            detail: { gate, override }
          }
        });
      }
      await writeGateTrace(gate, override, request.body?.override, defaultActor(request));
    } else {
      await writeGateTrace(gate, undefined, undefined, defaultActor(request));
    }

    // Lucy v0.25 (L25-14 §3.4) — R4 attribution for a Role create that already
    // carries a row policy.
    const operationId = `row_policy_update:${roleId}:${randomUUID()}`;
    const rowPolicyAttribution = buildRowPolicyAuditAttribution(
      roleId,
      undefined,
      validated.value,
      config,
      operationId
    );
    // ── the create runs INSIDE the shared publish window (spec §14.2.2) ─────
    return runRolesAgentPublishWindow("role_policy_save", projectRoot, reply, async (reply) => {
      if (!(await recheckRolesAgentWriteAccess(request, reply, projectRoot))) return;
      /** REQ-0172 (B-1): settled exactly once; undefined when no proof rode the confirmation. */
      let settleRowPolicyProof: ((terminal: PreviewProofTerminal) => void) | undefined;
      let claimedAuthorityProof: string | null | undefined;
      // 0) Spec §14.2.2 — the recovery gate comes first: an unresolved recovery
      //    fails the write closed before any candidate is rebuilt.
      const recovery = await accessRecoveryRejection(projectRoot);
      if (recovery) {
        return reply.status(503).send({ ok: false, error: recovery });
      }
      const fresh = await readAccessYamlVersion(projectRoot);
      const freshConfig = await parseAccessYamlDocument(fresh.raw) as YamlAccessConfig;
      if (!freshConfig.users) freshConfig.users = [];
      if (freshConfig.roles?.[roleId]) {
        return reply.status(409).send({
          ok: false,
          error: { code: "ROLE_ID_TAKEN", message: `role '${roleId}' already exists` }
        });
      }

      if (roleCarriesOpsGrant(validated.value) && !(await requireOwnerForOps(request, reply))) return;

      // Spec §14.2.1 — a create that carries a row policy consumes the same
      // confirmation the PATCH entry point requires.
      // REQ-0172 (B-1) — the proof admission runs even when the candidate
      // carries NO row policy: an explicitly present previewProof that is
      // malformed / unknown / bound to another action rejects 409 here —
      // post auth + RACS receipt replay, post fresh CAS decode, and BEFORE
      // any durable intent — never falling through to the legacy path.
      {
        const admission = admitRowPolicyPreviewProof(request.body?.rowPolicyConfirmation, {
          operation: "role.create",
          projectId: projectRoot,
          ...proofActorFields(trustedActorFromRequest(request)),
          target: { roleId, version: null },
          source: null,
          ...rowPolicyProofAttemptIdentity({
            ...request.body,
            patch: { action: "create", value: validated.value, copySourceId: null }
          })
        });
        if (admission.kind === "rejected") {
          return reply.status(409).send({
            ok: false,
            error: {
              code: "ROW_POLICY_PREVIEW_REQUIRED",
              message: describePreviewProofClaimFailure(admission.reason),
              detail: { reason: admission.reason }
            }
          });
        }
        if (admission.kind === "claimed") {
          settleRowPolicyProof = admission.claim.settle;
          claimedAuthorityProof = admission.claim.authorityProof;
        }
      }
      if (roleCarriesRowPolicy(validated.value)) {
        const verification = await verifyRowPolicyPreviewConfirmation({
          roleId,
          role: validated.value,
          confirmation: request.body?.rowPolicyConfirmation,
          baseConfig: freshConfig as never,
          baseAccessVersion: fresh.version,
          retention: "compact",
          authorityProof: claimedAuthorityProof,
          authorityComposite: await authorityCompositeForRowPolicySave(projectRoot, request.body?.rowPolicyConfirmation)
        });
        if (!verification.ok) {
          settleRowPolicyProof?.("confirmed_not_committed");
          return reply.status(409).send({
            ok: false,
            error: {
              code: "ROW_POLICY_PREVIEW_REQUIRED",
              message: verification.message ?? "最终行约束预览确认缺失或已失效",
              detail: { reason: verification.reason, ...(verification.detail ?? {}) }
            }
          });
        }
      }

      const compileCommitResolved = await resolveCompileCommitCandidate({
        request,
        projectRoot,
        roleId,
        method: "POST",
        routeTemplate: "/api/admin/roles",
        candidateRole: validated.value,
        existingRole: undefined,
        config: freshConfig,
        body: (request.body ?? {}) as Record<string, unknown>,
        intent: compileFields.intent,
        confirmation: compileFields.confirmation
      });
      if (!compileCommitResolved.ok) {
        settleRowPolicyProof?.("confirmed_not_committed");
        return sendCompileAdminError(reply, compileCommitResolved.error);
      }
      const compileCandidate = compileCommitResolved.candidateRole;
      const compileStatus = compileCommitResolved.compileStatus;
      const freshConfigWithRole: YamlAccessConfig = {
        ...freshConfig,
        roles: { ...(freshConfig.roles ?? {}), [roleId]: compileCandidate }
      };
      const freshAttribution = buildRowPolicyAuditAttribution(
        roleId,
        undefined,
        compileCandidate,
        freshConfig,
        operationId
      );

      const freshGuard = await guardRoleIdForCreate(roleId, request.body?.acknowledgeContextReferences === true);
      if (freshGuard) {
        settleRowPolicyProof?.("confirmed_not_committed");
        return reply.status(freshGuard.status).send({ ok: false, error: freshGuard });
      }
      const freshGate = evaluateAccessGovernanceGate(await buildRoleGateInput({
        targetKind: "role", targetId: roleId, newRole: compileCandidate,
        reuse: { accessConfig: freshConfig }
      }));
      const protocol = await prepareRolesAgentMutation({ request, reply, kind: "role", objectId: roleId, action: "create", dryRun: false,
        config: freshConfig, candidate: freshConfigWithRole, gate: freshGate, fields: request.body ?? {}, value: compileCandidate });
      if (!protocol) {
        // prepareRolesAgentMutation already REPLIED (gate block / protocol
        // reject / idempotency reject). A replay response is unreachable
        // here: a matching recorded receipt would have consumed this proof.
        settleRowPolicyProof?.("confirmed_not_committed");
        return;
      }
      stampNewWikiRole(freshConfigWithRole, roleId, request, protocol.audit);
      const freshYaml = await stringifyAccessYamlDocument(freshConfigWithRole);
      const freshDiff = makeDiff(fresh.raw, freshYaml);
      const writeResult = await writeAccessYaml(projectRoot, freshConfigWithRole, {
      enabled: true,
      idempotencyKey: protocol.audit.idempotencyKey,
      changeType: freshAttribution ? "row_policy_update" : "role_create",
      operation: freshAttribution ? "row_policy.update" : undefined,
      targetId: roleId,
      oldSummary: {
        roleIds: Object.keys(freshConfig.roles ?? {}),
        ...(freshAttribution
          ? {
              rowPolicy: {
                operationId: freshAttribution.operationId,
                tables: freshAttribution.tables,
                beforeDigest: freshAttribution.beforeDigest,
                affectedAgentCount: freshAttribution.affectedAgentCount
              }
            }
          : {})
      },
      newSummary: {
        ...(protocol.audit.racsReceipt ? { racsReceipt: protocol.audit.racsReceipt } : {}),
        roleIds: Object.keys(freshConfigWithRole.roles ?? {}),
        description: compileCandidate.description,
        ...(freshAttribution
          ? {
              rowPolicy: {
                operationId: freshAttribution.operationId,
                tables: freshAttribution.tables,
                beforeDigest: freshAttribution.beforeDigest,
                afterDigest: freshAttribution.afterDigest,
                affectedAgentCount: freshAttribution.affectedAgentCount
              }
            }
          : {})
      },
      diff: freshDiff,
      ...auditActorFields(trustedActorFromRequest(request)),
      source: "admin_roles_api"
    }, undefined, { content: freshYaml }).catch((error: unknown) => {
      settleRowPolicyProof?.("uncertain");
      throw error;
    });
    settleRowPolicyProof?.(rowPolicyProofTerminalFor(writeResult));

      // A committed write persisted exactly `freshYaml`: read only the raw file
      // version (no second full YAML parse) unless the write did not commit, in
      // which case fall back to the on-disk document as before.
      let detailConfig = freshConfigWithRole;
      let detailVersion: string;
      if (writeResult.status === "committed") {
        detailVersion = (await readAccessYamlVersion(projectRoot)).version;
      } else {
        const detail = await readAccessYaml(projectRoot);
        detailConfig = detail.config;
        detailVersion = detail.version;
      }
      const finalResolved = findRole(detailConfig, roleId);
      if (!finalResolved) {
        return reply.status(500).send({ ok: false, error: { code: "INTERNAL", message: "role was not persisted" } });
      }
      const summary = buildRoleSummary(detailConfig, finalResolved);
      const preview = await previewRolePermissionsForAdmin(roleId, {
        role: finalResolved.role,
        config: detailConfig as never
      });
      const response = accessWriteResponseBody(writeResult, {
        version: detailVersion,
        policyVersion: writeResult.policyVersion,
        policyRuntimeAck: writeResult.policyRuntimeAck,
        auditId: writeResult.auditId,
        rowPolicy: freshAttribution,
        gate,
        templateWarnings: templateDiagnostics.warnings,
        operationId,
        ...(validated.rowPolicyDiagnostics ? { rowPolicyDiagnostics: validated.rowPolicyDiagnostics } : {}),
        ...(compileStatus ? { compileStatus } : {}),
        role: {
          ...summary,
          sourceCount: preview.ok ? preview.permissions.sources.length : 0,
          sourceNames: sourceNamesFromPreview(preview),
          invalid: !preview.ok,
          warnings: preview.ok ? [] : [preview.reason],
          role: {
            description: finalResolved.role.description,
            allow: finalResolved.role.allow ?? {}
          },
          effectivePermissions: preview.ok ? effectivePermissionsToPreview(preview.permissions) : undefined
        }
      });
      if (response.body && (response.body as { ok?: boolean }).ok === true) {
        recordCompileReplyReceipt(request, (request.body ?? {}) as Record<string, unknown>, compileFields, roleId, response.body);
      }
      return reply.status(response.statusCode).send(response.body);
    });
    };
    return runRolesAgentMutationRequest("role_policy_save", projectRoot, request, reply, dryRun, executeRequest);
  });

  // PATCH /api/admin/roles/:roleId — edit yaml role
  app.patch<{
    Params: { roleId: string };
    Body: {
      dryRun?: boolean;
      version?: string;
      baseObjectVersion?: string;
      previewToken?: string;
      operationId?: string;
      compileInputsDigest?: string;
      override?: AccessGovernanceOverrideRequest;
      patch?: { description?: unknown; allow?: unknown; permission_model_version?: unknown };
      /**
       * Spec §14.2.1 — the preview confirmation. Required whenever the Role
       * carries a row-policy surface. The server re-derives every digest inside
       * the publish window; the client is never trusted.
       */
      rowPolicyConfirmation?: unknown;
    };
  }>("/api/admin/roles/:roleId", async (request, reply) => {
    // REQ-0377 T3 — clients never submit `compileDisclosure` (server-managed).
    const patchDisclosureErr = rejectClientCompileDisclosure(request.body ?? {});
    if (patchDisclosureErr) return sendCompileAdminError(reply, patchDisclosureErr);
    // REQ-0171 T09 — 单独显式开关存在时，正式 Role 的 description-only PATCH
    // 走 WAL 唯一写者链；本模块其余变更及 legacy 原路径完全不受影响。
    if (options?.splitWalRoleWrite) {
      return handleSplitWalRoleDescriptionPatch(options.splitWalRoleWrite, request.params.roleId, request.body, request, reply);
    }
    // REQ-0171 T09 full route slice — 全量 Role 路由剖面：PATCH 覆盖
    // description 与绑定（含行级策略）两类编辑，读写在验证过的 WAL 投影上。
    if (options?.walRoleRoutes) {
      return handleWalRolePatch(options.walRoleRoutes, request.params.roleId, request.body, request, reply);
    }
    const dryRun = request.body?.dryRun !== false;
    const projectRoot = await resolveProjectRoot();
    const executeRequest = async (reply: FastifyReply) => {
    const compileFields = parseCompileRequestFields((request.body ?? {}) as Record<string, unknown>);
    if (compileFields.error) return sendCompileAdminError(reply, compileFields.error);
    if (!dryRun && compileFields.intent && respondCompileReplayIfAny(request, reply, (request.body ?? {}) as Record<string, unknown>, compileFields, request.params.roleId)) return;
    let versionMode;
    try {
      versionMode = resolveAccessWriteVersionMode(request.body ?? {});
    } catch (error) {
      const mapped = mapConcurrentEditError(error);
      if (mapped) {
        return reply.status(mapped.status).send({ ok: false, error: { code: mapped.code, message: mapped.message, ...(mapped.detail ? { detail: mapped.detail } : {}) } });
      }
      throw error;
    }
    if (!dryRun && await replayRecordedRolesAgentWrite(request, reply, versionMode, "role", request.params.roleId, request.body ?? {})) return;
    const { raw, version: currentVersion } = await readAccessYamlVersion(projectRoot);
    if (versionMode.mode === "legacy" && request.body?.version && request.body.version !== currentVersion) {
      return reply.status(409).send({ ok: false, error: { code: "VERSION_CONFLICT", message: "yaml has been modified by another source, please refresh" } });
    }
    const config = await parseAccessYamlDocument(raw) as YamlAccessConfig;
    if (!config.users) config.users = [];
    const existing = config.roles?.[request.params.roleId];
    if (!existing || !existing.allow) {
      if (versionMode.mode === "object") return reply.status(409).send({ ok: false, error: { code: "OBJECT_TARGET_CHANGED", message: "目标角色已删除或变化，请保留草稿并读取最新状态。" } });
      // template role is read-only
      if (ROLE_TEMPLATES[request.params.roleId]) {
        return reply.status(400).send({ ok: false, error: { code: "TEMPLATE_ROLE_READONLY", message: "template roles are read-only" } });
      }
      return reply.status(404).send({ ok: false, error: { code: "ROLE_NOT_FOUND", message: `role '${request.params.roleId}' not found` } });
    }
    if (versionMode.mode === "object") {
      try {
        assertRoleObjectBaseline(config, request.params.roleId, versionMode.baseObjectVersion);
      } catch (error) {
        const mapped = mapConcurrentEditError(error);
        if (mapped) {
          return reply.status(mapped.status).send({
            ok: false,
            error: { code: mapped.code, message: mapped.message, ...(mapped.detail ? { detail: mapped.detail } : {}) }
          });
        }
        throw error;
      }
    }
    // The write entry point that can change a row policy consumes the preview
    // confirmation (spec §14.2.1). The confirmation is REQUIRED whenever the
    // Role carries a row-policy surface — before or after the change.
    const rowPolicyConfirmationRequired =
      roleCarriesRowPolicy(existing) ||
      roleCarriesRowPolicy(
        request.body?.patch?.allow
          ? ({ allow: request.body.patch.allow } as YamlRole)
          : undefined
      );
    const patch: { description?: unknown; allow?: unknown; permission_model_version?: unknown } = {
      ...(request.body?.patch ?? {})
    };
    if (bodyHasOwn(patch, "id") || bodyHasOwn(patch, "roleId")) {
      return reply.status(400).send({ ok: false, error: { code: "BAD_REQUEST", message: "role id cannot be changed" } });
    }
    // Echoing the stored field is not an edit. A missing field is not equal to 2
    // (or to the assumed v1), so sending a version still cannot upgrade v1 to v2.
    if (
      bodyHasOwn(patch, "permission_model_version")
      && existing.permission_model_version !== undefined
      && patch.permission_model_version === existing.permission_model_version
    ) {
      delete patch.permission_model_version;
    }
    for (const key of Object.keys(patch)) {
      if (key !== "description" && key !== "allow") {
        return reply.status(400).send({ ok: false, error: { code: "BAD_REQUEST", message: `patch.${key} is not editable` } });
      }
    }
    const next: YamlRole = {
      ...existing,
      description: patch.description !== undefined
        ? (typeof patch.description === "string" ? patch.description : existing.description)
        : existing.description,
      allow: mergeStoredOpsForPatch(patch.allow, existing.allow)
    };
    // L25-16 / G13 — 旧角色或改完后的角色带 allow.ops，都必须是 owner。
    // 检查放在合并之后：只看修改前会漏掉「普通角色被 PATCH 进控制面工具」。
    if (roleCarriesOpsGrant(existing) || roleCarriesOpsGrant(next)) {
      if (!(await requireOwnerForOps(request, reply, "仅所有者可修改带控制面授权（allow.ops）的角色"))) return;
    }
    // REQ-0170 SC-06 — 全启用表／等价宽包变更：Ops 可预览，提交须 owner。
    if (!(await requireOwnerForAllEnabledWidePackageIfNeeded(request, reply, {
      dryRun,
      roleId: request.params.roleId,
      role: next,
      sourceRoleId: request.params.roleId,
      sourceRole: existing
    }))) return;
    const preWindowCatalog = await resolveCatalogReuseForRolePatch(existing, next);
    const validated = await resolveRoleForWrite(request.params.roleId, next, { allowTemplateId: true, reuse: preWindowCatalog.reuse });
    if (!validated.ok) {
      return reply.status(validated.status).send({
        ok: false,
        error: {
          code: validated.code,
          message: validated.message,
          ...(validated.detail ? { detail: validated.detail } : {})
        }
      });
    }
    const compileBoundChange = detectCompileBoundChange(existing, validated.value);
    if (!compileFields.intent && compileBoundChange.required) {
      return sendCompileAdminError(reply, {
        ok: false,
        status: 400,
        code: "COMPILE_INTENT_REQUIRED",
        message: "修改 SQL 编译绑定来源、行策略或工具时必须携带 compileIntent 并先完成预览确认。"
      });
    }
    if (!dryRun && compileFields.intent) {
      if (!compileFields.confirmation) {
        return sendCompileAdminError(reply, {
          ok: false,
          status: 400,
          code: "COMPILE_CONFIRMATION_REQUIRED",
          message: "提交 SQL 编译授权变更前必须携带 compileConfirmation 确认披露内容。"
        });
      }
      const operationIdValue = (request.body as { operationId?: unknown } | undefined)?.operationId;
      if (typeof operationIdValue !== "string" || !isValidClientOperationId(operationIdValue.trim())) {
        return sendCompileAdminError(reply, {
          ok: false,
          status: 400,
          code: "COMPILE_CONFIRMATION_INVALID",
          message: "operationId 必须是客户端 UUID。"
        });
      }
    }
    const newConfig: YamlAccessConfig = {
      ...config,
      roles: { ...(config.roles ?? {}), [request.params.roleId]: validated.value }
    };
    // Lucy v0.25 P1-1 §5.1 — a template reference that cannot be resolved must be
    // refused at write time, not at request time. An illegal template DEFINITION
    // that nothing references is only a warning (P2-2).
    const templateDiagnostics = roleTemplateDiagnostics(newConfig);
    if (templateDiagnostics.blocking) {
      return reply.status(400).send({
        ok: false,
        error: { code: templateDiagnostics.blocking.code, message: templateDiagnostics.blocking.message }
      });
    }
    const proposedYaml = await stringifyAccessYamlDocument(newConfig);
    const diff = makeDiff(raw, proposedYaml);

    // Access Governance Gate — Tiered Access Governance Gate (P1 / 64).
    const gateInput = await buildRoleGateInput({
      targetKind: "role",
      targetId: request.params.roleId,
      oldRole: existing,
      newRole: validated.value,
      reuse: preWindowCatalog.reuse
    });
    const gate = evaluateAccessGovernanceGate(gateInput);

    const compileInputsDigest = versionMode.mode === "object"
      ? await readRolesAgentCompileInputsDigest("role", request.params.roleId, newConfig, { role: existing }, preWindowCatalog.reuse) : "";

    const racsPreview =
      versionMode.mode === "object"
        ? computeRoleAgentPreviewBinding({
            kind: "role",
            objectId: request.params.roleId,
            baseObjectVersion: versionMode.baseObjectVersion,
            config: newConfig,
            patch: request.body?.patch ?? {},
            compileInputsDigest,
            actor: trustedActorFromRequest(request),
            gate
          })
        : undefined;

    if (dryRun) {
      let compilePreviewData: Record<string, unknown> = {};
      if (compileFields.intent) {
        const permission = await checkCompileAdminPermission({
          request,
          projectRoot,
          method: "PATCH",
          routeTemplate: "/api/admin/roles/:roleId",
          sources: compileFields.intent.sources
        });
        if (!permission.ok) return sendCompileAdminError(reply, permission.error);
        const compiled = await buildCompilePreview({
          projectRoot,
          roleId: request.params.roleId,
          candidateRole: validated.value,
          existingRole: existing,
          config,
          intent: compileFields.intent,
          baseObjectVersion: compileBaseObjectVersionFor(request.params.roleId, existing),
          actorKey: actorKeyFromRequest(request),
          existingDisclosure: existing.compileDisclosure
        });
        if (!compiled.ok) return sendCompileAdminError(reply, compiled.error);
        compilePreviewData = {
          previewToken: compiled.result.previewToken,
          baseObjectVersion: compiled.result.baseObjectVersion,
          compileInputsDigest: compiled.result.compileInputsDigest,
          expiresAt: compiled.result.expiresAt,
          compilePreview: compiled.result.compilePreview
        };
      }
      return {
        ok: true,
        data: {
          diff,
          proposedYaml,
          version: currentVersion,
          gate,
          migration: validated.migration,
          templateWarnings: templateDiagnostics.warnings,
          ...(validated.rowPolicyDiagnostics ? { rowPolicyDiagnostics: validated.rowPolicyDiagnostics } : {}),
          ...(versionMode.mode === "object"
            ? {
                baseObjectVersion: serializeBaseObjectVersion(versionMode.baseObjectVersion),
                previewToken: racsPreview!.previewToken,
                compileInputsDigest
              }
            : {}),
          ...compilePreviewData
        }
      };
    }

    if (gate.decision === "block") {
      await writeGateTrace(gate, undefined, undefined, defaultActor(request));
      return reply.status(409).send({
        ok: false,
        error: {
          code: "GOVERNANCE_GATE_BLOCKED",
          message: "Access Governance Gate blocked this role patch",
          detail: { gate }
        }
      });
    }

    if (gate.decision === "override_required") {
      const override = evaluateGovernanceOverride(request.body?.override, gate);
      if (!override.ok) {
        await writeGateTrace(gate, override, request.body?.override, defaultActor(request));
        return reply.status(409).send({
          ok: false,
          error: {
            code: "GOVERNANCE_GATE_OVERRIDE_REQUIRED",
            message: `Override required: ${override.reason ?? "missing override fields"}`,
            detail: { gate, override }
          }
        });
      }
      await writeGateTrace(gate, override, request.body?.override, defaultActor(request));
    } else {
      await writeGateTrace(gate, undefined, undefined, defaultActor(request));
    }

    // Lucy v0.25 (L25-14 §3.4) — R4 attribution: a save that touches a row policy is
    // recorded as a row-permission change in the existing configuration-audit channel.
    const operationId = `row_policy_update:${request.params.roleId}:${randomUUID()}`;
    const rowPolicyAttribution = buildRowPolicyAuditAttribution(
      request.params.roleId,
      existing,
      validated.value,
      config,
      operationId
    );
    // ── the save runs INSIDE the shared publish window (spec §14.2.2) ────────
    // The window covers the baseline re-read, the candidate rebuild, the final
    // preview and the confirmation comparison, the intent, the write, the
    // runtime swap, the terminal audit and the failure recovery. The submission
    // re-check may NOT be moved outside of it.
    return runRolesAgentPublishWindow("role_policy_save", projectRoot, reply, async (reply, publishWindow) => {
      if (!(await recheckRolesAgentWriteAccess(request, reply, projectRoot))) return;
      /** REQ-0172 (B-1): settled exactly once; undefined when no proof rode the confirmation. */
      let settleRowPolicyProof: ((terminal: PreviewProofTerminal) => void) | undefined;
      let claimedAuthorityProof: string | null | undefined;
      // 0) Spec §14.2.2 — the recovery gate comes first: an unresolved recovery
      //    fails the write closed before any candidate is rebuilt.
      const recovery = await accessRecoveryRejection(projectRoot);
      if (recovery) {
        return reply.status(503).send({ ok: false, error: recovery });
      }
      // 1) Re-read the access baseline INSIDE the window. The lock-outside raw
      //    must not be used to decide anything.
      const fresh = await readAccessYamlVersion(projectRoot);
      if (versionMode.mode === "legacy" && request.body?.version && request.body.version !== fresh.version) {
        return reply.status(409).send({
          ok: false,
          error: { code: "VERSION_CONFLICT", message: "yaml has been modified by another source, please refresh" }
        });
      }
      const freshConfig = await parseAccessYamlDocument(fresh.raw) as YamlAccessConfig;
      if (!freshConfig.users) freshConfig.users = [];
      if (versionMode.mode === "object") {
        try {
          assertRoleObjectBaseline(freshConfig, request.params.roleId, versionMode.baseObjectVersion);
        } catch (error) {
          const mapped = mapConcurrentEditError(error);
          if (mapped) {
            return reply.status(mapped.status).send({
              ok: false,
              error: { code: mapped.code, message: mapped.message, ...(mapped.detail ? { detail: mapped.detail } : {}) }
            });
          }
          throw error;
        }
      }
      const freshExisting = freshConfig.roles?.[request.params.roleId];
      if (!freshExisting || !freshExisting.allow) {
        return reply.status(409).send({
          ok: false,
          error: { code: "ROLE_CHANGED", message: "role changed while saving, please refresh" }
        });
      }
      const freshNext: YamlRole = {
        ...freshExisting,
        description: patch.description !== undefined
          ? (typeof patch.description === "string" ? patch.description : freshExisting.description)
          : freshExisting.description,
        allow: mergeStoredOpsForPatch(patch.allow, freshExisting.allow)
      };
      const savePhaseStart = performance.now();
      const freshRowPolicyConfirmationRequired = roleCarriesRowPolicy(freshExisting) || roleCarriesRowPolicy(freshNext);
      // REQ-0172 W2b（Spec §2 锁内工作复用）— create the ONE phase window of
      // this locked PATCH AFTER the fresh actor / recovery / baseline reads
      // and BEFORE any audit / gate / RACS work: one shared catalog /
      // provenance / capability read window plus one role-compile memo,
      // consumed by resolveRoleForWrite, verifyRowPolicyPreviewConfirmation,
      // buildRoleGateInput and the RACS compile-inputs digest below. Compile
      // identities are exact per candidate / base configuration, so identical
      // inputs compile at most once while a drifted candidate compiles
      // separately. The UNLOCKED preflight phase above keeps its own
      // independent state; nothing is carried across the window boundary.
      const windowCatalog = await resolveCatalogReuseForRolePatch(
        freshExisting, freshNext, freshRowPolicyConfirmationRequired ? freshConfig : undefined
      );
      const phaseWindow = createRowPolicyPreviewWindow(windowCatalog.reuse);
      try {
      const freshValidated = await resolveRoleForWrite(request.params.roleId, freshNext, { allowTemplateId: true, reuse: windowCatalog.reuse, roleCompileMemo: phaseWindow.roleCompileMemo });
      if (!freshValidated.ok) {
        return reply.status(freshValidated.status).send({
          ok: false,
          error: {
            code: freshValidated.code,
            message: freshValidated.message,
            ...(freshValidated.detail ? { detail: freshValidated.detail } : {})
          }
        });
      }

      if ((roleCarriesOpsGrant(freshExisting) || roleCarriesOpsGrant(freshValidated.value)) &&
          !(await requireOwnerForOps(request, reply))) return;

      // 2) The preview confirmation (spec §14.2.1). Every rejection happens
      //    BEFORE the durable intent and before any configuration write:
      //    zero configuration write, zero row-policy intent.
      {
        // REQ-0172 (B-1／B-2) — an explicitly carried `previewProof` is admitted
        // here even when NO row-policy confirmation is required: post auth +
        // RACS receipt replay, post fresh CAS decode, before any durable
        // intent. A refused proof rejects the save; an admitted proof may
        // fast-confirm via B-2 authority evidence, otherwise strict recompute.
        const admission = admitRowPolicyPreviewProof(request.body?.rowPolicyConfirmation, {
          operation: "role.patch",
          projectId: projectRoot,
          ...proofActorFields(trustedActorFromRequest(request)),
          target: {
            roleId: request.params.roleId,
            version: roleObjectVersionForProof(freshConfig, request.params.roleId) ?? null
          },
          source: null,
          ...rowPolicyProofAttemptIdentity(request.body ?? {})
        });
        if (admission.kind === "rejected") {
          return reply.status(409).send({
            ok: false,
            error: {
              code: "ROW_POLICY_PREVIEW_REQUIRED",
              message: describePreviewProofClaimFailure(admission.reason),
              detail: { reason: admission.reason }
            }
          });
        }
        if (admission.kind === "claimed") {
          settleRowPolicyProof = admission.claim.settle;
          claimedAuthorityProof = admission.claim.authorityProof;
        }
      }
      if (freshRowPolicyConfirmationRequired) {
        const verification = await verifyRowPolicyPreviewConfirmation({
          roleId: request.params.roleId,
          role: stripCompileDisclosureForRowPolicyConfirmation(freshValidated.value),
          confirmation: request.body?.rowPolicyConfirmation,
          baseConfig: freshConfig as never,
          baseAccessVersion: fresh.version,
          window: phaseWindow,
          retention: "compact",
          authorityProof: claimedAuthorityProof,
          authorityComposite: await authorityCompositeForRowPolicySave(projectRoot, request.body?.rowPolicyConfirmation)
        });
        if (!verification.ok) {
          // Verification failed BEFORE the durable intent: proven not-committed.
          settleRowPolicyProof?.("confirmed_not_committed");
          return reply.status(409).send({
            ok: false,
            error: {
              code: "ROW_POLICY_PREVIEW_REQUIRED",
              message: verification.message ?? "最终行约束预览确认缺失或已失效",
              detail: { reason: verification.reason, ...(verification.detail ?? {}) }
            }
          });
        }
      }

      const compileCommitResolved = await resolveCompileCommitCandidate({
        request,
        projectRoot,
        roleId: request.params.roleId,
        method: "PATCH",
        routeTemplate: "/api/admin/roles/:roleId",
        candidateRole: freshValidated.value,
        existingRole: freshExisting,
        config: freshConfig,
        body: (request.body ?? {}) as Record<string, unknown>,
        intent: compileFields.intent,
        confirmation: compileFields.confirmation
      });
      if (!compileCommitResolved.ok) {
        settleRowPolicyProof?.("confirmed_not_committed");
        return sendCompileAdminError(reply, compileCommitResolved.error);
      }
      const compileCandidate = compileCommitResolved.candidateRole;
      const compileStatus = compileCommitResolved.compileStatus;
      const freshConfigWithRole = mergeConfigWithRole(freshConfig, request.params.roleId, compileCandidate);
      const freshGate = evaluateAccessGovernanceGate(await buildRoleGateInput({
        targetKind: "role", targetId: request.params.roleId, oldRole: freshExisting, newRole: compileCandidate, reuse: windowCatalog.reuse, roleCompileMemo: phaseWindow.roleCompileMemo
      }));
      const verifyDoneAt = performance.now();
      if (freshGate.decision === "block" || (freshGate.decision === "override_required" && !evaluateGovernanceOverride(request.body?.override, freshGate).ok)) {
        settleRowPolicyProof?.("confirmed_not_committed");
        return reply.status(409).send({ ok: false, error: { code: "GOVERNANCE_GATE_BLOCKED", message: "当前权限影响已变化，请重新预览并确认。", detail: { gate: freshGate } } });
      }
      // REQ-0161 §5.2 — 本 Role 变更若使任一绑定 Agent 首次获得 Wave-1 写权限（含失权
      // 后重新授予、多角色并集、休眠声明域同判），其全部既有 Token（含已过期、停用
      // 期间签发）须已持久吊销；对所有受影响 Agent 逐项核对，任一未满足即整笔拒绝，
      // 先于任何写入与持久意图。新建无历史 Role 在此之前就被引用校验拦下，天然无受影响 Agent。
      {
        const affectedAgents = freshConfig.users.filter((user) => {
          const resolved = resolveRoleIds(user);
          return resolved.ok && resolved.roleIds.includes(request.params.roleId);
        });
        if (affectedAgents.length > 0) {
          const firstGrant = await enforceFirstGrantRevocationInvariant({
            previousConfig: freshConfig,
            candidateConfig: freshConfigWithRole,
            agents: affectedAgents.map((user) => {
              const resolved = resolveRoleIds(user);
              const roleIds = resolved.ok ? resolved.roleIds : [];
              return {
                agentId: user.id,
                previousRoleIds: roleIds,
                candidateRoleIds: roleIds,
                tokens: user.tokens ?? []
              };
            })
          });
          if (!firstGrant.ok) {
            settleRowPolicyProof?.("confirmed_not_committed");
            return sendFirstGrantRejection(reply, firstGrant);
          }
        }
      }
      let publishPreviewEffectDigest: string | undefined;
      if (versionMode.mode === "object") {
        try {
          const freshBinding = computeRoleAgentPreviewBinding({
            kind: "role",
            objectId: request.params.roleId,
            baseObjectVersion: versionMode.baseObjectVersion,
            config: freshConfigWithRole,
            patch: request.body?.patch ?? {},
            compileInputsDigest: await readRolesAgentCompileInputsDigest("role", request.params.roleId, freshConfigWithRole, { role: freshExisting }, { ...windowCatalog.reuse, roleCompileMemo: phaseWindow.roleCompileMemo }),
            actor: trustedActorFromRequest(request),
            gate: freshGate
          });
          assertPreviewTokenMatches(request.body?.previewToken, freshBinding.previewEffectDigest);
          publishPreviewEffectDigest = freshBinding.previewEffectDigest;
        } catch (error) {
          const mapped = mapConcurrentEditError(error);
          if (mapped) {
            // Refused BEFORE the durable intent: proven not-committed.
            settleRowPolicyProof?.("confirmed_not_committed");
            return reply.status(mapped.status).send({
              ok: false,
              error: { code: mapped.code, message: mapped.message, ...(mapped.detail ? { detail: mapped.detail } : {}) }
            });
          }
          throw error;
        }
      }
      // REQ-0172 H-01 — all locked verification / gate / RACS compile consumers
      // have finished; release parsed manifests and field Sets BEFORE YAML
      // serialization, disk write, and runtime reload (counts remain readable).
      phaseWindow.dispose();
      stampWikiInitialReaders(compileCandidate, request, freshExisting);
      const freshDiff = makeDiff(fresh.raw, await stringifyAccessYamlDocument(freshConfigWithRole));
      const freshAttribution = buildRowPolicyAuditAttribution(
        request.params.roleId,
        freshExisting,
        compileCandidate,
        freshConfig,
        operationId
      );

      const racsOp = resolveRolesAgentRacsOperation(versionMode, request.body?.operationId);
      if (racsOp.kind === "reject") {
        settleRowPolicyProof?.("confirmed_not_committed");
        return reply.status(racsOp.status).send({
          ok: false,
          error: { code: racsOp.code, message: racsOp.message }
        });
      }

      let racsIdempotencyKey: string | undefined;
      let newSummaryPayload: Record<string, unknown> = {
        description: compileCandidate.description,
        allow: compileCandidate.allow,
        ...(freshAttribution
          ? {
              rowPolicy: {
                operationId: freshAttribution.operationId,
                tables: freshAttribution.tables,
                beforeDigest: freshAttribution.beforeDigest,
                afterDigest: freshAttribution.afterDigest,
                affectedAgentCount: freshAttribution.affectedAgentCount
              }
            }
          : {})
      };

      if (racsOp.kind === "racs") {
        if (!publishPreviewEffectDigest) {
          return reply.status(409).send({
            ok: false,
            error: { code: "PREVIEW_TOKEN_REQUIRED", message: "previewToken is required for object-version saves" }
          });
        }
        const objectBase = versionMode.mode === "object" ? versionMode.baseObjectVersion : undefined;
        if (!objectBase) {
          return reply.status(400).send({
            ok: false,
            error: { code: "BAD_REQUEST", message: "baseObjectVersion is required for RACS saves" }
          });
        }
        const receipt = buildRolesAgentRacsReceipt({
          actor: trustedActorFromRequest(request),
          objectKind: "role",
          objectId: request.params.roleId,
          previewEffectDigest: publishPreviewEffectDigest,
          baseObjectVersionSerialized: serializeBaseObjectVersion(objectBase),
          requestDigest: rolesAgentRequestDigest(request.body ?? {}),
          candidateConfig: freshConfigWithRole
        });
        const claim = await evaluateRolesAgentRacsIdempotencyClaim(racsOp.operationId, receipt);
        if (claim.kind === "reject") {
          settleRowPolicyProof?.("confirmed_not_committed");
          releaseRolesAgentInFlightClaim(request.body?.operationId);
          const mapped = mapRacsIdempotencyRejectToHttp(claim.code);
          return reply.status(mapped.status).send({
            ok: false,
            error: { code: mapped.code, message: mapped.message }
          });
        }
        if (claim.kind === "replay") {
          // Defensive: a matching recorded receipt means the ORIGINAL attempt
          // already consumed its proof at commit — this branch is unreachable
          // for a live claim, but consume on principle: replayed == committed.
          settleRowPolicyProof?.("committed");
          const replay = await respondRacsIdempotencyReplay(claim.auditId, {
            operationId: racsOp.operationId,
            baseObjectVersion: serializeBaseObjectVersion(
              computeRoleBaseObjectVersion(request.params.roleId, compileCandidate)
            )
          });
          return reply.status(replay.statusCode).send(replay.body);
        }
        racsIdempotencyKey = claim.idempotencyKey;
        newSummaryPayload = attachRacsReceiptToNewSummary(newSummaryPayload, receipt);
      }

      noteAccessWriteEditPhase();
      const compileDoneAt = performance.now();
      const writeResult = await writeAccessYaml(projectRoot, freshConfigWithRole, {
        enabled: true,
        expectedVersion: versionMode.mode === "legacy" ? fresh.version : undefined,
        changeType: freshAttribution ? "row_policy_update" : "role_patch",
        operation: freshAttribution ? "row_policy.update" : undefined,
        targetId: request.params.roleId,
        oldSummary: {
          description: freshExisting.description,
          allow: freshExisting.allow,
          ...(freshAttribution
            ? {
                rowPolicy: {
                  operationId: freshAttribution.operationId,
                  tables: freshAttribution.tables,
                  beforeDigest: freshAttribution.beforeDigest,
                  affectedAgentCount: freshAttribution.affectedAgentCount
                }
              }
            : {})
        },
        newSummary: newSummaryPayload,
        diff: freshDiff,
        idempotencyKey: racsIdempotencyKey,
        ...auditActorFields(trustedActorFromRequest(request)),
        source: "admin_roles_api"
      }).catch((error: unknown) => {
        if ((error as { code?: string }).code === "VERSION_CONFLICT") return null;
        settleRowPolicyProof?.("uncertain");
        throw error;
      });
      if (writeResult === null) {
        // CAS refused BEFORE writing: the write is proven not committed.
        settleRowPolicyProof?.("confirmed_not_committed");
        releaseRolesAgentInFlightClaim(request.body?.operationId);
        return reply.status(409).send({
          ok: false,
          error: { code: "VERSION_CONFLICT", message: "yaml has been modified by another source, please refresh" }
        });
      }

      // B4: rolled_back is proven not-committed; recovery_required is
      // uncertain. Neither may be treated as a saved role.
      settleRowPolicyProof?.(
        writeResult.status === "rolled_back"
          ? "confirmed_not_committed"
          : writeResult.status === "committed"
            ? "committed"
            : "uncertain"
      );

      const commitDoneAt = performance.now();
      recordCausalDiagnostic({
        kind: "role_save",
        faultDomain: "role_save",
        projectRoot,
        roleId: request.params.roleId,
        requestId: request.id,
        operationId: request.body?.operationId ?? operationId,
        origin: "admin_roles_patch",
        outcome: writeResult.policyRuntimeAck ? "committed" : "unconfirmed",
        timingsMs: {
          lockedVerifyMs: publishWindow.firstDurableAtMs === undefined ? undefined : publishWindow.firstDurableAtMs - publishWindow.enteredAtMs,
          lockedRouteVerifyMs: compileDoneAt - publishWindow.enteredAtMs,
          publishWaitMs: publishWindow.waitMs,
          lockedTotalMs: commitDoneAt - publishWindow.enteredAtMs,
          verifyMs: verifyDoneAt - savePhaseStart,
          compileMs: compileDoneAt - verifyDoneAt,
          commitMs: commitDoneAt - compileDoneAt,
          totalMs: commitDoneAt - savePhaseStart,
          eventLoopP99Ms: eventLoopDelaySnapshot().p99Ms
        },
        evidence: {
          lockedVerifyBoundary: publishWindow.firstDurableBoundary ?? "unobserved",
          lockedVerifyStartedAtMs: publishWindow.enteredAtMs,
          lockedVerifyEndedAtMs: publishWindow.firstDurableAtMs,
          toolOnly: windowCatalog.toolOnly,
          reusedCommittedCatalog: windowCatalog.reusedCommittedCatalog,
          windowRoleCompiles: phaseWindow.roleCompileMemo.compileCount(),
          windowCapabilityReads: phaseWindow.counts.capabilityReads,
          windowFieldCatalogReads: phaseWindow.counts.fieldCatalogReads,
          policyRuntimeAck: writeResult.policyRuntimeAck
        }
      });
      // 3) The tri-state result (spec §14.3.2). A rollback is NOT a success:
      //    only `committed` may report `written: true`.
      const detail = await readAccessYaml(projectRoot);
      const response = accessWriteResponseBody(writeResult, {
        version: detail.version,
        policyVersion: writeResult.policyVersion,
        policyRuntimeAck: writeResult.policyRuntimeAck,
        auditId: writeResult.auditId,
        rowPolicy: freshAttribution,
        gate,
        templateWarnings: templateDiagnostics.warnings,
        operationId: request.body?.operationId ?? operationId,
        ...(freshValidated.rowPolicyDiagnostics ? { rowPolicyDiagnostics: freshValidated.rowPolicyDiagnostics } : {}),
        ...(compileStatus ? { compileStatus } : {}),
        ...(versionMode.mode === "object"
          ? {
              baseObjectVersion: serializeBaseObjectVersion(
                computeRoleBaseObjectVersion(request.params.roleId, compileCandidate)
              )
            }
          : {})
      });
      if (response.body && (response.body as { ok?: boolean }).ok === true) {
        recordCompileReplyReceipt(request, (request.body ?? {}) as Record<string, unknown>, compileFields, request.params.roleId, response.body);
      }
      return reply.status(response.statusCode).send(response.body);
      } finally {
        phaseWindow.dispose();
      }
    }, { mapPublishBusyToAccessWrite: true });
    };
    return runRolesAgentMutationRequest("role_policy_save", projectRoot, request, reply, dryRun, executeRequest, {
      useAccessWriteBusyRefusal: !dryRun,
      racsObjectKind: "role",
      racsObjectId: request.params.roleId
    });
  });

  // DELETE /api/admin/roles/:roleId — delete yaml role, blocked if in use
  app.delete<{
    Params: { roleId: string };
    Body?: {
      dryRun?: boolean;
      baseObjectVersion?: string; previewToken?: string; operationId?: string;
      version?: string;
      override?: AccessGovernanceOverrideRequest;
      /** Spec §14.2.1 — required when the Role being deleted carries a row policy. */
      rowPolicyConfirmation?: unknown;
    };
  }>(
    "/api/admin/roles/:roleId",
    async (request, reply) => {
      const dryRun = request.body?.dryRun !== false;
      const projectRoot = await resolveProjectRoot();
      // REQ-0171 T09 full route slice — WAL 投影上的 delete。
      if (options?.walRoleRoutes) {
        return handleWalRoleDelete(options.walRoleRoutes, request.params.roleId, request.body, request, reply);
      }
      const executeDelete = async (reply: FastifyReply) => {
      /** REQ-0172 (B-1): settled exactly once; undefined when no proof rode the confirmation. */
      let settleRowPolicyProof: ((terminal: PreviewProofTerminal) => void) | undefined;
      let claimedAuthorityProof: string | null | undefined;
      if (!dryRun && !(await recheckRolesAgentWriteAccess(request, reply, projectRoot))) return;
      if (!dryRun && request.body?.baseObjectVersion && await replayRecordedRolesAgentWrite(request, reply,
        resolveAccessWriteVersionMode(request.body), "role", request.params.roleId,
        { ...request.body, patch: { action: "delete", value: null, copySourceId: null } })) return;
      const { config, raw, version } = await readAccessYaml(projectRoot);
      if (request.body?.version && request.body.version !== version) {
        return reply.status(409).send({ ok: false, error: { code: "VERSION_CONFLICT", message: "yaml has been modified by another source, please refresh" } });
      }
      if (!config.roles?.[request.params.roleId] || !config.roles[request.params.roleId].allow) {
        if (request.body?.baseObjectVersion) return reply.status(409).send({ ok: false, error: { code: "OBJECT_TARGET_CHANGED", message: "目标角色已删除或变化，请保留草稿并读取最新状态。" } });
        if (ROLE_TEMPLATES[request.params.roleId]) {
          return reply.status(400).send({ ok: false, error: { code: "TEMPLATE_ROLE_READONLY", message: "template roles are read-only" } });
        }
        return reply.status(404).send({ ok: false, error: { code: "ROLE_NOT_FOUND", message: `role '${request.params.roleId}' not found` } });
      }
      if (isDeleteProtectedRole(request.params.roleId)) {
        return reply.status(403).send({
          ok: false,
          error: {
            code: "PROTECTED_ROLE",
            message: `role '${request.params.roleId}' is a protected system role and cannot be deleted`
          }
        });
      }
      const users = usersReferencingRole(config, request.params.roleId);
      if (users.length > 0) {
        return reply.status(409).send({
          ok: false,
          error: {
            code: "ROLE_IN_USE",
            message: `role '${request.params.roleId}' is used by ${users.length} agent(s)`,
            detail: {
              users: users.map((user) => ({ id: user.id, name: user.name, enabled: user.enabled !== false }))
            }
          }
        });
      }
      const contextRefs = contextReferencesToRole(await listContextInventory(), request.params.roleId);
      if (hasContextReferences(contextRefs)) {
        return reply.status(409).send({
          ok: false,
          error: {
            code: "ROLE_REFERENCED_BY_CONTEXT",
            message: `role '${request.params.roleId}' is named by ${contextRefs.skills.length + contextRefs.wiki.length} Wiki/Skill ACL(s); remove them first`,
            detail: contextRefs
          }
        });
      }
      const existingRole = config.roles[request.params.roleId];
      if (!dryRun && roleCarriesOpsGrant(existingRole) && !(await requireOwnerForOps(request, reply))) return;
      // REQ-0172 (B-1) — the proof admission also runs off the row-policy
      // branch: an explicitly present previewProof that is malformed /
      // unknown / bound to another action rejects 409 before any durable
      // intent instead of being silently ignored.
      if (!dryRun && (roleCarriesRowPolicy(existingRole) || hasExplicitPreviewProofField(request.body?.rowPolicyConfirmation))) {
        const fresh = await readAccessYaml(projectRoot);
        if (request.body?.version && request.body.version !== fresh.version) {
          return reply.status(409).send({
            ok: false,
            error: { code: "VERSION_CONFLICT", message: "yaml has been modified by another source, please refresh" }
          });
        }
        // readAccessYaml already parsed the exact fresh bytes; reuse it.
        const freshConfig = fresh.config;
        // REQ-0172 (B-1): admit a carried previewProof — post auth + RACS
        // receipt replay, post fresh CAS decode, before the durable intent.
        const admission = admitRowPolicyPreviewProof(request.body?.rowPolicyConfirmation, {
          operation: "role.delete",
          projectId: projectRoot,
          ...proofActorFields(trustedActorFromRequest(request)),
          target: {
            roleId: request.params.roleId,
            version: roleObjectVersionForProof(freshConfig, request.params.roleId) ?? null
          },
          source: null,
          ...rowPolicyProofAttemptIdentity({
            ...request.body,
            patch: { action: "delete", value: null, copySourceId: null }
          })
        });
        if (admission.kind === "rejected") {
          return reply.status(409).send({
            ok: false,
            error: {
              code: "ROW_POLICY_PREVIEW_REQUIRED",
              message: describePreviewProofClaimFailure(admission.reason),
              detail: { reason: admission.reason }
            }
          });
        }
        if (admission.kind === "claimed") {
          settleRowPolicyProof = admission.claim.settle;
          claimedAuthorityProof = admission.claim.authorityProof;
        }
        if (roleCarriesRowPolicy(existingRole)) {
          const verification = await verifyRowPolicyPreviewConfirmation({
            roleId: request.params.roleId,
            removeRole: true,
            confirmation: request.body?.rowPolicyConfirmation,
            baseConfig: freshConfig as never,
            baseAccessVersion: fresh.version,
            retention: "compact",
            authorityProof: claimedAuthorityProof,
            authorityComposite: await authorityCompositeForRowPolicySave(projectRoot, request.body?.rowPolicyConfirmation)
          });
          if (!verification.ok) {
            settleRowPolicyProof?.("confirmed_not_committed");
            return reply.status(409).send({
              ok: false,
              error: {
                code: "ROW_POLICY_PREVIEW_REQUIRED",
                message: verification.message ?? "最终行约束预览确认缺失或已失效",
                detail: { reason: verification.reason, ...(verification.detail ?? {}) }
              }
            });
          }
        }
      }
      const newConfig: YamlAccessConfig = {
        ...config,
        roles: Object.fromEntries(
          Object.entries(config.roles ?? {}).filter(([id]) => id !== request.params.roleId)
        )
      };
      const proposedYaml = await stringifyAccessYamlDocument(newConfig);
      const diff = makeDiff(raw, proposedYaml);

      // Access Governance Gate — Role deletion: an empty `allow` placeholder
      // is fed to the gate so it does not classify deletion as widening.
      const gateInput = await buildRoleGateInput({
        targetKind: "role",
        targetId: request.params.roleId,
        oldRole: existingRole,
        newRole: { description: existingRole.description },
        reuse: { accessConfig: config }
      });
      const gate = evaluateAccessGovernanceGate(gateInput);

      if (dryRun) {
        const protocol = await prepareRolesAgentMutation({ request, reply, kind: "role", objectId: request.params.roleId, action: "delete", dryRun: true,
          config, candidate: newConfig, gate, fields: request.body ?? {} });
        return { ok: true, data: { diff, proposedYaml, version, gate, ...protocol?.preview } };
      }

      if (gate.decision === "block") {
        await writeGateTrace(gate, undefined, undefined, defaultActor(request));
        settleRowPolicyProof?.("confirmed_not_committed");
        return reply.status(409).send({
          ok: false,
          error: {
            code: "GOVERNANCE_GATE_BLOCKED",
            message: "Access Governance Gate blocked this role delete",
            detail: { gate }
          }
        });
      }

      if (gate.decision === "override_required") {
        const override = evaluateGovernanceOverride(request.body?.override, gate);
        if (!override.ok) {
          await writeGateTrace(gate, override, request.body?.override, defaultActor(request));
          settleRowPolicyProof?.("confirmed_not_committed");
          return reply.status(409).send({
            ok: false,
            error: {
              code: "GOVERNANCE_GATE_OVERRIDE_REQUIRED",
              message: `Override required: ${override.reason ?? "missing override fields"}`,
              detail: { gate, override }
            }
          });
        }
        await writeGateTrace(gate, override, request.body?.override, defaultActor(request));
      } else {
        await writeGateTrace(gate, undefined, undefined, defaultActor(request));
      }

      const protocol = await prepareRolesAgentMutation({ request, reply, kind: "role", objectId: request.params.roleId, action: "delete", dryRun: false,
        config, candidate: newConfig, gate, fields: request.body ?? {} });
      if (!protocol) {
        // prepareRolesAgentMutation already REPLIED (gate block / protocol or
        // idempotency reject; a replay is unreachable for a LIVE proof).
        settleRowPolicyProof?.("confirmed_not_committed");
        return;
      }
      // Spec §4.3: retire the id durably BEFORE the config write; a failed write leaves the
      // stricter state (id retired), never a reusable id.
      const retireStore = await getSecurityStore();
      const retired = retireStore.ok ? retireStore.value.tombstoneRoleId(request.params.roleId, "role_deleted") : retireStore;
      if (!retireStore.ok || !retired.ok) {
        settleRowPolicyProof?.("confirmed_not_committed");
        return reply.status(503).send({
          ok: false,
          error: { code: "SECURITY_STORE_UNAVAILABLE", message: "Role id retirement could not be recorded; the role was not deleted" }
        });
      }
      invalidateCompileForRoleMutation(projectRoot, existingRole, undefined, "role_write");
      const writeResult = await writeAccessYaml(projectRoot, newConfig, {
        enabled: true,
        idempotencyKey: protocol.audit.idempotencyKey,
        changeType: "role_delete",
        targetId: request.params.roleId,
        oldSummary: { roleIds: Object.keys(config.roles ?? {}) },
        newSummary: { roleIds: Object.keys(newConfig.roles ?? {}), ...(protocol.audit.racsReceipt ? { racsReceipt: protocol.audit.racsReceipt } : {}) },
        diff,
        ...auditActorFields(trustedActorFromRequest(request)),
        source: "admin_roles_api"
      }, undefined, { content: proposedYaml }).catch((error: unknown) => {
        settleRowPolicyProof?.("uncertain");
        throw error;
      });
      settleRowPolicyProof?.(rowPolicyProofTerminalFor(writeResult));
      // Spec §14.3.2 — only `committed` is a success. `recovery_required` is
      // 503 with written:false; a rollback is not a saved deletion.
      const response = accessWriteResponseBody(writeResult, {
        version: (await readAccessYamlVersion(projectRoot)).version,
        policyVersion: writeResult.policyVersion,
        policyRuntimeAck: writeResult.policyRuntimeAck,
        gate
      });
      return reply.status(response.statusCode).send(response.body);
      };
      return dryRun ? executeDelete(reply) : runRolesAgentPublishWindow("role_policy_save", projectRoot, reply, executeDelete);
    }
  );

  // POST /api/admin/roles/:roleId/copy — copy yaml or template role into a new yaml role
  app.post<{
    Params: { roleId: string };
    Body: {
      dryRun?: boolean;
      baseObjectVersion?: string; previewToken?: string; operationId?: string;
      override?: AccessGovernanceOverrideRequest;
      newRoleId?: string;
      description?: string;
      role?: unknown;
      acknowledgeContextReferences?: boolean;
      /**
       * Spec §14.2.1 — the preview confirmation. Required when the copied Role
       * carries a row policy: a copy must not be a way around the confirmation
       * the PATCH entry point requires.
       */
      rowPolicyConfirmation?: unknown;
    };
  }>("/api/admin/roles/:roleId/copy", async (request, reply) => {
    const dryRun = request.body?.dryRun !== false;
    const projectRoot = await resolveProjectRoot();
    const copyDisclosureErr = rejectClientCompileDisclosure(request.body ?? {});
    if (copyDisclosureErr) return sendCompileAdminError(reply, copyDisclosureErr);
    // REQ-0171 T09 full route slice — WAL 投影上的 copy。
    if (options?.walRoleRoutes) {
      return handleWalRoleCopy(options.walRoleRoutes, request.params.roleId, request.body, request, reply);
    }
    const executeRequest = async (reply: FastifyReply) => {
    const { newRoleId, description, role } = request.body ?? {};
    if (typeof newRoleId !== "string" || !newRoleId.trim()) {
      return reply.status(400).send({ ok: false, error: { code: "BAD_REQUEST", message: "newRoleId is required" } });
    }
    const { config, raw } = await readAccessYaml(projectRoot);
    const source = findRole(config, request.params.roleId);
    if (!source) {
      return reply.status(404).send({ ok: false, error: { code: "ROLE_NOT_FOUND", message: `role '${request.params.roleId}' not found` } });
    }
    // REQ-0161 §5.3 — 配置运维复制合同：按仓库解出的复制源（正式 lucy_config 或
    // 同 ID 参考模板）识别。预览与提交都要求所有者身份；运维可以查看列表、详情和
    // 现有权限范围，但控制面写复制动作不开放（服务端是最终口径）。
    // 按同 ID 识别而非「源恰好带 ops」：畸形（缺失／越域）的同 ID 正式源也必须走
    // 本合同并被来源门禁拒绝（409 CONFIG_ROLE_SOURCE_CHANGED），不得回落通用复制。
    const isConfigCopy = isTemplateConfigOperatorRoleId(request.params.roleId);
    if (isConfigCopy && !(await requireOwnerForOps(request, reply, "仅所有者可复制配置运维角色（控制面授权）"))) return;
    const clonedRole: YamlRole = role === undefined
      ? {
          description: description ?? source.role.description,
          allow: source.role.allow
        }
      : (role as YamlRole);
    // REQ-0377 T3 — copying strips SQL 编译 and its disclosure binding; empty
    // tool set after stripping is refused with an explicit prompt.
    const copyStrip = stripCompileForRoleCopy(clonedRole);
    if (copyStrip.toolsEmpty) {
      return sendCompileAdminError(reply, {
        ok: false,
        status: 400,
        code: "COMPILE_STRIPPED_EMPTY_TOOLS",
        message: "复制时已移除 SQL 编译授权；剥离后工具为空，请先选择至少一个有效工具再保存。"
      });
    }
    const copyNotices = copyStrip.strippedTool || copyStrip.strippedDisclosure ? [COMPILE_COPY_NOTICE] : [];
    const copySourceRole = copyStrip.role;
    // REQ-0170 SC-06 — 复制全启用表／等价宽包：Ops 可预览，提交须 owner。
    if (!(await requireOwnerForAllEnabledWidePackageIfNeeded(request, reply, {
      dryRun,
      roleId: newRoleId,
      role: copySourceRole,
      sourceRoleId: request.params.roleId,
      sourceRole: source.role
    }))) return;
    // REQ-0161 §5.3 — 合同结构预检（未规范化载荷）：省略／替换 `allow.ops` 的提交
    // 必须按本合同拒绝，不能落到通用编译器的 INVALID_ROLE 才拦下。
    let configCopyConnections: ReadonlySet<string> | undefined;
    if (isConfigCopy) {
      try {
        configCopyConnections = new Set((await readConnections(projectRoot)).map((connection) => connection.id));
      } catch {
        return reply.status(503).send({
          ok: false,
          error: { code: "CONNECTIONS_UNAVAILABLE", message: "连接候选读取失败，请稍后重试或到连接概览核对配置。" }
        });
      }
      const pre = validateLucyConfigCopyCandidate(copySourceRole, source.role, configCopyConnections);
      if (!pre.ok) {
        return reply.status(pre.status).send({ ok: false, error: { code: pre.code, message: pre.message } });
      }
    }
    const validated = await resolveRoleForWrite(newRoleId, copySourceRole, { allowTemplateId: true });
    if (!validated.ok) {
      return reply.status(validated.status).send({
        ok: false,
        error: {
          code: validated.code,
          message: validated.message,
          ...(validated.detail ? { detail: validated.detail } : {})
        }
      });
    }
    // REQ-0161 §5.3 — 对省略或替换 `allow.ops` 的提交执行同一份固定合同检查：
    // 两项工具与资产种类必须与复制源一致，授权连接为实例内精确连接 ID；
    // 规范化后再跑一遍以获得去重后的落盘形状。
    if (isConfigCopy) {
      const verdict = validateLucyConfigCopyCandidate(validated.value, source.role, configCopyConnections!);
      if (!verdict.ok) {
        return reply.status(verdict.status).send({ ok: false, error: { code: verdict.code, message: verdict.message } });
      }
      validated.value = { ...validated.value, allow: { ...validated.value.allow, ops: verdict.ops } };
    }
    if (!dryRun && request.body?.baseObjectVersion && await replayRecordedRolesAgentWrite(request, reply,
      resolveAccessWriteVersionMode(request.body), "role", newRoleId,
      { ...request.body, patch: { action: "create", value: validated.value, copySourceId: request.params.roleId } })) return;
    if (config.roles?.[newRoleId]) {
      return reply.status(409).send({ ok: false, error: { code: "ROLE_ID_TAKEN", message: `role '${newRoleId}' already exists` } });
    }
    const copyGuard = await guardRoleIdForCreate(newRoleId, request.body?.acknowledgeContextReferences === true);
    if (copyGuard) {
      return reply.status(copyGuard.status).send({
        ok: false,
        error: { code: copyGuard.code, message: copyGuard.message, ...(copyGuard.detail ? { detail: copyGuard.detail } : {}) }
      });
    }
    const newConfig: YamlAccessConfig = {
      ...config,
      roles: { ...(config.roles ?? {}), [newRoleId]: validated.value }
    };
    // Lucy v0.25 P1-1 §5.1 — a copied Role inherits its template references, so the
    // same write-time resolution check applies. An illegal template DEFINITION that
    // nothing references is only a warning (P2-2).
    const templateDiagnostics = roleTemplateDiagnostics(newConfig);
    if (templateDiagnostics.blocking) {
      return reply.status(400).send({
        ok: false,
        error: { code: templateDiagnostics.blocking.code, message: templateDiagnostics.blocking.message }
      });
    }
    const proposedYaml = await stringifyAccessYamlDocument(newConfig);
    const diff = makeDiff(raw, proposedYaml);

    // Access Governance Gate — copy is treated as a Role create with the
    // source role used as `oldRole` baseline so widening into sensitive
    // sources is still detected.
    const gateInput = await buildRoleGateInput({
      targetKind: "role",
      targetId: newRoleId,
      oldRole: source.role,
      newRole: validated.value
    });
    const gate = evaluateAccessGovernanceGate(gateInput);

    if (dryRun) {
      const protocol = await prepareRolesAgentMutation({ request, reply, kind: "role", objectId: newRoleId, action: "create", dryRun: true,
        config, candidate: newConfig, gate, fields: request.body ?? {}, value: validated.value, copySourceId: request.params.roleId });
      return {
        ok: true,
        data: {
          diff,
          proposedYaml,
          gate,
          migration: validated.migration,
          templateWarnings: templateDiagnostics.warnings,
          ...(validated.rowPolicyDiagnostics ? { rowPolicyDiagnostics: validated.rowPolicyDiagnostics } : {}),
          ...(copyNotices.length ? { copyNotices } : {}),
          ...protocol?.preview
        }
      };
    }

    if (gate.decision === "block") {
      await writeGateTrace(gate, undefined, undefined, defaultActor(request));
      return reply.status(409).send({
        ok: false,
        error: {
          code: "GOVERNANCE_GATE_BLOCKED",
          message: "Access Governance Gate blocked this role copy",
          detail: { gate }
        }
      });
    }

    if (gate.decision === "override_required") {
      const override = evaluateGovernanceOverride(request.body?.override, gate);
      if (!override.ok) {
        await writeGateTrace(gate, override, request.body?.override, defaultActor(request));
        return reply.status(409).send({
          ok: false,
          error: {
            code: "GOVERNANCE_GATE_OVERRIDE_REQUIRED",
            message: `Override required: ${override.reason ?? "missing override fields"}`,
            detail: { gate, override }
          }
        });
      }
      await writeGateTrace(gate, override, request.body?.override, defaultActor(request));
    } else {
      await writeGateTrace(gate, undefined, undefined, defaultActor(request));
    }

    // ── the copy runs INSIDE the shared publish window (spec §14.2.2) ────────
    return runRolesAgentPublishWindow("role_policy_save", projectRoot, reply, async (reply) => {
      if (!(await recheckRolesAgentWriteAccess(request, reply, projectRoot))) return;
      /** REQ-0172 (B-1): settled exactly once; undefined when no proof rode the confirmation. */
      let settleRowPolicyProof: ((terminal: PreviewProofTerminal) => void) | undefined;
      let claimedAuthorityProof: string | null | undefined;
      // 0) Spec §14.2.2 — the recovery gate comes first: an unresolved recovery
      //    fails the write closed before any candidate is rebuilt.
      const recovery = await accessRecoveryRejection(projectRoot);
      if (recovery) {
        return reply.status(503).send({ ok: false, error: recovery });
      }
      const fresh = await readAccessYamlVersion(projectRoot);
      const freshConfig = await parseAccessYamlDocument(fresh.raw) as YamlAccessConfig;
      if (!freshConfig.users) freshConfig.users = [];
      if (freshConfig.roles?.[newRoleId]) {
        return reply.status(409).send({
          ok: false,
          error: { code: "ROLE_ID_TAKEN", message: `role '${newRoleId}' already exists` }
        });
      }

      const freshSource = findRole(freshConfig, request.params.roleId);
      if (!freshSource) {
        return reply.status(409).send({ ok: false, error: { code: "OBJECT_TARGET_CHANGED", message: "复制源已删除，请重新选择。" } });
      }
      if ((isConfigCopy || roleCarriesOpsGrant(validated.value)) && !(await requireOwnerForOps(request, reply))) return;
      // REQ-0161 §5.3 — use the current copy source and connection list inside the publish window.
      if (isConfigCopy) {
        const freshConnections = new Set((await readConnections(projectRoot)).map((connection) => connection.id));
        const verdict = validateLucyConfigCopyCandidate(validated.value, freshSource.role, freshConnections);
        if (!verdict.ok) {
          return reply.status(409).send({ ok: false, error: { code: "OBJECT_TARGET_CHANGED", message: verdict.message } });
        }
      }

      // Spec §14.2.1 — a copy that carries a row policy consumes the same
      // confirmation the PATCH entry point requires.
      {
        // REQ-0172 (B-1) — admit a carried previewProof (post auth + replay,
        // post fresh CAS decode, pre-intent); it binds the SOURCE id+version
        // and requires the new id to be absent. Runs even when the copy
        // carries NO row policy: an explicitly present previewProof that is
        // malformed / unknown / bound to another action rejects 409 here.
        const admission = admitRowPolicyPreviewProof(request.body?.rowPolicyConfirmation, {
          operation: "role.copy",
          projectId: projectRoot,
          ...proofActorFields(trustedActorFromRequest(request)),
          target: { roleId: newRoleId, version: null },
          source: {
            roleId: request.params.roleId,
            version: roleObjectVersionForProof(freshConfig, request.params.roleId) ?? null
          },
          ...rowPolicyProofAttemptIdentity({
            ...request.body,
            patch: { action: "create", value: validated.value, copySourceId: request.params.roleId }
          })
        });
        if (admission.kind === "rejected") {
          return reply.status(409).send({
            ok: false,
            error: {
              code: "ROW_POLICY_PREVIEW_REQUIRED",
              message: describePreviewProofClaimFailure(admission.reason),
              detail: { reason: admission.reason }
            }
          });
        }
        if (admission.kind === "claimed") {
          settleRowPolicyProof = admission.claim.settle;
          claimedAuthorityProof = admission.claim.authorityProof;
        }
      }
      if (roleCarriesRowPolicy(validated.value)) {
        const verification = await verifyRowPolicyPreviewConfirmation({
          roleId: newRoleId,
          role: validated.value,
          confirmation: request.body?.rowPolicyConfirmation,
          baseConfig: freshConfig as never,
          baseAccessVersion: fresh.version,
          retention: "compact",
          authorityProof: claimedAuthorityProof,
          authorityComposite: await authorityCompositeForRowPolicySave(projectRoot, request.body?.rowPolicyConfirmation)
        });
        if (!verification.ok) {
          settleRowPolicyProof?.("confirmed_not_committed");
          return reply.status(409).send({
            ok: false,
            error: {
              code: "ROW_POLICY_PREVIEW_REQUIRED",
              message: verification.message ?? "最终行约束预览确认缺失或已失效",
              detail: { reason: verification.reason, ...(verification.detail ?? {}) }
            }
          });
        }
      }

      const freshConfigWithRole: YamlAccessConfig = {
        ...freshConfig,
        roles: { ...(freshConfig.roles ?? {}), [newRoleId]: validated.value }
      };
      const freshGuard = await guardRoleIdForCreate(newRoleId, request.body?.acknowledgeContextReferences === true);
      if (freshGuard) {
        settleRowPolicyProof?.("confirmed_not_committed");
        return reply.status(freshGuard.status).send({ ok: false, error: freshGuard });
      }
      const freshGate = evaluateAccessGovernanceGate(await buildRoleGateInput({ targetKind: "role", targetId: newRoleId, oldRole: freshSource.role, newRole: validated.value }));
      const protocol = await prepareRolesAgentMutation({ request, reply, kind: "role", objectId: newRoleId, action: "create", dryRun: false,
        config: freshConfig, candidate: freshConfigWithRole, gate: freshGate, fields: request.body ?? {}, value: validated.value, copySourceId: request.params.roleId });
      if (!protocol) {
        // prepareRolesAgentMutation already REPLIED (gate block / protocol or
        // idempotency reject; a replay is unreachable for a LIVE proof).
        settleRowPolicyProof?.("confirmed_not_committed");
        return;
      }
      stampNewWikiRole(freshConfigWithRole, newRoleId, request, protocol.audit);
      const freshDiff = makeDiff(fresh.raw, await stringifyAccessYamlDocument(freshConfigWithRole));
      const writeResult = await writeAccessYaml(projectRoot, freshConfigWithRole, {
      enabled: true,
      idempotencyKey: protocol.audit.idempotencyKey,
      changeType: "role_create",
      targetId: newRoleId,
      oldSummary: { roleIds: Object.keys(freshConfig.roles ?? {}), sourceRoleId: request.params.roleId },
      newSummary: { roleIds: Object.keys(freshConfigWithRole.roles ?? {}), sourceRoleId: request.params.roleId, ...(protocol.audit.racsReceipt ? { racsReceipt: protocol.audit.racsReceipt } : {}) },
      diff: freshDiff,
      ...auditActorFields(trustedActorFromRequest(request)),
      source: "admin_roles_api"
    }).catch((error: unknown) => {
      settleRowPolicyProof?.("uncertain");
      throw error;
    });
    settleRowPolicyProof?.(rowPolicyProofTerminalFor(writeResult));
    const detail = await readAccessYaml(projectRoot);
    const finalResolved = findRole(detail.config, newRoleId);
    if (!finalResolved) {
      return reply.status(500).send({ ok: false, error: { code: "INTERNAL", message: "role was not persisted" } });
    }
    const summary = buildRoleSummary(detail.config, finalResolved);
    const preview = await previewRolePermissionsForAdmin(newRoleId, { role: finalResolved.role });
    const response = accessWriteResponseBody(writeResult, {
        version: detail.version,
        policyVersion: writeResult.policyVersion,
        policyRuntimeAck: writeResult.policyRuntimeAck,
        gate,
        /** Catalog-level template issues — reported, never blocking (P2-2). */
        templateWarnings: templateDiagnostics.warnings,
        ...(validated.rowPolicyDiagnostics ? { rowPolicyDiagnostics: validated.rowPolicyDiagnostics } : {}),
        ...(copyNotices.length ? { copyNotices } : {}),
        role: {
          ...summary,
          sourceCount: preview.ok ? preview.permissions.sources.length : 0,
          sourceNames: sourceNamesFromPreview(preview),
          invalid: !preview.ok,
          warnings: preview.ok ? [] : [preview.reason],
          role: {
            description: finalResolved.role.description,
            allow: finalResolved.role.allow ?? {}
          },
          effectivePermissions: preview.ok ? effectivePermissionsToPreview(preview.permissions) : undefined
        }
      });
      return reply.status(response.statusCode).send(response.body);
    });
    };
    return runRolesAgentMutationRequest("role_policy_save", projectRoot, request, reply, dryRun, executeRequest);
  });
}

export { computeRoleBaseObjectVersion, computeRoleObjectDigest } from "./access-object-version.js";
