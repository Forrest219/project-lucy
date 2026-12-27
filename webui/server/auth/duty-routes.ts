import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { WalAgentRoutePort } from "../admin/agents.js";
import { computePolicyDigest as digest } from "../config-digest.js";
import { readProject, resolveProjectRoot } from "../project.js";
import {
  findAdminByUid, loadAdminsConfig, saveAdminsConfig, withAdminsWrite, type AdminsConfig
} from "./admins-store.js";
import {
  dutyCapabilities, dutyGrant, dutyId, dutyScope, dutyState, matchesDuty, sealPolicy, storeDutyState,
  validDuty, type DutyState, type DutyPolicy, type McpDelegation
} from "./duty-policy.js";
import { dutyEndpoints, isDelegatedTuple } from "./duty-registry.js";
import { taskCheck } from "../../shared/duty-migration.js";
import { migrationTasks } from "./duty-migration.js";
import { requireOwner } from "./guard.js";

const generation = z.number().int().nonnegative();
async function cutoverImpact(ctx: Context) {
  const migration_tasks = migrationTasks(ctx.state.policy);
  if (ctx.state.policy.mode !== "legacy") return { migration_tasks, unavailable_routes:[], unavailable_digest:"", agents:[] };
  const snapshot = await accessSnapshot(ctx);
  const agents = snapshot.config.users.map(a => ({
    id:a.id, enabled:a.enabled !== false, roles:[...new Set([...(a.role ? [a.role] : []), ...a.roles ?? []])],
    direct_tools:a.allow?.tools ?? [], direct_connections:a.allow?.connections ?? []
  }));
  const unavailable_routes = [...dutyEndpoints].filter(([, endpoint]) =>
    endpoint.scope_kind === "blocked").map(([key]) => key).sort();
  return { unavailable_routes, migration_tasks, agents, unavailable_digest: digest({
    unavailable_routes, migration_tasks, access_version:snapshot.version, accounts:accounts(ctx.config)
  }) };
}
const update = z.object({
  acknowledged_unavailable_digest: dutyId.optional(),
  task_checks: z.array(z.object({
    task_id:dutyId, grant_ids:z.array(dutyId).max(4096), stop_remaining:z.literal(true)
  }).strict()).max(4096).default([]),
  mode: z.enum(["legacy", "enforced"]), expected_generation: generation,
  duty_grants: z.array(dutyGrant).max(4096), stopped_account_uids: z.array(dutyId).default([])
}).strict();
const create = z.object({
  expected_policy_generation: generation, delegate_agent_id: dutyId, relationship: z.enum(["bound", "unbound"]),
  subject_account_uid: dutyId.optional(), capabilities: dutyCapabilities, scope: dutyScope,
  expires_at: z.string().datetime({ offset: true })
}).strict().refine(d => d.capabilities.every(isDelegatedTuple) && validDuty(d)
  && (d.relationship === "bound") === !!d.subject_account_uid);
const revoke = z.object({
  expected_policy_generation: generation, delegation_id: dutyId, expected_revision: z.number().int().positive()
}).strict();
const confirm = z.object({ plan_id: dutyId, confirm_digest: dutyId, idempotency_key: dutyId });
const transition = z.object({ operation_id: dutyId, target_generation: generation, digest: dutyId }).strict();
type Action = "policy" | "create" | "revoke";
type Stamp = { plan_id: string; issued: number };
type Context = { config: AdminsConfig; uid: string; state: DutyState; wal?: WalAgentRoutePort };
class DutyError extends Error {
  constructor(readonly code: string, message: string, readonly status = 409) { super(message); }
}
function readState(config: AdminsConfig) {
  try { return dutyState(config); }
  catch { throw new DutyError("DUTY_UNAVAILABLE", "职责策略无法校验，请恢复可信配置后再试", 503); }
}
function stale(): never { throw new DutyError("DUTY_PLAN_STALE", "策略、账户或助手权限已变化，请刷新并重新预演"); }
function accounts(config: AdminsConfig) {
  return config.admins.map(({ id, account_uid, enabled, role }) => ({ id, account_uid, enabled, role }));
}
function activeOwner(config: AdminsConfig, uid?: string) {
  const owner = uid && findAdminByUid(config, uid);
  if (!owner || !owner.enabled || owner.role !== "owner")
    throw new DutyError("OWNER_REQUIRED", "请使用当前有效的所有者账户重新登录", 403);
  return owner;
}

