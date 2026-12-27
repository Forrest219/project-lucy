/** REQ-0178. One legacy access transaction, one target, one explicitly granted action.
 * The adapter never persists a credential or a serialized access document. The access
 * writer owns rollback. ops_operations owns the idempotency claim and response. */
import path from "node:path";
import { z } from "zod";
import { readAccessYaml, runInAccessPublishWindow, ACCESS_YAML_REL } from "../admin/access-config.js";
import { rolesTouchAllEnabledWidePackage, widePackageOptionsFromConnections } from "../admin/all-enabled-wide-package.js";
import { readAccessRecoveryState } from "../access-recovery.js";
import { loadAdminsConfig, withAdminsWrite } from "../auth/admins-store.js";
import { delegationSnapshot, dutyId } from "../auth/duty-policy.js";
import { readConnections } from "../project.js";
import { computeAccessConfigDigest, getPolicyRuntimeStatus, resolveRoleIds } from "../proxy/acl.js";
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

export const agentApplyName = "gov_agent_apply";
export const targetId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
export const confirmation = {
  target_id: targetId, dry_run: z.boolean().default(true), plan_id: z.string().min(1).optional(),
  confirm_digest: z.string().min(1).optional(), idempotency_key: z.string().optional()
};
const constraint = z.object({
  connection_id: dutyId, source: dutyId, column: dutyId, values: z.array(dutyId).min(1).max(100)
}).strict();
const requestSchema = z.discriminatedUnion("action", [
  z.object({ ...confirmation, action: z.literal("toggle"), enabled: z.boolean() }).strict(),
  z.object({ ...confirmation, action: z.literal("bind"), role_ids: z.array(targetId).min(1).max(100) }).strict(),
  z.object({ ...confirmation, action: z.literal("constraints"), constraint }).strict()
]);
export type Change = z.infer<typeof requestSchema>;
type CredentialTarget = { target_id: string; action: "issue" | "renew" | "revoke" };
export function change(target: Change) {
  if (target.action === "toggle") return { enabled: target.enabled };
  if (target.action === "bind") return { role_ids: [...target.role_ids].sort() };
  return { constraint: target.constraint };
}
const denied = () => opsDeny("ops_grant_unmatched", undefined, "请联系所有者核对受托助手、操作权限和目标角色。高危操作请由所有者在管理页面办理。");
const stale = () => opsDeny("ops_plan_stale", undefined, "目标、委托或授权已变化，请重新预演。");
const unavailable = () => opsDeny("ops_authority_unavailable", { retryable: true }, "暂时无法确认权限或操作结果，请用原操作号复核。");

