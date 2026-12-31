/** REQ-0177. A delegated write can only replace an explicit data-only role or
 * attach/detach a named static policy. The native access publisher owns the
 * only file effect, runtime activation and rollback. */
import path from "node:path";
import { z } from "zod";
import { ACCESS_YAML_REL, readAccessYaml, runInAccessPublishWindow, type YamlRole, type YamlUser } from "../admin/access-config.js";
import { roleIsAllEnabledWidePackage, widePackageOptionsFromConnections } from "../admin/all-enabled-wide-package.js";
import { isBuiltinTemplateRoleId, isDeleteProtectedRole } from "../admin/role-templates.js";
import { readAccessRecoveryState } from "../access-recovery.js";
import { loadAdminsConfig, withAdminsWrite } from "../auth/admins-store.js";
import { delegationSnapshot, type DutyScope } from "../auth/duty-policy.js";
import { isTelemetryConnectionId } from "../../src/lib/builtinIds.js";
import { canonicalizeToolName } from "../mcp/tool-registry.js";
import { readConnections } from "../project.js";
import { computeAccessConfigDigest, getPolicyRuntimeStatus, previewRolePermissionsForAdmin, previewAgentPermissionsForAdmin, resolveRoleIds } from "../proxy/acl.js";
import { isTokenRevoked } from "../proxy/audit.js";
import { createConfirmedTokenHashResolver, resolveAccessConfigPath, type AccessConfig } from "../proxy/identity.js";
import { getOpsToolSpec } from "./control-plane.js";
import { ordinaryRoles } from "./delegated-governance.js";
import { computePlanDigest, runOpsCommit, runOpsPreview, type OpsGroupContext, type OpsPlan, type OpsToolAdapter } from "./ops-batch.js";
import { opsDeny, opsOk } from "./ops-envelope.js";
import { collectOpsGrants, matchOpsGrantForTarget } from "./ops-grants.js";
import { getOpsDatabase, loadOperationMembers, loadOperationRow, loadPlanRow, operationKey, planDigestOf } from "./ops-idempotency.js";
import { recoverPending } from "./ops-recovery.js";
import type { OpsToolInvocation } from "./ops-tools.js";
import { DATA_QUERY_COMPILE_TOOL } from "../compile/constants.js";

const roleName = "gov_role_apply", rowName = "gov_row_policy_apply";
export const roleToolNames = [roleName, rowName];
const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const name = z.string().regex(/^[\p{Letter}\p{Number}_-]{1,128}$/u);
const source = z.string().regex(/^[\p{Letter}\p{Number}_-]+\.[\p{Letter}\p{Number}_-]+$/u);
const dataTools = ["data_query_run", "data_schema_get", "data_catalog_list", "data_query_explain"];
const selector = z.object({ connection: identifier, schema: name, names: z.array(name).min(1).max(500),
  row_access: z.literal("all").optional() }).strict();
const dataRole = z.object({
  description: z.string().max(512).optional(), permission_model_version: z.literal(2).optional(),
  allow: z.object({ connections: z.array(identifier).min(1).max(64), tools: z.array(identifier).min(1).max(16),
    tableSelectors: z.array(selector).min(1).max(500) }).strict()
}).strict();
const storedRole = dataRole.extend({ allow: dataRole.shape.allow.extend({
  tableSelectors: z.array(selector.extend({ row_access: z.enum(["scoped","all"]).optional(),
    row_policy: z.object({ template: identifier }).strict().optional() })).min(1)
}) });
const confirmation = { target_id: identifier, dry_run: z.boolean().default(true), plan_id: z.string().min(1).optional(),
  confirm_digest: z.string().min(1).optional(), idempotency_key: z.string().optional() };
const roleRequest = z.object({ ...confirmation, action: z.enum(["create","update"]),
  role: dataRole.optional(), copy_from: identifier.optional() }).strict();