async function accessSnapshot(context: Context) {
  const root = await resolveProjectRoot();
  const snapshot = context.wal ? await context.wal.readSnapshot(root)
    : await (await import("../admin/access-config.js")).readAccessYaml(root);
  if (!snapshot) throw new DutyError("DUTY_ACCESS_UNAVAILABLE", "助手授权暂时不可用，请恢复后重试", 503);
  return snapshot;
}
async function checkAssistant(context: Context, input: z.infer<typeof create>) {
  const snapshot = await accessSnapshot(context);
  const { users, roles } = snapshot.config;
  const agents = users.filter(a => a.id === input.delegate_agent_id);
  const agent = agents[0];
  if (agents.length !== 1 || agent.enabled === false || !agent.object_generation)
    throw new DutyError("DUTY_AGENT_UNKNOWN", "请核验启用中的助手及其实例标识");
  const { resolveRoleIds } = await import("../proxy/acl.js");
  const { normalizeOpsGrant } = await import("../ops/ops-grants.js");
  const { ROLE_TEMPLATES } = await import("../admin/role-templates.js");
  const assigned = resolveRoleIds(agent);
  if (!assigned.ok) throw new DutyError("DUTY_ROLE_UNKNOWN", "请检查助手的有效角色");
  const grants = assigned.roleIds.flatMap(id => (roles?.[id]?.allow?.ops ?? []).map(normalizeOpsGrant));
  const scope = input.scope;
  if (input.subject_account_uid && !findAdminByUid(context.config, input.subject_account_uid)?.enabled)
    throw new DutyError("DUTY_ACCOUNT_UNKNOWN", "请重新核验受托账户");
  for (const c of input.capabilities) {
    if (c.capability_id === "semantic.publish") {
      // This is an explicit transfer of a staged plan, never a user/role id.
      // Do not interpret a split authority as the local batch publisher.
      if (input.capabilities.length !== 1 || context.wal)
        throw new DutyError("DUTY_TARGET_INVALID", "语义批次需要独立核对建批与消费授权");
      const { checkHandoffScope } = await import("../semantic-batch-handoff.js");
      await checkHandoffScope(await resolveProjectRoot(), context.config,
        grants.flatMap(g => g.ok ? [g.value] : []), scope, input.subject_account_uid).catch(() => {
          throw new DutyError("DUTY_TARGET_INVALID", "请核对已暂存的语义批次、完整影响范围和受托助手的发布权限");
        });
      continue;
    }
    if (!grants.some(result => {
      if (!result.ok || !result.value.asset_kinds.includes("governance")) return false;
      const { tools, actions } = result.value as typeof result.value & { actions?: string[] };
      return tools.includes(c.capability_id) && (actions ? actions.includes(c.action) : c.action === "read");
    })) throw new DutyError("DUTY_OPS_NOT_GRANTED", "请先在角色页核准助手的工具和动作权限");
    if (c.capability_id === "gov_role_apply" || c.capability_id === "gov_row_policy_apply") {
      const { validRoleCeiling, currentRoleSources } = await import("../ops/delegated-role.js");
      if (!validRoleCeiling(scope, c.capability_id) || !await currentRoleSources(scope))
        throw new DutyError("DUTY_CEILING_INVALID", "请逐项列明授权角色、连接、已启用来源（如 main.orders）和可授工具，行策略另需静态模板");
      const { validateRowPolicyTemplateCatalog } = await import("../admin/row-policy-templates.js");
      const catalog = validateRowPolicyTemplateCatalog(Reflect.get(snapshot.config, "row_policy_templates"));
      if (scope.allowed_row_policy_templates?.some(id => !Object.hasOwn(catalog.templates, id)))
        throw new DutyError("DUTY_CEILING_INVALID", "请先核验静态模板是否已创建且有效");
      for (const user of users) {
        const bound = resolveRoleIds(user);
        if (!bound.ok || (bound.roleIds.some(id => scope.object_keys?.includes(id))
            && (!scope.agent_ids?.includes(user.id) || bound.roleIds.some(id => !scope.role_ids?.includes(id)))))
          throw new DutyError("DUTY_CEILING_INVALID", "请列出全部受影响助手及其授权角色");
      }
    }
    for (const object_key of scope.object_keys!) {
      if (input.subject_account_uid && !matchesDuty(context.state.policy.duty_grants, input.subject_account_uid, { ...c, object_key }))
        throw new DutyError("DUTY_SUBJECT_NOT_GRANTED", "受托账户缺少与目标匹配的现行职责");
      const roleTarget = c.capability_id.startsWith("gov_role_") || c.capability_id.startsWith("gov_row_policy_");
      const exists = roleTarget ? Object.hasOwn(roles ?? {}, object_key) : users.some(a => a.id === object_key);
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(object_key) || (roleTarget && (Object.hasOwn(ROLE_TEMPLATES, object_key)
          || assigned.roleIds.includes(object_key) && c.action !== "read"))
        || (!roleTarget && object_key === agent.id && c.action !== "read")
        || (c.action === "create" ? exists : !exists))
        throw new DutyError("DUTY_TARGET_INVALID", "请核对目标、保留标识和自授权限制");
    }
  }
  if (scope.role_ids?.some(id => Object.hasOwn(ROLE_TEMPLATES, id)
      || !Object.hasOwn(roles ?? {}, id) && !input.capabilities.some(c => c.action === "create" && scope.object_keys?.includes(id)))
    || scope.agent_ids?.some(id => !users.some(u => u.id === id)
      && !input.capabilities.some(c => c.action === "create" && scope.object_keys?.includes(id))))
    throw new DutyError("DUTY_CEILING_INVALID", "请核验可授角色与受影响的助手");
  return { object_generation: agent.object_generation, access_version: snapshot.version };
}

