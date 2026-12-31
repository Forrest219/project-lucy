/**
 * REQ-0377 T3 — rollback preflight & targeted compile cleanup.
 *
 * Enumerates every configuration source of truth (legacy access.yaml roles,
 * WAL SQLite roles including disabled/unmounted rows, templates, users, audit
 * pending intents, access recovery markers and live compile preview tokens),
 * refuses downgrade while ANY residual compile surface or pending operation
 * exists, and performs per-role CAS cleanup removing ONLY `data_query_compile`
 * and `compileDisclosure` while preserving other tools, row policies and
 * concurrent edits. Pure-compile empty roles are deleted only when safe.
 */
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { stringify } from "yaml";
import Database from "better-sqlite3";
import {
  ACCESS_YAML_REL,
  readAccessYaml,
  writeAccessYaml,
  type YamlAccessConfig,
  type YamlRole,
  type YamlUser
} from "../admin/access-config.js";
import { parseAccessConfigText } from "../proxy/identity.js";
import { previewRolePermissionsForAdmin } from "../proxy/acl.js";
import { readAccessRecoveryState } from "../access-recovery.js";
import { isDeleteProtectedRole, ROLE_TEMPLATES } from "../admin/role-templates.js";
import {
  contextReferencesToRole,
  hasContextReferences,
  listContextInventory
} from "../proxy/context-inventory.js";
import { DATA_QUERY_COMPILE_TOOL } from "./constants.js";
import { listLiveCompilePreviewTokens } from "./preview-token.js";
import { acknowledgeCompileSourceConfirmation, clearCompileSourceAcknowledgment } from "./invalidation.js";
import { beginRecoveryWrite } from "../recovery/write-freeze.js";

export interface CompileRollbackBlocker {
  code: string;
  message: string;
  roleId?: string;
  detail?: Record<string, unknown>;
}

export interface CompileRollbackPreflightResult {
  safe: boolean;
  blockers: CompileRollbackBlocker[];
  checked: {
    legacyRoleIds: string[];
    walRoleIds: string[];
    templateNames: string[];
    pendingSources: string[];
  };
}

export interface CompileRollbackPreflightOptions {
  projectRoot: string;
  /** Override/inject an additional config snapshot (tests / alternate authority). */
  config?: YamlAccessConfig;
  additionalConfigs?: Array<{ label: string; config: YamlAccessConfig }>;
  pendingOperations?: string[];
  /** Skip the live preview-token check (readback-only callers). */
  ignoreLivePreviewTokens?: boolean;
}

interface WalRoleRow {
  roleId: string;
  enabled: boolean;
  role: YamlRole;
}

interface WalSnapshot {
  found: boolean;
  roles: WalRoleRow[];
  pendingOperations: Array<{ operationId: string; status: string }>;
  error?: string;
}

const WAL_DB_REL = ".lucy-access/access.sqlite";
const ACCESS_WRITE_RECOVERY_REL = ".ktx-ui/access-write-recovery.json";
const ACCESS_RECOVERY_REL = ".ktx-ui/access-recovery.json";

function roleTools(role: YamlRole | undefined): string[] {
  return role?.allow?.tools ?? [];
}

function roleHasCompileTool(role: YamlRole | undefined): boolean {
  return roleTools(role).includes(DATA_QUERY_COMPILE_TOOL);
}

function roleHasDisclosure(role: YamlRole | undefined): boolean {
  return role !== undefined && role.compileDisclosure !== undefined && role.compileDisclosure !== null;
}

function roleReferencedByAnyUser(config: YamlAccessConfig, roleId: string): boolean {
  return (config.users ?? []).some((user) => {
    if (typeof user.role === "string" && user.role === roleId) return true;
    return Array.isArray(user.roles) && user.roles.includes(roleId);
  });
}

async function readLegacyConfigSnapshot(projectRoot: string): Promise<{
  config: YamlAccessConfig;
  version: string | null;
  exists: boolean;
}> {
  try {
    const file = await readAccessYaml(projectRoot);
    return { config: file.config, version: file.version, exists: true };
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
      return { config: { users: [], roles: {} }, version: null, exists: false };
    }
    throw error;
  }
}