export async function authorizeAgent(input: OpsToolInvocation, target: Change | CredentialTarget) {
  const name = ["issue", "renew", "revoke"].includes(target.action) ? "gov_token_apply" : agentApplyName;
  const { projectRoot, userId, tokenHash } = input;
  if (input.toolName !== name || !tokenHash || userId === target.target_id || !!input.credentialWal !== !!input.authority || input.dataPlane) return null;
  if (!input.credentialWal && await resolveAccessConfigPath() !== path.resolve(projectRoot, ACCESS_YAML_REL)) return null;
  const wal = await input.credentialWal?.snapshot();
  const access = wal ?? await readAccessYaml(projectRoot);
  const revoked = wal?.revokedTokens.map(r => r.tokenHash) ?? [];
  if (input.credentialWal) {
    const confirmed = await input.authority?.governanceSnapshot?.(userId);
    if (!wal || !confirmed || computeAccessConfigDigest(confirmed) !== computeAccessConfigDigest(wal.config as AccessConfig))
      return null;
  }
  const config = access.config as AccessConfig;
  const [subject] = config.users.filter(user => user.id === userId);
  const targets = access.config.users.filter(user => user.id === target.target_id);
  if (!subject || config.users.filter(user => user.id === userId).length !== 1 || targets.length !== 1) return null;
  const agent = targets[0];
  if (agent.delegated_from || (name === "gov_token_apply" && !agent.object_generation)) return null;
  const assigned = resolveRoleIds(subject);
  if (!assigned.ok) return null;
  const grants = collectOpsGrants(config, assigned.roleIds).filter(g => g.actions?.includes(target.action));
  if (!matchOpsGrantForTarget(grants, getOpsToolSpec(name)!, "").matched) return null;

  const wide = widePackageOptionsFromConnections(await readConnections(projectRoot));
  if (!wide.businessConnectionIds.length) return null;
  const admins = await loadAdminsConfig({ projectRoot, fresh: true });
  if (!wal && await isTokenRevoked(tokenHash)) return null;
  const principal = createConfirmedTokenHashResolver(config, revoked)(tokenHash);
  if (!principal.ok || principal.identity.userId !== userId) return null;
  const credential = subject.tokens.find(token => token.hash === tokenHash);
  if (wal && !credential) return null;
  const credentialExpiry = credential?.expires_at ? new Date(credential.expires_at).getTime() : Number.MAX_SAFE_INTEGER;
  if (!Number.isFinite(credentialExpiry) || credentialExpiry <= Date.now()) return null;
  const policy = delegationSnapshot(admins);
  const tickets = policy.authorize(subject, {
    capability_id: name, action: target.action, view: "change", object_key: agent.id
  });
  for (const ticket of tickets) {
    if (!ticket.scope.agent_ids?.includes(agent.id)) continue;
    const roles = ordinaryRoles(config, agent as AccessConfig["users"][number], ticket.scope);
    if (!roles || rolesTouchAllEnabledWidePackage(access.config.roles, roles, wide)) continue;
    if (target.action === "bind") {
      const candidate = ordinaryRoles(config, { ...agent, role: undefined, roles: target.role_ids }, ticket.scope);
      if (!candidate || new Set(target.role_ids).size !== target.role_ids.length ||
          rolesTouchAllEnabledWidePackage(access.config.roles, candidate, wide)) continue;
    }
    if (target.action === "constraints") {
      const c = target.constraint;
      if (!ticket.scope.allowed_constraints?.some(rule => rule.connection_id === c.connection_id &&
        rule.source === c.source && rule.column === c.column && c.values.every(v => rule.allowed_values.includes(v)))) continue;
    }
    const binding = planDigestOf({ actor: userId, generation: subject.object_generation, target: agent.id,
      target_generation: agent.object_generation, delegation: ticket.delegation_id, revision: ticket.revision });
    const proof = planDigestOf({ binding, policy: policy.stamp, version: access.version, wide,
      action: target.action });
    return { access, wal, revoked, credentialExpiry, grants, agent, roles, proof, binding, ticket, stamp: policy.stamp, delegatedFrom: ticket.subject_account_uid ?? null };
  }
  return null;
}

export type Verified = NonNullable<Awaited<ReturnType<typeof authorizeAgent>>>;
const audit = { filePath: "ops/agent-lifecycle", changeType: "agent_toggle", assetKind: "governance" as const };
const requestId = (ctx: OpsGroupContext) => "agent-toggle:" + planDigestOf(ctx.executionId);

/** Only the native audited writer can restore access. Never undo a later owner's
 * decision on startup. A missing or ambiguous certificate stays unresolved. */
async function verifiedTerminal(ctx: OpsGroupContext): Promise<"succeeded" | "failed" | "unknown"> {
  if ((await readAccessRecoveryState(ctx.projectRoot)).required) return "unknown";
  const rows = (await getOpsDatabase()).prepare(
    "SELECT write_status FROM config_change_log WHERE request_id = ? AND file_path = ? AND actor = ? AND actor_type = 'mcp_control_plane' AND target_id = ?"
  ).all(requestId(ctx), ACCESS_YAML_REL, ctx.actor, ctx.members[0].id) as { write_status: string }[];
  if (rows.length !== 1) return "unknown";
  if (rows[0].write_status === "rolled_back") return "failed";
  if (rows[0].write_status !== "committed") return "unknown";
  const { config } = await readAccessYaml(ctx.projectRoot);
  const status = getPolicyRuntimeStatus();
  const agent = config.users.find(user => user.id === ctx.members[0].id);
  const payload = ctx.members[0].payload;
  if (!agent || (payload.expected ? planDigestOf(agent) !== payload.expected :
      (agent.enabled !== false) !== payload.enabled) || status.degradedGlobal ||
      status.accessConfigDigest !== computeAccessConfigDigest(config as AccessConfig)) return "unknown";
  return "succeeded";
}

