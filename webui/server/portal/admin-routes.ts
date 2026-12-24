import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ADMIN_ID_RE, findAdmin, loadAdminsConfig, resolveAuthMode } from "../auth/admins-store.js";
import { requireOwner } from "../auth/guard.js";
import { assertPasswordPolicy, hashPassword } from "../auth/password.js";
import { withAdminsWrite } from "../auth/admins-store.js";
import type { WalTokenRoutePort } from "../admin/tokens.js";
import { describeAgentPrivilege, evaluateBindEligibility, isGovernanceWalAvailable } from "./eligibility.js";
import { bindMemberToAgent, closeBinding, disableMemberAccount } from "./lifecycle.js";
import {
  deletePortalAccount,
  findPortalAccountById,
  findPortalAccountByOidc,
  getActiveBindingByAccountUid,
  insertPortalAccount,
  isPortalStoreMissingError,
  listOwnershipByBinding,
  listPortalAccounts,
  updatePortalAccount,
  type PortalAccount
} from "./store.js";

export type PortalAdminRoutesOptions = { wal?: WalTokenRoutePort };

async function memberView(account: PortalAccount) {
  const binding = await getActiveBindingByAccountUid(account.account_uid);
  const unrevokedTokenCount = binding
    ? (await listOwnershipByBinding(binding.binding_id)).filter((row) => !row.revoked_at).length
    : 0;
  return {
    id: account.id,
    displayName: account.display_name,
    role: "member" as const,
    enabled: account.enabled,
    createdAt: account.created_at,
    sessionVersion: account.session_version,
    boundAgentId: binding?.bound_agent_id ?? null,
    boundAgentName: binding?.bound_agent_id ?? null,
    bindingId: binding?.binding_id ?? null,
    bindingStatus: binding?.status ?? null,
    tokenSetVersion: binding?.token_set_version ?? null,
    unrevokedTokenCount,
    oidcBinding: account.oidc_issuer && account.oidc_sub ? { issuer: account.oidc_issuer, sub: account.oidc_sub, email: account.oidc_email ?? "" } : null
  };
}

export async function listOwnerPortalAccounts(): Promise<unknown[]> {
  if (!(await isGovernanceWalAvailable())) return [];
  try {
    const accounts = await listPortalAccounts();
    return Promise.all(accounts.map((account) => memberView(account)));
  } catch {
    return [];
  }
}

export function registerPortalAdminRoutes(app: FastifyInstance, options?: PortalAdminRoutesOptions): void {
  const wal = options?.wal;

  app.get("/api/admin/admins/bindable-agents", async (request, reply) => {
    if ((await resolveAuthMode()) !== "required") {
      return reply.status(400).send({ ok: false, error: { code: "AUTH_NOT_CONFIGURED", message: "请先完成管理员引导" } });
    }
    if (!(await requireOwner(request, reply))) return;
    if (!(await isGovernanceWalAvailable())) {
      return reply.status(503).send({ ok: false, error: { code: "PORTAL_WAL_REQUIRED", message: "门户配置需要治理 WAL" } });
    }
    const snapshot = wal ? await wal.readSnapshot() : null;
    const agents = snapshot?.agents ?? [];
    const rows = [];
    for (const agent of agents) {
      const eligibility = await evaluateBindEligibility(agent.id, wal);
      const privilege = await describeAgentPrivilege(agent.id, wal);
      rows.push({
        id: agent.id,
        name: privilege?.name ?? agent.id,
        enabled: privilege?.enabled ?? agent.enabled,
        bindable: eligibility.ok,
        reason: eligibility.ok ? null : eligibility.code
      });
    }
    return { ok: true, data: { agents: rows } };
  });
}