const rowRequest = z.object({ ...confirmation, action: z.enum(["bind","unbind"]),
  connection_id: identifier, source, template: identifier }).strict();
type Request = z.infer<typeof roleRequest> | z.infer<typeof rowRequest>;
export function roleDescriptors() {
  return roleToolNames.map(tool => ({ name: tool, description: getOpsToolSpec(tool)!.description,
    inputSchema: z.toJSONSchema(tool === roleName ? roleRequest : rowRequest, { io: "input", target: "draft-7" }) }));
}
const denied = () => opsDeny("ops_grant_unmatched", undefined, "请由所有者核对受托角色、全部引用助手、来源与工具。高危授权请在管理页面办理。");
const stale = () => opsDeny("ops_plan_stale", undefined, "角色、引用助手或授权已变化，请重新预演。");
const unavailable = () => opsDeny("ops_authority_unavailable", { retryable: true }, "暂时无法确认权限或操作结果，请用原操作号复核。");
const reserved = (id: string) => isBuiltinTemplateRoleId(id) || isDeleteProtectedRole(id) || id in Object.prototype;
const unique = (ids: string[]) => ids.length === new Set(ids).size;
const compactDigest = (value: unknown) => planDigestOf(JSON.parse(JSON.stringify(value)));

/** Called when issuing a new authority. Never invalidate historical site files
 * by narrowing the parser for unrelated or already revoked delegations. */
export function validRoleCeiling(scope: DutyScope, tool: string) {
  return !!scope.object_keys?.length && scope.object_keys.every(id => scope.role_ids?.includes(id) && !reserved(id))
    && !!scope.connection_ids?.length && !scope.connection_ids.some(c => isTelemetryConnectionId(c.toLowerCase()))
    && !!scope.allowed_sources?.length
    && scope.allowed_sources.every(s => source.safeParse(s.source).success && scope.connection_ids?.includes(s.connection_id)
      && dataTools.includes(s.capability))
    && unique(scope.allowed_sources.map(s => JSON.stringify([s.connection_id, s.source, s.capability])))
    && (tool !== rowName || !!scope.allowed_row_policy_templates?.length);
}

export async function currentRoleSources(scope: DutyScope) {
  const { loadSourceMapSnapshot, loadEnabledTablesByConnection } = await import("../proxy/acl.js");
  const [map, enabled] = await Promise.all([loadSourceMapSnapshot({ fresh: true }), loadEnabledTablesByConnection()]);
  if (map.compileError) return false;
  const current = new Set<string>();
  for (const entry of map.forward.values()) {
    if (!enabled.get(entry.connectionId)?.has(entry.physicalTable)) continue;
    const ref = entry.schema + "." + entry.sourceName;
    if (entry.physicalTable === entry.sourceName || entry.physicalTable === ref)
      current.add(entry.connectionId + "|" + ref);
  }
  return scope.allowed_sources?.every(s => current.has(s.connection_id + "|" + s.source));
}

function projectRole(raw: YamlRole, scope: DutyScope, allowScoped: boolean) {
  const result = storedRole.safeParse(raw);
  if (!result.success) return null;
  const { allow } = result.data;
  const tools = allow.tools.map(canonicalizeToolName);
  if (!unique(tools) || !unique(allow.connections) || !tools.every(t => dataTools.includes(t))) return null;
  const sources: Array<{ connection_id: string; source: string; template: string | null }> = [];
  for (const item of allow.tableSelectors) {
    const { connection, schema, names, row_policy } = item;
    if (!allow.connections.includes(connection) || !scope.connection_ids?.includes(connection)) return null;
    if ((item.row_access === "scoped") !== !!row_policy ||
        (row_policy && (!allowScoped || !scope.allowed_row_policy_templates?.includes(row_policy.template)))) return null;
    for (const table of names) {
      const ref = schema + "." + table;
      if (!tools.every(tool => scope.allowed_sources?.some(s =>
        s.connection_id === connection && s.source === ref && s.capability === tool))) return null;
      sources.push({ connection_id: connection, source: ref, template: row_policy?.template ?? null });
    }
  }
  if (!allow.connections.every(id => sources.some(s => s.connection_id === id)) ||
      !unique(sources.map(s => s.connection_id + "|" + s.source))) return null;
  return { tools, sources };
}