async function prepare(ctx: Context, action: Action, raw: unknown, stamp: Stamp) {
  const { policy: old, activation } = ctx.state;
  if (activation?.phase === "pending_runtime") throw new DutyError("DUTY_PENDING_RUNTIME", "请先恢复或中止等待生效的策略");
  let next: DutyPolicy = { ...old, generation: old.generation + 1 };
  let delegation_id: string | undefined;
  let access_version: string | undefined;
  let uncovered_account_uids: string[] = [];
  if (action === "policy") {
    const data = update.parse(raw);
    if (old.generation !== data.expected_generation) stale();
    if (old.mode === "enforced" && data.mode !== "enforced")
      throw new DutyError("DUTY_DOWNGRADE_FORBIDDEN", "不能直接关闭已生效的职责隔离");
    if (old.mode === "legacy" && data.mode === "enforced") {
      const impact = await cutoverImpact(ctx);
      if (data.acknowledged_unavailable_digest !== impact.unavailable_digest)
        throw new DutyError("DUTY_CUTOVER_IMPACT", "请刷新并逐项核对启用后所有账户都将停用的操作。若仍需保留，请暂不启用");
    }
    const roster = accounts(ctx.config).filter(a => a.enabled);
    if (roster.some(a => !a.account_uid)) throw new DutyError("DUTY_UID_REQUIRED", "请先完成启用中账户的身份迁移");
    const seen = new Set<string>();
    next.mode = data.mode;
    next.duty_grants = data.duty_grants.map(g => {
      if (!findAdminByUid(ctx.config, g.subject_account_uid)?.enabled || seen.has(g.grant_id))
        throw new DutyError("DUTY_GRANT_INVALID", "职责标识重复或受托账户无效", 400);
      if (g.capabilities.some(c => c.capability_id === "system.runtime" && c.action === "reload")
          && findAdminByUid(ctx.config,g.subject_account_uid)?.role !== "owner")
        throw new DutyError("DUTY_RELOAD_OWNER", "重载整个执行层需要所有者身份和明确的重载职责");
      seen.add(g.grant_id);
      const current = old.duty_grants.find(c => c.grant_id === g.grant_id);
      if (g.revision !== (current?.revision ?? 1) || current && current.subject_account_uid !== g.subject_account_uid) stale();
      return current && digest(current) !== digest(g) ? { ...g, revision: current.revision + 1 } : g;
    });
    if (data.mode === "enforced") {
      const runtime = next.duty_grants.filter(g => g.capabilities.some(c =>
        c.capability_id === "system.runtime" && c.view === "change"));
      if (runtime.length) {
        const project = await readProject(await resolveProjectRoot());
        for (const g of runtime) {
          if (!matchesDuty(next.duty_grants,g.subject_account_uid,{capability_id:"system.runtime",action:"status",view:"summary"})
            || g.scope.connection_ids!.some(id => !project.connections.some(c=>c.id===id)))
            throw new DutyError("DUTY_RUNTIME_UNREACHABLE","请先授予同一账户查看运行状态，并核对当前有效的连接标识");
        }
      }
      const tasks = migrationTasks(old).filter(t => !t.prior_grant_id || !next.duty_grants.some(g =>
        g.grant_id === t.prior_grant_id && digest(g) === t.task_id));
      const checks = new Map(data.task_checks.map(c => [c.task_id,c]));
      if (checks.size !== data.task_checks.length || checks.size !== tasks.length || tasks.some(t => {
        const submitted = checks.get(t.task_id);
        return !submitted || digest(submitted) !== digest(taskCheck(t,next.duty_grants));
      })) throw new DutyError("DUTY_TASK_UNCOVERED", "请逐项核对保留范围与接手人，并明确停止其余工作。仍需保留时请先补授");
      if (data.stopped_account_uids.some(uid=>!roster.some(a=>a.account_uid===uid)
          || next.duty_grants.some(g=>g.subject_account_uid===uid)))
        throw new DutyError("DUTY_STOP_CONFLICT","请核对停工账户与接手人，不能同时停止和保留同一账户");
    }
    if (data.mode === "enforced") uncovered_account_uids = roster.map(a => a.account_uid!)
      .filter(uid => !next.duty_grants.some(g => g.subject_account_uid === uid) && !data.stopped_account_uids.includes(uid));
  } else if (action === "create") {
    const data = create.parse(raw);
    if (data.expected_policy_generation !== old.generation) stale();
    if (Date.parse(data.expires_at) <= Date.now()) throw new DutyError("DUTY_EXPIRED", "请指定将来的到期时间", 400);
    const verified = await checkAssistant(ctx, data);
    const existing = old.mcp_delegations.filter(d => d.status === "active" && d.delegate_agent_id === data.delegate_agent_id);
    if (existing.some(d => d.relationship !== data.relationship || d.subject_account_uid !== data.subject_account_uid ||
        d.object_generation !== verified.object_generation))
      throw new DutyError("DUTY_REVOKE_FIRST", "请先撤回该助手的全部原有委托，再核验新关系");
    if (existing.some(d => Date.parse(d.expires_at) > Date.now() && digest(d.capabilities) === digest(data.capabilities)
        && digest(d.scope) === digest(data.scope)))
      throw new DutyError("DUTY_DUPLICATE", "相同任务已有有效委托，请核对现有范围");
    access_version = verified.access_version;
    delegation_id = stamp.plan_id;
    const { expected_policy_generation, ...fields } = data;
    const record: McpDelegation = {
      ...fields, delegation_id, object_generation: verified.object_generation, issuer_account_uid: ctx.uid,
      revision: 1, status: "active", effective_at: new Date(stamp.issued).toISOString()
    };
    next.mcp_delegations = [...old.mcp_delegations, record];
  } else {
    const data = revoke.parse(raw);
    delegation_id = data.delegation_id;
    const d = old.mcp_delegations.find(d => d.delegation_id === data.delegation_id);
    if (old.generation !== data.expected_policy_generation || d?.revision !== data.expected_revision || d.status !== "active") stale();
    next.mcp_delegations = old.mcp_delegations.map(item => item === d ? { ...d, revision: d.revision + 1, status: "revoked" } : item);
  }
  next = sealPolicy(next);
  const confirm_digest = digest({ action, raw, stamp, uid: ctx.uid, accounts: accounts(ctx.config), access_version,
    current: old.digest, candidate: next.digest });
  return { ...next, plan_id: stamp.plan_id, confirm_digest, delegation_id, uncovered_account_uids,
    current_generation: old.generation, current_digest: old.digest,
    added: next.duty_grants.filter(g => !old.duty_grants.some(o => o.grant_id === g.grant_id)),
    removed: old.duty_grants.filter(g => !next.duty_grants.some(n => n.grant_id === g.grant_id)),
    retained: next.duty_grants.filter(g => old.duty_grants.some(o => digest(o) === digest(g))),
    changed: next.duty_grants.filter(g => old.duty_grants.some(o => o.grant_id === g.grant_id && digest(o) !== digest(g))) };
}

