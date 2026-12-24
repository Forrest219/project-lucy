import type { FastifyReply, FastifyRequest } from "fastify";
import { resolveAuthMode } from "../auth/admins-store.js";
import { findPortalAccountById, getActiveBindingByAccountUid, type PortalAccount } from "./store.js";

export type PortalMemberContext = {
  account: PortalAccount;
};

export async function requireMember(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<PortalMemberContext | null> {
  const member = request.lucyAdmin?.member ?? null;
  if (!member) {
    await reply.status(request.lucyAdmin?.admin ? 403 : 401).send({
      ok: false,
      error: request.lucyAdmin?.admin
        ? { code: "PORTAL_MEMBER_ONLY", message: "仅普通用户可访问自助工作台" }
        : { code: "AUTH_REQUIRED", message: "需要登录" }
    });
    return null;
  }
  return { account: member };
}

export async function requirePortalRead(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<PortalMemberContext | null> {
  const mode = await resolveAuthMode();
  if (mode === "unavailable") {
    await reply.status(503).send({
      ok: false,
      error: { code: "AUTH_CONFIG_UNAVAILABLE", message: "管理员配置不可用，请联系部署人员修复后重试" }
    });
    return null;
  }
  if (mode !== "required") {
    await reply.status(403).send({
      ok: false,
      error: { code: "PORTAL_MEMBER_ONLY", message: "仅 required 模式下的普通用户可访问自助工作台" }
    });
    return null;
  }
  return requireMember(request, reply);
}

export async function revalidateMemberRelease(
  request: FastifyRequest,
  reply: FastifyReply,
  expected: { accountUid: string; sessionVersion: number; bindingId?: string }
): Promise<boolean> {
  const latest = await findPortalAccountById(request.lucyAdmin?.member?.id ?? "");
  if (!latest || !latest.enabled || latest.account_uid !== expected.accountUid || latest.session_version !== expected.sessionVersion) {
    await reply.status(401).send({ ok: false, error: { code: "AUTH_REQUIRED", message: "会话或绑定已失效" } });
    return false;
  }
  if (expected.bindingId) {
    const binding = await getActiveBindingByAccountUid(expected.accountUid);
    if (!binding || binding.binding_id !== expected.bindingId || binding.status !== "active") {
      await reply.status(401).send({ ok: false, error: { code: "AUTH_REQUIRED", message: "会话或绑定已失效" } });
      return false;
    }
  }
  return true;
}