function rowChange(before: YamlRole, target: z.infer<typeof rowRequest>) {
  const parsed = storedRole.safeParse(before);
  if (!parsed.success) return null;
  const role = parsed.data;
  let matched = false;
  const updated = [];
  for (const item of role.allow.tableSelectors) {
    const table = item.names.find(n => target.source === item.schema + "." + n);
    if (!table || item.connection !== target.connection_id) { updated.push(item); continue; }
    if (matched || (target.action === "bind" ? item.row_policy : item.row_policy?.template !== target.template)) return null;
    matched = true;
    const rest = item.names.filter(n => n !== table);
    if (rest.length) updated.push({ ...item, names: rest });
    updated.push({ connection: item.connection, schema: item.schema, names: [table],
      ...(target.action === "bind" ? { row_access: "scoped" as const, row_policy: { template: target.template } }
        : { row_access: "all" as const }) });
  }
  role.allow.tableSelectors = updated;
  return matched ? role : null;
}

type Wide = ReturnType<typeof widePackageOptionsFromConnections>;
function wideUnion(roles: Record<string, YamlRole>, ids: string[], wide: Wide) {
  return ids.some(id => roleIsAllEnabledWidePackage(id, roles[id], wide)) ||
    roleIsAllEnabledWidePackage("combined", { allow: {
      connections: ids.flatMap(id => roles[id]?.allow?.connections ?? []),
      tableSelectors: ids.flatMap(id => roles[id]?.allow?.tableSelectors ?? [])
    } }, wide);
}

function roleTouchesCompile(role: YamlRole | undefined): boolean {
  if (!role) return false;
  return (role.allow?.tools ?? []).includes(DATA_QUERY_COMPILE_TOOL) || role.compileDisclosure !== undefined;
}

/** Only a description change is allowed via gov_role_apply on a compile role. */
function isCompileDescriptionOnlyUpdate(before: YamlRole, candidate: YamlRole): boolean {
  if (roleTouchesCompile(candidate) && (candidate.allow?.tools ?? []).includes(DATA_QUERY_COMPILE_TOOL)) {
    // target.role in the strict request schema never carries compile tool for
    // a normal update unless the caller explicitly sent it; compare surface.
  }
  const strip = (role: YamlRole): Record<string, unknown> => {
    const { description: _description, compileDisclosure: _compileDisclosure, ...rest } = role as YamlRole & { compileDisclosure?: unknown };
    return rest;
  };
  if (compactDigest(strip(before)) !== compactDigest(strip(candidate))) return false;
  if (typeof candidate.description !== "string" && candidate.description !== undefined) return false;
  return candidate.description !== before.description;
}

/** Project a compile-preserving role for delegated description-only edits. */
function compileProjectRole(raw: YamlRole, scope: DutyScope): { tools: string[]; sources: Array<{ connection_id: string; source: string; template: string | null }> } | null {
  const allow = raw.allow;
  if (!allow || !Array.isArray(allow.tools) || !Array.isArray(allow.connections) || !Array.isArray(allow.tableSelectors)) return null;
  const tools = allow.tools.map(tool => canonicalizeToolName(tool));
  if (!unique(tools)) return null;
  if (!tools.every(tool => tool === DATA_QUERY_COMPILE_TOOL || dataTools.includes(tool))) return null;
  if (!allow.connections.every(id => scope.connection_ids?.includes(id))) return null;
  const sources: Array<{ connection_id: string; source: string; template: string | null }> = [];
  for (const item of allow.tableSelectors as Array<{ connection?: string; schema?: string; names?: string[]; prefix?: string; row_policy?: { template?: string } }>) {
    if (!item || typeof item.connection !== "string" || typeof item.schema !== "string" || !Array.isArray(item.names) || item.names.length === 0 || item.prefix !== undefined) return null;
    if (!allow.connections.includes(item.connection)) return null;
    const template = item.row_policy?.template;
    if (template !== undefined && (!scope.allowed_row_policy_templates?.includes(template))) return null;
    for (const table of item.names) {
      if (typeof table !== "string" || !table) return null;
      sources.push({ connection_id: item.connection, source: item.schema + "." + table, template: template ?? null });
    }
  }
  if (sources.length === 0 || !unique(sources.map(s => s.connection_id + "|" + s.source))) return null;
  return { tools, sources };
}