async function persist(req: FastifyRequest, ctx: Context, state: DutyState, changeType: string, checks?: z.infer<typeof update>["task_checks"]) {
  const actor = activeOwner(ctx.config, ctx.uid);
  await saveAdminsConfig(storeDutyState(ctx.config, state), {
    changeType, actor: actor.id, requestId: req.id, targetId: state.activation?.operation_id,
    oldSummary: { generation: ctx.state.policy.generation, digest: ctx.state.policy.digest },
    newSummary: { generation: state.policy.generation, digest: state.policy.digest, phase: state.activation?.phase, task_checks:checks }
  });
}

async function settle(req: FastifyRequest, ctx: Context, decision: "resume" | "abort", input: z.infer<typeof transition>) {
  // The runtime reads this same durable authority on every decision. Re-read and verify the entire envelope before ACK.
  const config = await loadAdminsConfig({ fresh: true });
  activeOwner(config, ctx.uid);
  const state = readState(config);
  const a = state.activation;
  if (a?.phase !== "pending_runtime" || a.operation_id !== input.operation_id
    || a.target_generation !== input.target_generation || a.digest !== input.digest) stale();
  let policy = state.policy;
  if (decision === "abort") {
    const prior = a.previous!;
    // Roll back additions, never undo a committed revocation.
    policy = sealPolicy({ ...prior, generation: policy.generation + 1,
      mcp_delegations: prior.mcp_delegations.map(d => policy.mcp_delegations.find(n =>
        n.delegation_id === d.delegation_id && n.status === "revoked") ?? d) });
  }
  const activation = { operation_id: a.operation_id, from_generation: a.from_generation,
    target_generation: policy.generation, digest: policy.digest, phase: decision === "abort" ? "aborted" as const : "active" as const };
  await persist(req, { ...ctx, config, state }, { policy, activation, receipts: state.receipts }, "duty_" + activation.phase);
  return activation;
}