export async function createMemberAccount(
  request: FastifyRequest<{
    Body: {
      adminId?: string;
      displayName?: string;
      password?: string;
      role?: string;
      bound_agent_id?: string;
      oidcBinding?: { issuer?: string; sub?: string; email?: string };
    };
  }>,
  reply: FastifyReply,
  wal?: WalTokenRoutePort
): Promise<unknown> {
  const adminId = request.body?.adminId?.trim() ?? "";
  const displayName = request.body?.displayName?.trim() || adminId;
  const password = request.body?.password ?? "";
  const boundAgentId = request.body?.bound_agent_id?.trim() ?? "";
  if (!ADMIN_ID_RE.test(adminId)) {
    return reply.status(400).send({ ok: false, error: { code: "ADMIN_ID_INVALID", message: "登录账户 id 需为 2–32 位小写字母开头的字母数字/_/-" } });
  }
  if (!boundAgentId) {
    return reply.status(400).send({ ok: false, error: { code: "BOUND_AGENT_REQUIRED", message: "普通用户必须绑定一个 Agent" } });
  }
  if (!(await isGovernanceWalAvailable())) {
    return reply.status(503).send({ ok: false, error: { code: "PORTAL_WAL_REQUIRED", message: "门户配置需要治理 WAL" } });
  }
  const hasBinding = Boolean(request.body?.oidcBinding?.issuer && request.body?.oidcBinding?.sub);
  if (!hasBinding || password.length > 0) {
    try {
      assertPasswordPolicy(password);
    } catch (error) {
      return reply.status(400).send({
        ok: false,
        error: { code: "PASSWORD_TOO_SHORT", message: error instanceof Error ? error.message : "密码不符合要求" }
      });
    }
  }
  return withAdminsWrite(async () => {
    const config = await loadAdminsConfig({ fresh: true });
    if (findAdmin(config, adminId) || (await findPortalAccountById(adminId))) {
      return reply.status(409).send({ ok: false, error: { code: "ADMIN_ID_TAKEN", message: `登录账户 '${adminId}' 已存在` } });
    }
    if (hasBinding) {
      const issuer = request.body!.oidcBinding!.issuer!.trim();
      const sub = request.body!.oidcBinding!.sub!.trim();
      const adminOidc = config.admins.some((admin) => (admin.oidc_bindings ?? []).some((item) => item.issuer === issuer && item.sub === sub));
      if (adminOidc || (await findPortalAccountByOidc(issuer, sub))) {
        return reply.status(409).send({ ok: false, error: { code: "OIDC_BINDING_CONFLICT", message: "该身份已绑定其他登录账户" } });
      }
    }
    const account: PortalAccount = {
      id: adminId,
      account_uid: randomUUID(),
      display_name: displayName,
      ...(password ? { password_hash: await hashPassword(password) } : {}),
      enabled: true,
      session_version: 1,
      created_at: new Date().toISOString(),
      ...(hasBinding
        ? {
            oidc_issuer: request.body!.oidcBinding!.issuer!.trim(),
            oidc_sub: request.body!.oidcBinding!.sub!.trim(),
            oidc_email: request.body!.oidcBinding!.email?.trim() || undefined
          }
        : {})
    };
    await insertPortalAccount(account);
    const bound = await bindMemberToAgent({
      account,
      agentId: boundAgentId,
      wal,
      actorId: request.lucyAdmin?.admin?.account_uid ?? request.lucyAdmin?.admin?.id ?? "owner",
      actorKind: "owner",
      operationId: randomUUID()
    });
    if (!bound.ok) {
      await deletePortalAccount(account.id);
      return reply.status(bound.status).send({ ok: false, error: { code: bound.code, message: bound.message } });
    }
    return { ok: true, data: { admin: await memberView(account) } };
  });
}

export async function patchMemberAccount(
  request: FastifyRequest<{
    Params: { adminId: string };
    Body: {
      displayName?: string;
      password?: string;
      role?: string;
      enabled?: boolean;
      bound_agent_id?: string | null;
      sessionVersion?: number;
      impact?: { confirmed?: boolean; tokenSetVersion?: number; bindingId?: string };
    };
  }>,
  reply: FastifyReply,
  wal?: WalTokenRoutePort
): Promise<unknown | undefined> {
  let account;
  try {
    account = await findPortalAccountById(request.params.adminId);
  } catch (error) {
    if (isPortalStoreMissingError(error)) return undefined;
    throw error;
  }
  if (!account) return undefined;
  if (request.body?.role && request.body.role !== "member") {
    return reply.status(400).send({ ok: false, error: { code: "ROLE_KIND_CHANGE_FORBIDDEN", message: "不能跨主体类别改角色，须先关闭并移除原账号再新建" } });
  }
  const closing = request.body?.bound_agent_id === null || request.body?.enabled === false;
  if (closing && typeof request.body?.sessionVersion !== "number") {
    return reply.status(409).send({ ok: false, error: { code: "ACCOUNT_VERSION_REQUIRED", message: "关闭绑定前须携带读到的账号版本" } });
  }
  if (typeof request.body?.sessionVersion === "number" && request.body.sessionVersion !== account.session_version) {
    return reply.status(409).send({ ok: false, error: { code: "ACCOUNT_VERSION_CONFLICT", message: "账号版本已变化，请重读后再确认" } });
  }
  const ownerUid = request.lucyAdmin?.admin?.account_uid ?? request.lucyAdmin?.admin?.id ?? "owner";
  if (request.body?.bound_agent_id === null) {
    if (!request.body.impact?.confirmed) {
      return reply.status(409).send({ ok: false, error: { code: "IMPACT_CONFIRMATION_REQUIRED", message: "解绑前须确认将撤销的本批凭证" } });
    }
    const binding = await getActiveBindingByAccountUid(account.account_uid);
    if (binding) {
      if (request.body.impact.bindingId !== binding.binding_id) {
        return reply.status(409).send({ ok: false, error: { code: "BINDING_VERSION_CONFLICT", message: "绑定批次已变化，请重新确认" } });
      }
      if (request.body.impact.tokenSetVersion !== binding.token_set_version) {
        return reply.status(409).send({ ok: false, error: { code: "TOKEN_SET_VERSION_CONFLICT", message: "凭证集合已变化，请重新确认" } });
      }
      const closed = await closeBinding({
        account,
        wal,
        actor: ownerUid,
        actorIsOwner: true,
        actorKind: "owner",
        operationId: randomUUID()
      });
      if (!closed.ok) return reply.status(closed.status).send({ ok: false, error: { code: closed.code, message: closed.message } });
    }
  } else if (typeof request.body?.bound_agent_id === "string" && request.body.bound_agent_id.trim()) {
    const current = await getActiveBindingByAccountUid(account.account_uid);
    if (current) {
      return reply.status(409).send({ ok: false, error: { code: "ACCOUNT_AGENT_ALREADY_BOUND", message: "请先解绑再绑定新的 Agent" } });
    }
    const bound = await bindMemberToAgent({
      account,
      agentId: request.body.bound_agent_id.trim(),
      wal,
      actorId: ownerUid,
      actorKind: "owner",
      operationId: randomUUID()
    });
    if (!bound.ok) return reply.status(bound.status).send({ ok: false, error: { code: bound.code, message: bound.message } });
  }
  if (request.body?.enabled === false && account.enabled) {
    const binding = await getActiveBindingByAccountUid(account.account_uid);
    if (binding) {
      if (!request.body.impact?.confirmed) {
        return reply.status(409).send({ ok: false, error: { code: "IMPACT_CONFIRMATION_REQUIRED", message: "停用前须确认关闭绑定批次" } });
      }
      if (request.body.impact.bindingId !== binding.binding_id || request.body.impact.tokenSetVersion !== binding.token_set_version) {
        return reply.status(409).send({ ok: false, error: { code: "TOKEN_SET_VERSION_CONFLICT", message: "凭证集合已变化，请重新确认" } });
      }
      const closed = await closeBinding({
        account,
        wal,
        actor: ownerUid,
        actorIsOwner: true,
        actorKind: "owner",
        operationId: randomUUID()
      });
      if (!closed.ok) return reply.status(closed.status).send({ ok: false, error: { code: closed.code, message: closed.message } });
    }
    await disableMemberAccount(account);
  } else if (request.body?.enabled === true && !account.enabled) {
    await updatePortalAccount(account.id, { enabled: true, session_version: account.session_version + 1 });
  }
  const patch: { display_name?: string; password_hash?: string } = {};
  if (request.body?.displayName?.trim()) patch.display_name = request.body.displayName.trim();
  if (request.body?.password) {
    try {
      assertPasswordPolicy(request.body.password);
    } catch (error) {
      return reply.status(400).send({ ok: false, error: { code: "PASSWORD_TOO_SHORT", message: error instanceof Error ? error.message : "密码不符合要求" } });
    }
    patch.password_hash = await hashPassword(request.body.password);
  }
  const next = Object.keys(patch).length > 0 ? await updatePortalAccount(account.id, patch) : await findPortalAccountById(account.id);
  return { ok: true, data: { admin: next ? await memberView(next) : null } };
}