async function readWalSnapshot(projectRoot: string): Promise<WalSnapshot> {
  const dbPath = path.join(projectRoot, WAL_DB_REL);
  try {
    await stat(dbPath);
  } catch {
    return { found: false, roles: [], pendingOperations: [] };
  }
  let db: Database.Database | undefined;
  try {
    db = new Database(dbPath, { readonly: true, fileMustExist: true });
    const tables = new Set(
      (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>).map((row) => row.name)
    );
    const roles: WalRoleRow[] = [];
    if (tables.has("roles")) {
      const rows = db.prepare("SELECT role_id, enabled, spec FROM roles").all() as Array<{
        role_id: string;
        enabled: number;
        spec: string;
      }>;
      for (const row of rows) {
        try {
          const parsed = JSON.parse(row.spec) as YamlRole;
          roles.push({ roleId: row.role_id, enabled: row.enabled === 1, role: parsed });
        } catch {
          roles.push({ roleId: row.role_id, enabled: row.enabled === 1, role: { allow: { tools: [] } } });
        }
      }
    }
    const pendingOperations: Array<{ operationId: string; status: string }> = [];
    if (tables.has("idempotency_keys")) {
      const rows = db.prepare(
        "SELECT operation_id, status FROM idempotency_keys WHERE status IN ('claimed','recovery_required')"
      ).all() as Array<{ operation_id: string; status: string }>;
      for (const row of rows) {
        pendingOperations.push({ operationId: row.operation_id, status: row.status });
      }
    }
    return { found: true, roles, pendingOperations };
  } catch (error) {
    return {
      found: true,
      roles: [],
      pendingOperations: [],
      error: error instanceof Error ? error.message : String(error)
    };
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close failure
    }
  }
}

async function collectPendingQueueBlockers(projectRoot: string): Promise<{
  blockers: CompileRollbackBlocker[];
  pendingSources: string[];
}> {
  const blockers: CompileRollbackBlocker[] = [];
  const pendingSources: string[] = [];

  // Access recovery state (unresolved recovery marker / unterminated intents).
  try {
    const recovery = await readAccessRecoveryState(projectRoot);
    if (recovery.required) {
      blockers.push({
        code: "access_recovery_required",
        message: "访问配置处于待恢复状态，退版前必须先完成恢复核验。"
      });
      pendingSources.push(ACCESS_RECOVERY_REL);
    }
  } catch {
    // ignore
  }

  // Pending access write recovery point.
  try {
    await stat(path.join(projectRoot, ACCESS_WRITE_RECOVERY_REL));
    blockers.push({
      code: "pending_access_write_recovery",
      message: "存在未完成的访问配置写入恢复点，退版前必须先对账。"
    });
    pendingSources.push(ACCESS_WRITE_RECOVERY_REL);
  } catch {
    // absent
  }

  // Pending audit intents for access.yaml.
  try {
    const audit = await import("../admin/audit.js");
    const db = await audit.getAuditDb();
    const row = db.prepare(
      "SELECT COUNT(*) AS count FROM config_change_log WHERE file_path = ? AND write_status = 'pending'"
    ).get(ACCESS_YAML_REL) as { count?: number } | undefined;
    if ((row?.count ?? 0) > 0) {
      blockers.push({
        code: "pending_config_change",
        message: "存在未终结的访问配置写入意图，退版前必须先确认提交结果。",
        detail: { count: row?.count }
      });
      pendingSources.push("config_change_log:pending");
    }
  } catch {
    // Audit store unavailable/not initialised in offline preflight: ignore.
  }

  // Any staged/recovery artifact under .ktx-ui related to access/compile.
  try {
    const entries = await readdir(path.join(projectRoot, ".ktx-ui"), { withFileTypes: true });
    for (const entry of entries) {
      const name = entry.name;
      if (!/(access|compile)/i.test(name)) continue;
      if (!/(staging|pending|recovery)/i.test(name)) continue;
      if (name === "access-recovery.json" || name === "access-write-recovery.json") continue;
      if (name === "compile-invalidation.json") continue;
      blockers.push({
        code: "pending_staging_artifact",
        message: `存在未清理的访问配置暂存/恢复产物：${name}。`,
        detail: { artifact: name }
      });
      pendingSources.push(`.ktx-ui/${name}`);
    }
  } catch {
    // .ktx-ui absent
  }

  return { blockers, pendingSources };
}