type Verified = {
  access: Awaited<ReturnType<typeof readAccessYaml>>;
  grants: ReturnType<typeof collectOpsGrants>;
  impacted: YamlUser[];
  prior: NonNullable<ReturnType<typeof projectRole>>;
  next: NonNullable<ReturnType<typeof projectRole>>;
  after: YamlRole;
  proof: string;
  binding: string;
  ticket: { delegation_id: string; issuer_account_uid: string; subject_account_uid?: string };
  delegatedFrom: string | null;
};

/**
 * REQ-0377 T3 — compile governance decision for delegated role writes.
 * Only a version-protected description-only update is allowed on a compile
 * role (server preserves the compile tool/sources and compileDisclosure
 * verbatim). Any grant/revoke/scope change must go through the Admin API/WebUI.
 */
export function evaluateDelegatedCompileChange(input: {
  toolName: string;
  before: YamlRole | undefined;
  candidate: YamlRole | undefined;
  copySourceRole?: YamlRole;
  copyId?: string;
  hasTemplate: boolean;
  action?: string;
}): { kind: "none" } | { kind: "deny" } | { kind: "description_only"; role: YamlRole } {
  if (input.toolName !== roleName) return { kind: "none" };
  const beforeTouches = roleTouchesCompile(input.before);
  const sourceTouches = roleTouchesCompile(input.copySourceRole);
  const candidateTouches = input.candidate
    ? (input.candidate.allow?.tools ?? []).includes(DATA_QUERY_COMPILE_TOOL) ||
      input.candidate.compileDisclosure !== undefined
    : false;
  if (!beforeTouches && !sourceTouches && !candidateTouches) return { kind: "none" };
  if (
    input.copyId ||
    input.hasTemplate ||
    input.action !== "update" ||
    !input.before ||
    !input.candidate
  ) {
    return { kind: "deny" };
  }
  if (!isCompileDescriptionOnlyUpdate(input.before, input.candidate)) return { kind: "deny" };
  return {
    kind: "description_only",
    role: {
      ...input.before,
      description: input.candidate.description,
      ...(input.before.compileDisclosure ? { compileDisclosure: input.before.compileDisclosure } : {})
    }
  };
}