type Prepared = {
  input: OpsToolInvocation;
  target: Change;
  auth: Verified;
  preparedWrite: NonNullable<Awaited<ReturnType<typeof import("../admin/agents.js").prepareDelegatedAgent>>>;
};

function adapterFor(prepared?: Prepared): OpsToolAdapter {
  let reversible = false;
  return {
    toolName: agentApplyName,
    operationAudit: () => audit,
    parseTargets: args => [requestSchema.parse(args).target_id],
    targetId: target => String(target), connectionId: () => "",
    async buildPlan() {
      if (!prepared) throw new Error("missing_authority");
      const { auth, target } = prepared;
      const id = auth.agent.id;
      return {
        perTarget: [{ id, groupId: target.action, connectionId: "", writeSet: ["agent_lifecycle"],
          payload: { proof: auth.proof, binding: auth.binding, action: target.action, input: planDigestOf(change(target)),
            expected: planDigestOf(prepared.preparedWrite.updated) },
          before: { enabled: auth.agent.enabled !== false, role_ids: auth.roles },
          after: prepared.preparedWrite.after, blockers: [],
          audit: { ...audit, targetId: id } }],
        groups: [{ id: target.action, memberIds: [id], sharedFiles: ["agent_lifecycle"] }]
      };
    },
    async executeGroup(ctx) {
      if (!prepared || ctx.members.length !== 1 || ctx.members[0].payload.proof !== prepared.auth.proof)
        throw new Error("ops_plan_stale");
      const { input, target, auth, preparedWrite: { persist } } = prepared;
      try {
        const result = await persist(ctx.projectRoot, {
          delegationId: auth.ticket.delegation_id, issuerUid: auth.ticket.issuer_account_uid, subjectUid: auth.ticket.subject_account_uid,
          actor: ctx.actor, requestId: requestId(ctx), expectedVersion: auth.access.version,
          beforeFileWrite: async () => {
            if ((await authorizeAgent(input, target))?.proof !== auth.proof) throw new Error("ops_plan_stale");
          }
        });
        reversible = result.status === "rolled_back" || result.status === "guard_sync_unavailable";
        if (result.status !== "committed" || !result.runtimeAck) throw new Error();
        ctx.setEffectPhase(auth.agent.id, "activated");
        return { action: target.action, runtimeAck: true };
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

export const agentRecoveryAdapter = adapterFor();

export async function invokeAgentChange(input: OpsToolInvocation, key: string | null) {
  const parsed = requestSchema.safeParse(input.args);
  if (!parsed.success) return opsDeny("invalid_arguments");
  const target = parsed.data;
  if (!target.dry_run && (!key || !target.plan_id || !target.confirm_digest)) return opsDeny("ops_confirmation_required");
  if (input.credentialWal && input.authority && !input.dataPlane)
    return (await import("./delegated-wal.js")).invokeDelegatedWal(input, target, key);
  // Split deployments must use an access WAL writer. No disk fallback.
  if (input.authority || input.dataPlane) return opsDeny("ACCESS_CONTROL_WRITER_UNAVAILABLE", undefined, "请由授权人员在管理页面办理。");
  const run = async () => {
    const auth = await authorizeAgent(input, target);
    if (!auth) return denied();
    const base = { projectRoot: input.projectRoot, actor: input.userId, delegatedFrom: auth.delegatedFrom };
    const tool = getOpsToolSpec(agentApplyName)!;
    const commit = { ...base, tool, grants: auth.grants, idempotencyKey: key!, planId: target.plan_id!,
      confirmDigest: target.confirm_digest!, requestTargetIds: [target.target_id] };
    let confirmedAfter: unknown;
    if (!target.dry_run) {
      const db = await getOpsDatabase();
      const row = loadOperationRow(db, operationKey(key!, agentApplyName));
      const stored = row ?? loadPlanRow(db, target.plan_id!);
      const plan = stored?.plan as unknown as OpsPlan | undefined;
      if (!plan || plan.actor !== base.actor || plan.toolName !== agentApplyName) return denied();
      if (plan.planId !== target.plan_id || plan.perTarget.length !== 1 ||
          plan.perTarget[0].id !== target.target_id || plan.perTarget[0].payload.action !== target.action ||
          plan.perTarget[0].payload.input !== planDigestOf(change(target)))
        return opsDeny("ops_idempotency_conflict");
      if (plan.planDigest !== stored?.planDigest || computePlanDigest(plan) !== plan.planDigest ||
          target.confirm_digest !== plan.planDigest) return opsDeny("ops_confirm_digest_mismatch");
      confirmedAfter = plan.perTarget[0].after;
      if (plan.perTarget[0].payload.binding !== auth.binding) return stale();
      if (row && row.status !== "failed") {
        if (row.status === "succeeded") return runOpsCommit({ ...commit, adapter: agentRecoveryAdapter });
        // Reconcile a claimed attempt under the same lock. A missing terminal
        // is never treated as permission to run the effect a second time.
        const members = loadOperationMembers(db, row.operationKey);
        const prior = members[0];
        if (members.length !== 1 || prior.targetId !== target.target_id || prior.attempt !== row.attempt)
          return opsDeny("ops_operation_recovery_required");
        const recovered = await recoverPending({
          ...base, database: db, opKey: row.operationKey, opRec: row, adapter: agentRecoveryAdapter,
          execSet: row.execSet, members: [{ target: plan.perTarget[0], targetKey: prior.targetKey,
            state: prior.status, attempt: prior.attempt, auditId: prior.auditId, result: prior.result, prior }]
        });
        return recovered.ok ? opsOk({ ...recovered.data, replayed: true }) : recovered;
      }
      const unresolved = db.prepare(
        "SELECT 1 FROM ops_targets t JOIN ops_operations o USING(operation_key) WHERE o.tool_name = ? AND t.target_id = ? AND o.status NOT IN ('succeeded','failed') LIMIT 1"
      ).get(agentApplyName, target.target_id);
      if (unresolved) return opsDeny("ops_operation_recovery_required", undefined, "请先用原操作号核对该助手的变更结果。");
      if (plan.perTarget[0].payload.proof !== auth.proof || Date.parse(plan.expiresAt) <= Date.now()) return stale();
    }
    if (target.action === "toggle" && (auth.agent.enabled !== false) === target.enabled) return opsDeny("ops_no_change");
    const { prepareDelegatedAgent } = await import("../admin/agents.js");
    const preparedWrite = await prepareDelegatedAgent(auth.access.config, auth.agent, change(target));
    if (!preparedWrite) return denied();
    if (!target.dry_run && planDigestOf(confirmedAfter) !== planDigestOf(preparedWrite.after)) return stale();
    if ((await authorizeAgent(input, target))?.proof !== auth.proof) return stale();
    const adapter = adapterFor({ input, target, auth, preparedWrite });
    if (target.dry_run) return runOpsPreview({ ...base, request: input.args, adapter });
    return runOpsCommit({ ...commit, adapter });
  };
  try {
    const result = target.dry_run ? await run() :
      await runInAccessPublishWindow("agent_save", input.projectRoot, () => withAdminsWrite(run));
    if (!result.ok || target.dry_run) return result;
    const summary = result.data as Record<string, unknown>;
    if (summary.warning) return opsDeny("ops_operation_recovery_required", undefined, "操作回执待确认，请使用原操作号复核。");
    if (summary.operation_state !== "succeeded") return opsDeny(
      summary.operation_state === "failed" ? "ops_write_rolled_back" : "ops_operation_recovery_required",
      undefined, "操作未确认，请由所有者核对原操作回执。");
    return opsOk({ operation_state: "succeeded", agent_id: target.target_id, action: target.action, ...change(target),
      runtimeAck: true, replayed: summary.replayed === true,
      message: summary.replayed ? "这是原操作回执，当前状态请另行核对。"
        : target.action !== "toggle" ? "助手权限已更新，请由本人核对业务范围。"
        : target.enabled ? "助手已启用，请由本人用原凭据验证业务访问。" : "助手已停用，原凭据未吊销。" });
  } catch {
    return unavailable();
  }
}
