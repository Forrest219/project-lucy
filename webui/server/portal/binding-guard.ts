import type { FastifyReply } from "fastify";
import { currentPortalWalPort, isGovernanceWalAvailable, loadAccessConfig, privilegeFlagsForUser } from "./eligibility.js";
import { getActiveBindingByAgentId, listActiveBindings } from "./store.js";
import type { WalTokenRoutePort } from "../admin/tokens.js";
import type { YamlAccessConfig, YamlUser } from "../admin/agents.js";

export const BINDING_ACTIVE_ERROR = {
  code: "BINDING_ACTIVE",
  message: "该 Agent 已绑定普通用户，须先由所有者关闭绑定批次后再变更"
} as const;

function userRoleIds(user: YamlUser): string[] {
  if (user.roles?.length) return [...user.roles];
  return user.role ? [user.role] : [];
}

export async function agentHasActiveBinding(agentId: string): Promise<boolean> {
  try {
    if (!(await isGovernanceWalAvailable())) return false;
    return Boolean(await getActiveBindingByAgentId(agentId));
  } catch {
    return false;
  }
}

export async function refuseIfAgentBindingActive(reply: FastifyReply, agentId: string): Promise<boolean> {
  if (!(await agentHasActiveBinding(agentId))) return false;
  await reply.status(409).send({ ok: false, error: BINDING_ACTIVE_ERROR });
  return true;
}

async function refusePrivilegeUnavailable(reply: FastifyReply): Promise<true> {
  await reply.status(503).send({
    ok: false,
    error: { code: "AGENT_PRIVILEGE_UNAVAILABLE", message: "无法判定绑定 Agent 的角色影响" }
  });
  return true;
}

async function userWouldBePrivileged(config: YamlAccessConfig, user: YamlUser): Promise<boolean | null> {
  const flags = await privilegeFlagsForUser(config, user);
  if (!flags) return null;
  return flags.holdsWrite || flags.holdsWide || flags.delegated;
}

export async function refuseIfAgentPrivilegeChangeActive(
  reply: FastifyReply,
  agentId: string,
  nextUser: YamlUser,
  wal?: WalTokenRoutePort
): Promise<boolean> {
  try {
    if (!(await agentHasActiveBinding(agentId))) return false;
    const config = await loadAccessConfig(wal ?? currentPortalWalPort());
    if (!config) return refusePrivilegeUnavailable(reply);
    const privileged = await userWouldBePrivileged(config, nextUser);
    if (privileged === null) return refusePrivilegeUnavailable(reply);
    if (!privileged) return false;
    await reply.status(409).send({ ok: false, error: BINDING_ACTIVE_ERROR });
    return true;
  } catch {
    return false;
  }
}

export async function refuseIfRoleBindingActive(
  reply: FastifyReply,
  roleId: string,
  wal?: WalTokenRoutePort,
  candidateAllow?: unknown
): Promise<boolean> {
  try {
    if (!(await isGovernanceWalAvailable())) return false;
    const bindings = await listActiveBindings();
    if (bindings.length === 0) return false;
    const config = await loadAccessConfig(wal ?? currentPortalWalPort());
    if (!config) return refusePrivilegeUnavailable(reply);
    const boundIds = new Set(bindings.map((row) => row.bound_agent_id));
    const affected = config.users.filter((user) => boundIds.has(user.id) && userRoleIds(user).includes(roleId));
    if (affected.length === 0) return false;
    if (candidateAllow === undefined) {
      await reply.status(409).send({ ok: false, error: BINDING_ACTIVE_ERROR });
      return true;
    }
    const nextConfig: YamlAccessConfig = {
      ...config,
      roles: {
        ...(config.roles ?? {}),
        [roleId]: {
          ...(config.roles?.[roleId] ?? {}),
          allow: candidateAllow as NonNullable<YamlAccessConfig["roles"]>[string]["allow"]
        }
      }
    };
    for (const user of affected) {
      const privileged = await userWouldBePrivileged(nextConfig, user);
      if (privileged === null) return refusePrivilegeUnavailable(reply);
      if (privileged) {
        await reply.status(409).send({ ok: false, error: BINDING_ACTIVE_ERROR });
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}