async function authorize(input: OpsToolInvocation, target: Request, replay = false): Promise<Verified | { compileChangeDenied: true } | null> {
  const { projectRoot, userId, tokenHash, toolName } = input;
  const id = target.target_id;
  if (reserved(id) || !tokenHash || input.authority || input.dataPlane ||
      await resolveAccessConfigPath() !== path.resolve(projectRoot, ACCESS_YAML_REL)) return null;
  const access = await readAccessYaml(projectRoot);
  const roles = access.config.roles ?? {};
  const config = access.config as AccessConfig;
  const subject = config.users.find(u => u.id === userId);
  if (!subject || !unique(config.users.map(u => u.id))) return null;
  const assigned = resolveRoleIds(subject);
  if (!assigned.ok || assigned.roleIds.includes(id)) return null;
  const before = roles[id];
  if (!replay && (target.action === "create") === !!before) return null;
  const copyId = "copy_from" in target && target.copy_from;
  if (copyId && (reserved(copyId) || assigned.roleIds.includes(copyId) || copyId === id)) return null;
  let after: YamlRole | undefined = replay
    ? before
    : "template" in target
      ? (before ? (rowChange(before, target) ?? undefined) : undefined)
      : copyId
        ? roles[copyId]
        : (target.role as YamlRole | undefined);
  let compileDescriptionOnly = false;
  if (toolName === roleName) {
    const compileDecision = evaluateDelegatedCompileChange({
      toolName,
      before,
      candidate: after,
      copySourceRole: copyId ? roles[copyId] : undefined,
      copyId: typeof copyId === "string" ? copyId : undefined,
      hasTemplate: "template" in target,
      action: target.action
    });
    if (compileDecision.kind === "deny") return { compileChangeDenied: true };
    if (compileDecision.kind === "description_only") {
      after = compileDecision.role;
      compileDescriptionOnly = true;
    }
  }
  if (!after || (!replay && before && compactDigest(before) === compactDigest(after))) return null;
  const connectionIds = [...(before?.allow?.connections ?? []), ...after.allow?.connections ?? []];
  const grants = collectOpsGrants(config, assigned.roleIds).filter(g => g.actions?.includes(target.action)
    && (!g.connections || connectionIds.every(c => g.connections!.includes(c))));
  if (!matchOpsGrantForTarget(grants, getOpsToolSpec(toolName)!, "").matched) return null;
  const impacted: YamlUser[] = [];
  for (const user of access.config.users) {
    const resolved = resolveRoleIds(user);
    if (!resolved.ok) return null;
    if (resolved.roleIds.includes(id)) impacted.push(user);
  }
  if (impacted.length && !before) return null;
  const wide = widePackageOptionsFromConnections(await readConnections(projectRoot));
  if (!wide.businessConnectionIds.length || roleIsAllEnabledWidePackage(id, before, wide) ||
      roleIsAllEnabledWidePackage(id, after, wide)) return null;
  const admins = await loadAdminsConfig({ projectRoot, fresh: true });
  if (await isTokenRevoked(tokenHash)) return null;
  const principal = createConfirmedTokenHashResolver(config, [])(tokenHash);
  if (!principal.ok || principal.identity.userId !== userId) return null;
  const policy = delegationSnapshot(admins);
  const tickets = policy.authorize(subject, {
    capability_id: toolName, action: target.action, view: "change", object_key: id
  });
  for (const ticket of tickets) {
    const { scope } = ticket;
    if (!validRoleCeiling({ ...scope, object_keys: [id] }, toolName) || (copyId && !scope.role_ids?.includes(copyId))) continue;
    if ("template" in target && !scope.allowed_row_policy_templates?.includes(target.template)) continue;
    const prior = before
      ? (compileDescriptionOnly ? compileProjectRole(before, scope) : projectRole(before, scope, toolName === rowName))
      : null;
    const next = compileDescriptionOnly ? compileProjectRole(after, scope) : projectRole(after, scope, toolName === rowName);
    if (!next || (before && !prior)) continue;
    if (impacted.some(user => {
      const ids = ordinaryRoles(config, user as AccessConfig["users"][number], scope);
      return !scope.agent_ids?.includes(user.id) || !ids || wideUnion(roles, ids, wide) || wideUnion({ ...roles, [id]: after }, ids, wide);
    })) continue;
    const binding = planDigestOf({ actor: userId, generation: subject.object_generation,
      delegation: ticket.delegation_id, revision: ticket.revision, target: id, toolName, action: target.action });
    const proof = planDigestOf({ binding, policy: policy.stamp, version: access.version, wide });
    return { access, grants, impacted, prior: prior as NonNullable<ReturnType<typeof projectRole>>, next, after, proof, binding, ticket,
      delegatedFrom: ticket.subject_account_uid ?? null };
  }
  return null;
}