export function registerDutyRoutes(app: FastifyInstance, wal?: WalAgentRoutePort) {
  const plans = new Map<string, Stamp & { hash: string }>();
  function route(action: Action | "list" | "abort" | "resume", commit = false) {
    return async (req: FastifyRequest, reply: FastifyReply) => {
      if (!await requireOwner(req, reply)) return;
      const uid = req.lucyAdmin?.session?.uid;
      if (!uid || uid !== req.lucyAdmin?.admin?.account_uid) return reply.code(403).send({
        ok: false, error: { code: "DUTY_UID_REQUIRED", message: "请使用已完成身份迁移的所有者账户登录" }
      });
      try {
        const data = await withAdminsWrite(async () => {
          const config = await loadAdminsConfig({ fresh: true });
          activeOwner(config, uid);
          const state = readState(config);
          const ctx = { config, state, uid, wal };
          const { policy, activation, receipts } = state;
          if (action === "list") {
            const { previous, ...summary } = activation ?? {};
            return { ...policy, ...await cutoverImpact(ctx), accounts: accounts(config), endpoints: [...dutyEndpoints.values()],
              ...(activation ? { activation: summary } : {}) };
          }
          if (action === "abort" || action === "resume") return settle(req, ctx, action, transition.parse(req.body));
          if (!commit) {
            const stamp = { plan_id: randomUUID(), issued: Date.now() };
            const preview = await prepare(ctx, action, req.body, stamp);
            if (plans.size >= 512) plans.delete(plans.keys().next().value!);
            plans.set(stamp.plan_id, { ...stamp, hash: preview.confirm_digest });
            return preview;
          }
          const { plan_id, confirm_digest, idempotency_key } = confirm.parse(req.body);
          const raw = { ...(req.body as Record<string, unknown>) };
          for (const key of ["plan_id", "confirm_digest", "idempotency_key"]) delete raw[key];
          const key_hash = digest({ uid, idempotency_key });
          const request_hash = digest({ uid, action, body: req.body });
          const replay = receipts.find(r => r.key_hash === key_hash);
          if (replay) {
            if (replay.request_hash !== request_hash) stale();
            return { operation_id: replay.operation_id, delegation_id: replay.delegation_id, generation: replay.generation,
              digest: replay.digest, replayed: true, phase: activation?.operation_id === replay.operation_id ? activation.phase : "superseded" };
          }
          const plan = plans.get(plan_id);
          if (!plan || Date.now() - plan.issued > 300_000 || plan.hash !== confirm_digest) stale();
          const candidate = await prepare(ctx, action, raw, { plan_id, issued: plan.issued });
          if (candidate.confirm_digest !== confirm_digest) stale();
          if (candidate.uncovered_account_uids.length)
            throw new DutyError("DUTY_UNCOVERED", "请为未覆盖的账户补授职责或明确停止其工作后重新预演");
          const next = sealPolicy(candidate);
          const pending = { operation_id: randomUUID(), from_generation: policy.generation,
            target_generation: next.generation, digest: next.digest, phase: "pending_runtime" as const };
          const result = { operation_id: pending.operation_id, generation: next.generation, digest: next.digest,
            ...(candidate.delegation_id ? { delegation_id: candidate.delegation_id } : {}) };
          await persist(req, ctx, { policy: next, activation: { ...pending, previous: policy },
            receipts: [...receipts, { key_hash, request_hash, ...result }] }, "duty_" + action, action === "policy" ? update.parse(raw).task_checks : undefined);
          plans.delete(plan_id);
          try {
            return { ...result, ...await settle(req, ctx, "resume", pending) };
          } catch {
            return { ...result, ...pending };
          }
        });
        return { ok: true, data };
      } catch (error) {
        const failure = error instanceof DutyError ? error : error instanceof z.ZodError ? new DutyError("DUTY_INVALID", "请检查动作、视图、目标范围与必要字段", 400)
          : new DutyError("DUTY_UNAVAILABLE", "职责策略暂不可用，请检查持久配置并核实操作状态", 503);
        return reply.code(failure.status).send({ ok: false, error: { code: failure.code, message: failure.message } });
      }
    };
  }
  app.get("/api/admin/admins/duty-policy", route("list"));
  app.post("/api/admin/admins/duty-policy/preview", route("policy"));
  app.post("/api/admin/admins/duty-policy/commit", route("policy", true));
  app.post("/api/admin/admins/duty-policy/abort", route("abort"));
  app.post("/api/admin/admins/duty-policy/resume", route("resume"));
  app.get("/api/admin/admins/mcp-delegations", route("list"));
  app.post("/api/admin/admins/mcp-delegations/create/preview", route("create"));
  app.post("/api/admin/admins/mcp-delegations/create/commit", route("create", true));
  app.post("/api/admin/admins/mcp-delegations/revoke/preview", route("revoke"));
  app.post("/api/admin/admins/mcp-delegations/revoke/commit", route("revoke", true));
}