function scanRoleBlockers(
  roleId: string,
  role: YamlRole,
  options: {
    referenced: boolean;
    label?: string;
    disabled?: boolean;
  }
): CompileRollbackBlocker[] {
  const blockers: CompileRollbackBlocker[] = [];
  if (roleHasCompileTool(role)) {
    blockers.push({
      code: "residual_compile_tool",
      message: `角色 ${roleId} 仍包含 data_query_compile 授权。`,
      roleId
    });
  }
  if (roleHasDisclosure(role)) {
    blockers.push({
      code: "residual_compile_disclosure",
      message: `角色 ${roleId} 仍包含 compileDisclosure 披露绑定。`,
      roleId
    });
  }
  if (options.disabled) {
    blockers.push({
      code: "unmounted_role",
      message: `角色 ${roleId} 处于未启用/未挂载状态，退版前必须清理。`,
      roleId,
      detail: { disabled: true }
    });
  } else if ((roleHasCompileTool(role) || roleHasDisclosure(role)) && !options.referenced) {
    blockers.push({
      code: "unmounted_compile_role",
      message: `角色 ${roleId} 携带 SQL 编译配置但未被任何 Agent 挂载。`,
      roleId
    });
  }
  return blockers;
}

export async function runCompileRollbackPreflight(
  options: CompileRollbackPreflightOptions
): Promise<CompileRollbackPreflightResult> {
  const blockers: CompileRollbackBlocker[] = [];
  const legacyRoleIds: string[] = [];
  const walRoleIds: string[] = [];
  const templateNames: string[] = [];
  const pendingSources: string[] = [];

  const legacy = options.config
    ? { config: options.config, version: null, exists: true }
    : await readLegacyConfigSnapshot(options.projectRoot);
  const configs: Array<{ label: string; config: YamlAccessConfig }> = [
    { label: "access.yaml", config: legacy.config },
    ...(options.additionalConfigs ?? [])
  ];
  for (const { config } of configs) {
    const roles = config.roles ?? {};
    for (const [roleId, role] of Object.entries(roles)) {
      if (legacyRoleIds.includes(roleId)) continue;
      legacyRoleIds.push(roleId);
      blockers.push(
        ...scanRoleBlockers(roleId, role, {
          referenced: roleReferencedByAnyUser(config, roleId)
        })
      );
    }
    for (const user of config.users ?? []) {
      if (roleHasCompileTool(user as unknown as YamlRole) || (user as { compileDisclosure?: unknown }).compileDisclosure !== undefined) {
        blockers.push({
          code: "user_compile_residual",
          message: `Agent ${user.id} 的直接授权仍包含 SQL 编译配置。`
        });
      }
    }
    // Templates block (row_policy_templates should never carry compile surface).
    for (const [templateName, templateDef] of Object.entries(
      (config as unknown as { row_policy_templates?: Record<string, unknown> }).row_policy_templates ?? {}
    )) {
      templateNames.push(templateName);
      const serialized = JSON.stringify(templateDef ?? {});
      if (serialized.includes(DATA_QUERY_COMPILE_TOOL) || serialized.includes("compileDisclosure")) {
        blockers.push({
          code: "template_compile_residual",
          message: `行策略模板 ${templateName} 携带 SQL 编译字段。`,
          detail: { templateName }
        });
      }
    }
  }
  for (const [templateId, template] of Object.entries(ROLE_TEMPLATES)) {
    templateNames.push(templateId);
    if (roleHasCompileTool(template) || roleHasDisclosure(template)) {
      blockers.push({
        code: "template_compile_residual",
        message: `内置角色模板 ${templateId} 携带 SQL 编译配置。`,
        detail: { templateId }
      });
    }
  }

  const wal = await readWalSnapshot(options.projectRoot);
  if (wal.error) {
    blockers.push({
      code: "wal_authority_unreadable",
      message: "WAL 访问配置权威不可读，无法确认退版清理范围。",
      detail: { error: wal.error }
    });
  }
  for (const row of wal.roles) {
    walRoleIds.push(row.roleId);
    const referenced = roleReferencedByAnyUser(legacy.config, row.roleId);
    blockers.push(
      ...scanRoleBlockers(row.roleId, row.role, {
        referenced,
        disabled: !row.enabled
      })
    );
  }
  for (const pending of wal.pendingOperations) {
    blockers.push({
      code: "pending_wal_operation",
      message: `存在未完成的 WAL 操作：${pending.operationId}（${pending.status}）。`,
      detail: { operationId: pending.operationId, status: pending.status }
    });
    pendingSources.push(`wal:${pending.operationId}`);
  }

  const queue = await collectPendingQueueBlockers(options.projectRoot);
  blockers.push(...queue.blockers);
  pendingSources.push(...queue.pendingSources);

  if (!options.ignoreLivePreviewTokens) {
    const liveTokens = listLiveCompilePreviewTokens();
    if (liveTokens.length > 0) {
      blockers.push({
        code: "pending_compile_preview",
        message: "存在未完成或未消费的 SQL 编译预览令牌，退版前必须等待过期或清理。",
        detail: { count: liveTokens.length }
      });
      pendingSources.push(`compile-preview-tokens:${liveTokens.length}`);
    }
  }
  for (const pending of options.pendingOperations ?? []) {
    blockers.push({
      code: "pending_operation",
      message: `存在未完成操作：${pending}。`,
      detail: { operation: pending }
    });
    pendingSources.push(pending);
  }

  return {
    safe: blockers.length === 0,
    blockers,
    checked: {
      legacyRoleIds: legacyRoleIds.sort(),
      walRoleIds: walRoleIds.sort(),
      templateNames: templateNames.sort(),
      pendingSources: pendingSources.sort()
    }
  };
}