type Prepared = {
  input: OpsToolInvocation;
  target: Request;
  auth: Verified;
  requestDigest: string;
  preparedWrite: NonNullable<Awaited<ReturnType<typeof import("../admin/roles.js").prepareDelegatedRoleWrite>>>;
};
async function checkCompiled(auth: Verified, id: string, prepared: Prepared["preparedWrite"]) {
  const config = prepared.candidate as AccessConfig;
  const result = await previewRolePermissionsForAdmin(id, { config, role: prepared.role });
  if (!result.ok || result.permissions.sources.length !== auth.next.sources.length) return false;
  // Require an exact hit for every declared selector. The ordinary compiler
  // permits a partial name match and source aliases. A ticket does not.
  if (!auth.next.sources.every(s => result.permissions.sources.some(t => s.connection_id === t.connectionId &&
      s.source === t.schema + "." + t.sourceName && s.source === (t.table.includes(".") ? t.table : t.schema + "." + t.table)))) return false;
  for (const user of auth.impacted) {
    const permission = await previewAgentPermissionsForAdmin(user as AccessConfig["users"][number], { roleOverrides: config.roles });
    if (!permission.ok) return false;
  }
  return true;
}

const requestId = (ctx: OpsGroupContext) => "role-write:" + planDigestOf(ctx.executionId);
async function verifiedTerminal(ctx: OpsGroupContext): Promise<"succeeded" | "failed" | "unknown"> {
  if ((await readAccessRecoveryState(ctx.projectRoot)).required) return "unknown";
  const member = ctx.members[0];
  const rows = (await getOpsDatabase()).prepare(
    "SELECT write_status FROM config_change_log WHERE request_id = ? AND file_path = ? AND actor = ? AND actor_type = 'mcp_control_plane' AND target_id = ?"
  ).all(requestId(ctx), ACCESS_YAML_REL, ctx.actor, member.id) as { write_status: string }[];
  if (rows.length !== 1) return "unknown";
  if (rows[0].write_status === "rolled_back") return "failed";
  if (rows[0].write_status !== "committed") return "unknown";
  const { config } = await readAccessYaml(ctx.projectRoot);
  const status = getPolicyRuntimeStatus();
  const role = config.roles?.[member.id];
  if (!role || compactDigest(role) !== member.payload.afterDigest || status.degradedGlobal ||
      status.accessConfigDigest !== computeAccessConfigDigest(config as AccessConfig)) return "unknown";
  return "succeeded";
}