export async function deleteMemberAccount(
  request: FastifyRequest<{ Params: { adminId: string }; Body?: { impact?: { confirmed?: boolean; tokenSetVersion?: number; bindingId?: string } } }>,
  reply: FastifyReply,
  wal?: WalTokenRoutePort
): Promise<unknown | undefined> {
  let account;
  try {
    account = await findPortalAccountById(request.params.adminId);
  } catch (error) {
    if (isPortalStoreMissingError(error)) return undefined;
    throw error;
  }
  if (!account) return undefined;
  const binding = await getActiveBindingByAccountUid(account.account_uid);
  if (binding) {
    if (!request.body?.impact?.confirmed) {
      const owned = await listOwnershipByBinding(binding.binding_id);
      return reply.status(409).send({
        ok: false,
        error: {
          code: "IMPACT_CONFIRMATION_REQUIRED",
          message: "删除前须确认解绑并撤销本批凭证",
          detail: { tokenCount: owned.filter((row) => !row.revoked_at).length, tokenSetVersion: binding.token_set_version, bindingId: binding.binding_id }
        }
      });
    }
    if (request.body.impact.bindingId !== binding.binding_id || request.body.impact.tokenSetVersion !== binding.token_set_version) {
      return reply.status(409).send({ ok: false, error: { code: "TOKEN_SET_VERSION_CONFLICT", message: "凭证集合已变化，请重新确认" } });
    }
    const closed = await closeBinding({
      account,
      wal,
      actor: request.lucyAdmin?.admin?.account_uid ?? "owner",
      actorIsOwner: true,
      actorKind: "owner",
      operationId: randomUUID(),
      rotateInstance: true
    });
    if (!closed.ok) return reply.status(closed.status).send({ ok: false, error: { code: closed.code, message: closed.message } });
  }
  await disableMemberAccount(account);
  await deletePortalAccount(account.id);
  return { ok: true, data: { deleted: account.id } };
}

export async function unbindImpact(accountId: string): Promise<{ tokenCount: number; tokenSetVersion: number; bindingId: string } | null> {
  const account = await findPortalAccountById(accountId);
  if (!account) return null;
  const binding = await getActiveBindingByAccountUid(account.account_uid);
  if (!binding) return { tokenCount: 0, tokenSetVersion: 0, bindingId: "" };
  const owned = await listOwnershipByBinding(binding.binding_id);
  return {
    tokenCount: owned.filter((row) => !row.revoked_at).length,
    tokenSetVersion: binding.token_set_version,
    bindingId: binding.binding_id
  };
}