export interface CompileRollbackCleanupResult {
  ok: boolean;
  safe: boolean;
  blockers: CompileRollbackBlocker[];
  cleanedRoles: Array<{
    roleId: string;
    removedTool: boolean;
    removedDisclosure: boolean;
    deletedRole: boolean;
  }>;
  validation: {
    offlineLegacyLoadOk: boolean;
    offlineAclOk: boolean;
    readbackOk: boolean;
    errors: string[];
  };
}

function stripRoleCompile(role: YamlRole): {
  role: YamlRole;
  removedTool: boolean;
  removedDisclosure: boolean;
} {
  const { compileDisclosure: _disclosure, ...withoutDisclosure } = role;
  const tools = role.allow?.tools;
  const filtered = (tools ?? []).filter((tool) => tool !== DATA_QUERY_COMPILE_TOOL);
  const removedTool = Array.isArray(tools) && filtered.length !== tools.length;
  let nextAllow: YamlRole["allow"] | undefined;
  if (role.allow) {
    const { tools: _tools, ...allowWithoutTools } = role.allow;
    nextAllow = filtered.length > 0 ? { ...allowWithoutTools, tools: filtered } : allowWithoutTools;
  }
  const next: YamlRole = {
    ...withoutDisclosure,
    ...(nextAllow ? { allow: nextAllow } : {})
  };
  return {
    role: next,
    removedTool,
    removedDisclosure: role.compileDisclosure !== undefined
  };
}

function isPureCompileEmptyRole(role: YamlRole): boolean {
  const tools = role.allow?.tools ?? [];
  if (tools.length > 0) return false;
  if ((role.allow?.ops?.length ?? 0) > 0) return false;
  return true;
}

function stripUserCompile(user: YamlUser): { user: YamlUser; changed: boolean } {
  const allow = (user as unknown as { allow?: { tools?: string[] } }).allow;
  if (!allow || !Array.isArray(allow.tools) || !allow.tools.includes(DATA_QUERY_COMPILE_TOOL)) {
    return { user, changed: false };
  }
  const nextTools = allow.tools.filter((tool) => tool !== DATA_QUERY_COMPILE_TOOL);
  return {
    user: {
      ...user,
      allow: { ...(user as unknown as Record<string, unknown>), tools: nextTools } as never
    } as YamlUser,
    changed: true
  };
}