function previewAfter(auth: Verified, write: Prepared["preparedWrite"]) {
  return { ...auth.next, affected_agent_ids: auth.impacted.map(u => u.id).sort(), warnings: write.warnings };
}
function adapterFor(toolName: string, prepared?: Prepared): OpsToolAdapter {
  let reversible = false;
  const audit = { filePath: "ops/role-governance", changeType: toolName === rowName ? "row_policy_update" : "role_patch",
    assetKind: "governance" as const };
  return {
    toolName, operationAudit: () => audit,
    parseTargets: args => [(toolName === rowName ? rowRequest : roleRequest).parse(args).target_id],
    targetId: target => String(target), connectionId: () => "",
    async buildPlan() {
      if (!prepared) throw new Error("missing_authority");
      const { auth, target, preparedWrite, requestDigest } = prepared;
      const id = target.target_id;
      return {
        perTarget: [{ id, groupId: "role", connectionId: "", writeSet: ["role_governance"],
          payload: { proof: auth.proof, binding: auth.binding, requestDigest, afterDigest: compactDigest(preparedWrite.role),
            compileDigest: preparedWrite.compileDigest },
          before: auth.prior ?? { exists: false }, after: previewAfter(auth, preparedWrite), blockers: [],
          audit: { ...audit, targetId: id } }],
        groups: [{ id: "role", memberIds: [id], sharedFiles: ["role_governance"] }]
      };
    },
    async executeGroup(ctx) {
      if (!prepared || ctx.members.length !== 1 || ctx.members[0].payload.proof !== prepared.auth.proof)
        throw new Error("ops_plan_stale");
      const { input, target, auth, preparedWrite } = prepared;
      try {
        const result = await preparedWrite.persist(ctx.projectRoot, {
          tool: toolName, delegationId: auth.ticket.delegation_id, issuerUid: auth.ticket.issuer_account_uid,
          subjectUid: auth.ticket.subject_account_uid, actor: ctx.actor, requestId: requestId(ctx), expectedVersion: auth.access.version,
          beforeFileWrite: async () => {
            const recheck = await authorize(input, target);
            if (!recheck || "compileChangeDenied" in recheck || recheck.proof !== auth.proof) throw new Error("ops_plan_stale");
          }
        });
        reversible = result === "not_committed";
        if (result !== "activated") throw new Error();
        ctx.setEffectPhase(target.target_id, "activated");
        return { role_id: target.target_id, runtimeAck: true };
      } catch {
        throw new Error(reversible ? "ops_write_rolled_back" : "ops_recovery_required");
      }
    },
    async rollbackGroup(ctx) {
      return { complete: reversible || await verifiedTerminal(ctx) === "failed" };
    },
    recoverReceipt: operation_state => ({ operation_state }),
    async verifyGroup(ctx) {
      return { members: [{ id: ctx.members[0].id, state: await verifiedTerminal(ctx) }] };
    }
  };
}

export const roleRecoveryAdapters = roleToolNames.map(name => adapterFor(name));

export async function invokeDelegatedRole(input: OpsToolInvocation, key: string | null) {
  const { toolName } = input;
  const parsed = (toolName === rowName ? rowRequest : roleRequest).safeParse(input.args);
  if (!parsed.success) return opsDeny("invalid_arguments", undefined, "请核对动作和显式名称选择器，仅可绑定已批准的静态模板。高危操作请由所有者在管理页面办理。");
  const target = parsed.data;
  if (!("template" in target) && (!!target.copy_from === !!target.role || (target.copy_from && target.action !== "create")))
    return opsDeny("invalid_arguments");
  if (!target.dry_run && (!key || !target.plan_id || !target.confirm_digest)) return opsDeny("ops_confirmation_required");
  if (input.authority || input.dataPlane) return opsDeny("ACCESS_CONTROL_WRITER_UNAVAILABLE", undefined, "请由授权人员在管理页面办理。");
  const { plan_id, confirm_digest, idempotency_key, dry_run, ...change } = target;
  const requestDigest = planDigestOf(change);
  const run = async () => {
    const db = await getOpsDatabase();
    const row = !dry_run ? loadOperationRow(db, operationKey(key!, toolName)) : undefined;
    const auth = await authorize(input, target, !!row && row.status !== "failed");
    if (auth && "compileChangeDenied" in auth) {
      return opsDeny("compile_change_requires_admin", undefined, "SQL 编译授权与披露绑定只能通过管理端 API 或角色页面变更，请由所有者办理。");
    }
    if (!auth) return denied();
    const base = { projectRoot: input.projectRoot, actor: input.userId, delegatedFrom: auth.delegatedFrom };
    const tool = getOpsToolSpec(toolName)!;
    const commit = { ...base, tool, grants: auth.grants, idempotencyKey: key!, planId: plan_id!,
      confirmDigest: confirm_digest!, requestTargetIds: [target.target_id] };
    let confirmed: OpsPlan["perTarget"][number] | undefined;
    if (!dry_run) {
      const stored = row ?? loadPlanRow(db, plan_id!);
      const plan = stored?.plan as unknown as OpsPlan | undefined;
      if (!plan || plan.actor !== base.actor || plan.toolName !== toolName) return denied();
      if (plan.planId !== plan_id || plan.perTarget.length !== 1 ||
          plan.perTarget[0].id !== target.target_id || plan.perTarget[0].payload.requestDigest !== requestDigest)
        return opsDeny("ops_idempotency_conflict");
      if (plan.planDigest !== stored?.planDigest || computePlanDigest(plan) !== plan.planDigest ||
          confirm_digest !== plan.planDigest) return opsDeny("ops_confirm_digest_mismatch");
      confirmed = plan.perTarget[0];
      if (confirmed.payload.binding !== auth.binding) return stale();
      if (row && row.status !== "failed") {
        const adapter = roleRecoveryAdapters.find(a => a.toolName === toolName)!;
        if (row.status === "succeeded") return runOpsCommit({ ...commit, adapter });
        const members = loadOperationMembers(db, row.operationKey);
        const prior = members[0];
        if (members.length !== 1 || prior.targetId !== target.target_id || prior.attempt !== row.attempt)
          return opsDeny("ops_operation_recovery_required");
        const recovered = await recoverPending({
          ...base, database: db, opKey: row.operationKey, opRec: row, adapter,
          execSet: row.execSet, members: [{ target: confirmed, targetKey: prior.targetKey,
            state: prior.status, attempt: prior.attempt, auditId: prior.auditId, result: prior.result, prior }]
        });
        return recovered.ok ? opsOk({ ...recovered.data, replayed: true }) : recovered;
      }
      if (confirmed.payload.proof !== auth.proof || Date.parse(plan.expiresAt) <= Date.now()) return stale();
    }
    if ((await readAccessRecoveryState(input.projectRoot)).required || db.prepare(
      "SELECT 1 FROM ops_targets t JOIN ops_operations o USING(operation_key) WHERE o.tool_name IN (?,?) AND t.target_id = ? AND o.status NOT IN ('succeeded','failed') LIMIT 1"
    ).get(roleName, rowName, target.target_id)) return opsDeny("ops_operation_recovery_required");
    const { prepareDelegatedRoleWrite } = await import("../admin/roles.js");
    const preparedWrite = await prepareDelegatedRoleWrite(auth.access.config, target.target_id, auth.after, auth.impacted);
    if (!preparedWrite || !await checkCompiled(auth, target.target_id, preparedWrite)) return denied();
    if (confirmed && (confirmed.payload.compileDigest !== preparedWrite.compileDigest ||
        confirmed.payload.afterDigest !== compactDigest(preparedWrite.role) ||
        planDigestOf(confirmed.after) !== planDigestOf(previewAfter(auth, preparedWrite)))) return stale();
    const recheckAuth = await authorize(input, target);
    if (!recheckAuth || "compileChangeDenied" in recheckAuth || recheckAuth.proof !== auth.proof) return stale();
    const adapter = adapterFor(toolName, { input, target, auth, requestDigest, preparedWrite });
    if (dry_run) return runOpsPreview({ ...base, request: input.args, adapter });
    return runOpsCommit({ ...commit, adapter });
  };
  try {
    const result = dry_run ? await run() :
      await runInAccessPublishWindow("role_policy_save", input.projectRoot, () => withAdminsWrite(run));
    if (!result.ok || dry_run) return result;
    const summary = result.data as Record<string, unknown>;
    if (summary.warning || summary.operation_state !== "succeeded") return opsDeny(
      summary.operation_state === "failed" ? "ops_write_rolled_back" : "ops_operation_recovery_required",
      undefined, "操作未确认，请由所有者核对原操作回执。");
    return opsOk({ operation_state: "succeeded", role_id: target.target_id, action: target.action,
      runtimeAck: true, replayed: summary.replayed === true,
      message: summary.replayed ? "这是原操作回执，当前状态请另行核对。" : "授权角色已更新，请由原问数人复验可见范围。" });
  } catch { return unavailable(); }
}