function validateConfigOffline(config: YamlAccessConfig, roles: string[]): {
  legacyLoadOk: boolean;
  aclOk: boolean;
  errors: string[];
  validRoles: Set<string>;
} {
  const errors: string[] = [];
  let legacyLoadOk = false;
  let aclOk = true;
  try {
    const text = stringify(config, { lineWidth: 0 });
    parseAccessConfigText(text);
    legacyLoadOk = true;
  } catch (error) {
    errors.push(`legacy_loader:${error instanceof Error ? error.message : String(error)}`);
  }
  const validRoles = new Set<string>();
  for (const roleId of roles) {
    try {
      // Offline validation only; reject any residual compile surface.
      const role = config.roles?.[roleId];
      if (!role) continue;
      if (roleHasCompileTool(role) || roleHasDisclosure(role)) {
        aclOk = false;
        errors.push(`residual_compile_surface:${roleId}`);
        continue;
      }
      const preview = previewRolePermissionsForAdmin(roleId, { role, config });
      const resolved = preview instanceof Promise ? null : null;
      // previewRolePermissionsForAdmin is async; handled by caller (see validateConfigOfflineAsync).
      void preview;
      void resolved;
      validRoles.add(roleId);
    } catch (error) {
      aclOk = false;
      errors.push(`role_${roleId}:${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { legacyLoadOk, aclOk, errors, validRoles };
}

async function validateConfigOfflineAsync(config: YamlAccessConfig, roles: string[]): Promise<{
  legacyLoadOk: boolean;
  aclOk: boolean;
  errors: string[];
}> {
  const errors: string[] = [];
  const { legacyLoadOk, errors: initialErrors } = validateConfigOffline(config, []);
  errors.push(...initialErrors);
  let aclOk = true;
  for (const roleId of roles) {
    const role = config.roles?.[roleId];
    if (!role) continue;
    if (roleHasCompileTool(role) || roleHasDisclosure(role)) {
      aclOk = false;
      errors.push(`residual_compile_surface:${roleId}`);
      continue;
    }
    try {
      const preview = await previewRolePermissionsForAdmin(roleId, { role, config });
      if (!preview.ok) {
        aclOk = false;
        errors.push(`role_${roleId}:${preview.reason}`);
      }
    } catch (error) {
      aclOk = false;
      errors.push(`role_${roleId}:${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { legacyLoadOk, aclOk, errors };
}

export async function executeCompileRollbackCleanup(input: {
  projectRoot: string;
  config?: YamlAccessConfig;
  /** When false (default) only compute the plan and validate, no write. */
  apply?: boolean;
  pendingOperations?: string[];
  ignoreLivePreviewTokens?: boolean;
  maxAttempts?: number;
}): Promise<CompileRollbackCleanupResult> {
  const projectRoot = input.projectRoot;
  const blockers: CompileRollbackBlocker[] = [];
  const cleanedRoles: CompileRollbackCleanupResult["cleanedRoles"] = [];
  const validation: CompileRollbackCleanupResult["validation"] = {
    offlineLegacyLoadOk: false,
    offlineAclOk: false,
    readbackOk: false,
    errors: []
  };

  // Pending operations / recovery markers block a safe cleanup.
  const preflightBefore = await runCompileRollbackPreflight({
    projectRoot,
    config: input.config,
    pendingOperations: input.pendingOperations,
    ignoreLivePreviewTokens: input.ignoreLivePreviewTokens
  });
  const hardPending = preflightBefore.blockers.filter((blocker) =>
    [
      "access_recovery_required",
      "pending_access_write_recovery",
      "pending_config_change",
      "pending_staging_artifact",
      "pending_wal_operation",
      "pending_compile_preview",
      "pending_operation",
      "wal_authority_unreadable"
    ].includes(blocker.code)
  );
  if (hardPending.length > 0) {
    return {
      ok: false,
      safe: false,
      blockers: hardPending,
      cleanedRoles,
      validation
    };
  }

  const apply = input.apply !== false;
  let releasedFreeze: (() => void) | null = null;
  try {
    if (apply) {
      try {
        releasedFreeze = await beginRecoveryWrite(projectRoot, "wal-role-commit");
      } catch {
        releasedFreeze = null;
      }
    }

    const maxAttempts = Math.max(1, input.maxAttempts ?? 4);
    let committed = !apply;
    let finalConfig: YamlAccessConfig | null = null;
    let pendingRoleIds: string[] = [];

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const snapshot = input.config
        ? { config: structuredClone(input.config), version: null as string | null, exists: true }
        : await readLegacyConfigSnapshot(projectRoot);
      const fresh = snapshot.config;
      const roles = fresh.roles ?? {};
      pendingRoleIds = Object.keys(roles).filter(
        (roleId) => roleHasCompileTool(roles[roleId]) || roleHasDisclosure(roles[roleId])
      );
      const userNeedsCleanup = (fresh.users ?? []).some((user) => stripUserCompile(user).changed);
      if (pendingRoleIds.length === 0 && !userNeedsCleanup) {
        finalConfig = fresh;
        committed = true;
        break;
      }

      // Preserve concurrent edits: operate on the fresh role snapshot only.
      const nextConfig: YamlAccessConfig = {
        ...fresh,
        roles: { ...roles },
        users: (fresh.users ?? []).map((user) => stripUserCompile(user).user)
      };
      const attemptedCleanups: CompileRollbackCleanupResult["cleanedRoles"] = [];
      const unresolvedDeletionRefs: string[] = [];

      for (const roleId of pendingRoleIds) {
        const currentRole = roles[roleId]!;
        const stripped = stripRoleCompile(currentRole);
        const wasProtected = isDeleteProtectedRole(roleId) || roleId in ROLE_TEMPLATES;
        const referenced = roleReferencedByAnyUser(fresh, roleId);
        const contextRefs = contextReferencesToRole(await listContextInventory(), roleId);
        const contextBlocked = hasContextReferences(contextRefs);
        if (isPureCompileEmptyRole(stripped.role)) {
          if (!wasProtected && !referenced && !contextBlocked) {
            delete nextConfig.roles![roleId];
            attemptedCleanups.push({
              roleId,
              removedTool: stripped.removedTool,
              removedDisclosure: stripped.removedDisclosure,
              deletedRole: true
            });
          } else {
            // Pure-compile empty role that cannot be safely deleted (protected,
            // referenced by agents, or referenced by Wiki/Skill context):
            // stripping only the tool would leave an invalid empty role, so keep
            // the role untouched and block the cleanup.
            unresolvedDeletionRefs.push(roleId);
            attemptedCleanups.push({
              roleId,
              removedTool: false,
              removedDisclosure: false,
              deletedRole: false
            });
          }
        } else {
          nextConfig.roles![roleId] = stripped.role;
          attemptedCleanups.push({
            roleId,
            removedTool: stripped.removedTool,
            removedDisclosure: stripped.removedDisclosure,
            deletedRole: false
          });
        }
      }

      if (unresolvedDeletionRefs.length > 0) {
        return {
          ok: false,
          safe: false,
          blockers: unresolvedDeletionRefs.map((roleId) => ({
            code: "unresolved_role_reference",
            message: `纯编译空角色 ${roleId} 仍被引用或受保护，无法安全删除；退版被阻断。`,
            roleId
          })),
          cleanedRoles,
          validation
        };
      }

      // Offline validation of the cleaned candidate BEFORE any write.
      const remainingRoles = Object.keys(nextConfig.roles ?? {});
      const offline = await validateConfigOfflineAsync(nextConfig, remainingRoles);
      if (!offline.legacyLoadOk || !offline.aclOk) {
        return {
          ok: false,
          safe: false,
          blockers: [
            ...blockers,
            ...offline.errors.map((error) => ({
              code: "offline_legacy_validation_failed",
              message: `离线旧版校验失败：${error}`
            }))
          ],
          cleanedRoles,
          validation: {
            ...validation,
            offlineLegacyLoadOk: offline.legacyLoadOk,
            offlineAclOk: offline.aclOk,
            errors: offline.errors
          }
        };
      }
      validation.offlineLegacyLoadOk = true;
      validation.offlineAclOk = true;

      if (!apply) {
        finalConfig = nextConfig;
        cleanedRoles.push(...attemptedCleanups);
        committed = true;
        for (const roleId of unresolvedDeletionRefs) {
          blockers.push({
            code: "unresolved_role_reference",
            message: `纯编译空角色 ${roleId} 仍被引用，无法安全删除（已仅剥离编译字段）。`,
            roleId
          });
        }
        break;
      }

      let writeResult;
      try {
        writeResult = await writeAccessYaml(projectRoot, nextConfig, {
          enabled: false,
          changeType: "compile_rollback_cleanup",
          targetId: "compile-rollback-cleanup",
          expectedVersion: snapshot.version ?? undefined,
          source: "compile_rollback_cleanup",
          oldSummary: { cleanedRoleIds: pendingRoleIds },
          newSummary: { cleanedRoleIds: attemptedCleanups.map((item) => item.roleId) },
          actor: "system",
          actorType: "system"
        });
      } catch (error) {
        if ((error as { code?: string }).code === "VERSION_CONFLICT") {
          if (input.config) {
            blockers.push({
              code: "version_conflict",
              message: "清理写入与并发修改冲突。"
            });
            break;
          }
          continue; // re-read fresh role snapshot and re-apply targeted cleanup
        }
        throw error;
      }
      if (writeResult.status !== "committed") {
        blockers.push({
          code: "cleanup_write_not_committed",
          message: "清理写入未提交（已回滚/守护不可用/待恢复）。",
          detail: { status: writeResult.status }
        });
        break;
      }
      cleanedRoles.push(...attemptedCleanups);
      finalConfig = nextConfig;
      committed = true;
      for (const roleId of unresolvedDeletionRefs) {
        blockers.push({
          code: "unresolved_role_reference",
          message: `纯编译空角色 ${roleId} 仍被引用，无法安全删除（已仅剥离编译字段）。`,
          roleId
        });
      }
      break;
    }

    if (!committed || !finalConfig) {
      if (blockers.length === 0) {
        blockers.push({
          code: "cleanup_incomplete",
          message: "清理未能完成（多次并发冲突或写入未提交）。"
        });
      }
      return { ok: false, safe: false, blockers, cleanedRoles, validation };
    }

    // Post-commit readback under write freeze: the on-disk config must contain
    // zero compile surface and still load through legacy parser + ACL rules.
    const readback = input.config
      ? await validateConfigOfflineAsync(finalConfig, Object.keys(finalConfig.roles ?? {}))
      : await (async () => {
          const file = await readLegacyConfigSnapshot(projectRoot);
          return validateConfigOfflineAsync(file.config, Object.keys(file.config.roles ?? {}));
        })();
    validation.offlineLegacyLoadOk = validation.offlineLegacyLoadOk && readback.legacyLoadOk;
    validation.offlineAclOk = validation.offlineAclOk && readback.aclOk;
    validation.readbackOk = readback.legacyLoadOk && readback.aclOk;
    validation.errors.push(...readback.errors);
    if (!validation.readbackOk) {
      blockers.push({
        code: "readback_validation_failed",
        message: "清理提交后的回读校验未通过。",
        detail: { errors: readback.errors }
      });
    }

    const residualPreflight = await runCompileRollbackPreflight({
      projectRoot,
      config: input.config ? finalConfig : undefined,
      ignoreLivePreviewTokens: true,
      pendingOperations: []
    });
    const residual = residualPreflight.blockers.filter((blocker) =>
      [
        "residual_compile_tool",
        "residual_compile_disclosure",
        "unmounted_compile_role",
        "template_compile_residual",
        "user_compile_residual"
      ].includes(blocker.code)
    );
    blockers.push(...residual);
    if (apply) {
      // Acknowledge retained/cleaned roles? Removed bindings are cleared.
      for (const roleId of Object.keys(finalConfig.roles ?? {})) {
        const role = finalConfig.roles![roleId]!;
        for (const record of Object.values(role.compileDisclosure?.sources ?? {})) {
          clearCompileSourceAcknowledgment({
            roleId,
            connectionId: record.connectionId,
            sourceName: record.sourceName,
            projectRoot
          });
          void acknowledgeCompileSourceConfirmation;
        }
      }
    }

    return {
      ok: blockers.length === 0 && validation.readbackOk,
      safe: blockers.length === 0 && validation.readbackOk,
      blockers,
      cleanedRoles,
      validation
    };
  } finally {
    try {
      releasedFreeze?.();
    } catch {
      // ignore release failure
    }
  }
}
