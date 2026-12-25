import { lstat } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { readFile } from "node:fs/promises";
import { resolveProjectRoot, readConnections } from "../project.js";
import { resolveRoleIds } from "../proxy/acl.js";
import { roleSetHasControlPlaneWriteBinding } from "../admin/req0161-first-grant.js";
import { businessConnectionIds, rolesTouchAllEnabledWidePackage } from "../admin/all-enabled-wide-package.js";
import type { YamlAccessConfig, YamlUser } from "../admin/agents.js";
import { isTokenExpired } from "../proxy/identity.js";
import type { WalTokenRoutePort, WalTokenSnapshotAgent } from "../admin/tokens.js";
import { getActiveBindingByAgentId } from "./store.js";

export type AgentPrivilegeView = {
  id: string;
  name: string;
  enabled: boolean;
  delegated_from?: string;
  holdsWrite: boolean;
  holdsWide: boolean;
  tokens: Array<{
    hash: string;
    label: string;
    expires_at: string | null;
    durablyRevoked?: boolean;
    token_hint?: string | null;
    device_name?: string | null;
  }>;
};

let boundPortalWal: WalTokenRoutePort | undefined;

export function bindPortalWalPort(port?: WalTokenRoutePort): void {
  boundPortalWal = port;
}

export function currentPortalWalPort(): WalTokenRoutePort | undefined {
  return boundPortalWal;
}

export async function isGovernanceWalAvailable(): Promise<boolean> {
  if (process.env.LUCY_PORTAL_STORE_PATH?.trim()) return true;
  try {
    const root = await resolveProjectRoot();
    await lstat(path.join(root, ".lucy-access", "access.sqlite"));
    return true;
  } catch {
    return false;
  }
}

export async function loadAccessConfig(wal?: WalTokenRoutePort): Promise<YamlAccessConfig | null> {
  const port = wal ?? boundPortalWal;
  if (port) {
    const snapshot = await port.readSnapshot();
    if (!snapshot) return null;
    let roles = snapshot.roles as YamlAccessConfig["roles"] | undefined;
    if (!roles) {
      try {
        const root = await resolveProjectRoot();
        const raw = await readFile(path.join(root, "webui/config/access.yaml"), "utf8");
        roles = (parse(raw) as YamlAccessConfig).roles;
      } catch {
        roles = undefined;
      }
    }
    if (!roles) return null;
    return {
      roles,
      users: snapshot.agents.map((agent) => ({
        id: agent.id,
        name: agent.name,
        enabled: agent.enabled,
        roles: [...agent.roles],
        ...(agent.delegated_from ? { delegated_from: agent.delegated_from } : {}),
        tokens: agent.tokens.map((token) => ({
          hash: token.hash,
          label: token.label,
          created: "",
          expires_at: token.expires_at,
          token_hint: token.token_hint,
          device_name: token.device_name
        }))
      }))
    };
  }
  try {
    const root = await resolveProjectRoot();
    const raw = await readFile(path.join(root, "webui/config/access.yaml"), "utf8");
    const parsed = parse(raw) as YamlAccessConfig;
    if (!parsed.users) parsed.users = [];
    return parsed;
  } catch {
    return null;
  }
}

async function holdsWide(config: YamlAccessConfig, user: YamlUser): Promise<boolean | null> {
  const resolved = resolveRoleIds(user);
  if (!resolved.ok || resolved.roleIds.length === 0) return false;
  try {
    const root = await resolveProjectRoot();
    const configured = businessConnectionIds((await readConnections(root)).map((connection) => connection.id));
    return rolesTouchAllEnabledWidePackage(config.roles, resolved.roleIds, { businessConnectionIds: configured });
  } catch {
    return null;
  }
}

export async function privilegeFlagsForUser(
  config: YamlAccessConfig,
  user: YamlUser
): Promise<{ holdsWrite: boolean; holdsWide: boolean; delegated: boolean } | null> {
  const resolved = resolveRoleIds(user);
  const holdsWrite = resolved.ok && resolved.roleIds.length > 0 ? roleSetHasControlPlaneWriteBinding(config, resolved.roleIds) : false;
  const wide = await holdsWide(config, user);
  if (wide === null) return null;
  return {
    holdsWrite,
    holdsWide: wide,
    delegated: Boolean(user.delegated_from)
  };
}

export async function describeAgentPrivilege(
  agentId: string,
  wal?: WalTokenRoutePort
): Promise<AgentPrivilegeView | null> {
  const port = wal ?? boundPortalWal;
  if (port) {
    const snapshot = await port.readSnapshot();
    if (!snapshot) return null;
    const agent = snapshot.agents.find((row) => row.id === agentId);
    if (!agent) return null;
    return fromWalAgent(agent);
  }
  const config = await loadAccessConfig();
  if (!config) return null;
  const user = config.users.find((row) => row.id === agentId);
  if (!user) return null;
  const flags = await privilegeFlagsForUser(config, user);
  if (!flags) return null;
  return {
    id: user.id,
    name: user.name ?? user.id,
    enabled: user.enabled !== false,
    ...(user.delegated_from ? { delegated_from: user.delegated_from } : {}),
    holdsWrite: flags.holdsWrite,
    holdsWide: flags.holdsWide,
    tokens: (user.tokens ?? []).map((token) => ({
      hash: String(token.hash ?? ""),
      label: token.label,
      expires_at: token.expires_at ? String(token.expires_at) : null,
      token_hint: token.token_hint ?? null,
      device_name: token.device_name ?? null
    }))
  };
}

function fromWalAgent(agent: WalTokenSnapshotAgent): AgentPrivilegeView {
  return {
    id: agent.id,
    name: agent.name,
    enabled: agent.enabled,
    ...(agent.delegated_from ? { delegated_from: agent.delegated_from } : {}),
    holdsWrite: agent.holdsWaveAWrite,
    holdsWide: agent.holdsAllEnabledWide,
    tokens: agent.tokens.map((token) => ({
      hash: token.hash,
      label: token.label,
      expires_at: token.expires_at,
      durablyRevoked: token.durablyRevoked,
      token_hint: token.token_hint,
      device_name: token.device_name
    }))
  };
}

export type BindRefusal = { status: 403 | 409 | 503; code: string; message: string };

export async function evaluateBindEligibility(
  agentId: string,
  wal?: WalTokenRoutePort
): Promise<{ ok: true; agent: AgentPrivilegeView } | { ok: false } & BindRefusal> {
  const agent = await describeAgentPrivilege(agentId, wal);
  if (!agent) return { ok: false, status: 503, code: "AGENT_PRIVILEGE_UNAVAILABLE", message: "无法判定 Agent 资格" };
  if (!agent.enabled) return { ok: false, status: 403, code: "BOUND_AGENT_DISABLED", message: "禁用中的 Agent 不能绑定" };
  if (agent.holdsWrite || agent.holdsWide || agent.delegated_from) {
    return { ok: false, status: 403, code: "AGENT_PRIVILEGED_FOR_SELF_SERVICE", message: "高权限 Agent 不能绑定到普通用户" };
  }
  const occupied = await getActiveBindingByAgentId(agentId);
  if (occupied) return { ok: false, status: 409, code: "ACCOUNT_AGENT_ALREADY_BOUND", message: "该 Agent 已绑定其他普通用户" };
  const leftover = agent.tokens.filter((token) => !token.durablyRevoked);
  if (leftover.length > 0) {
    return { ok: false, status: 409, code: "AGENT_HAS_EXISTING_TOKENS", message: "该 Agent 仍有未撤销凭证，须先由所有者明确撤销" };
  }
  return { ok: true, agent };
}

export function tokenOccupiesQuota(token: { expires_at: string | null; durablyRevoked?: boolean }, revoked: boolean): boolean {
  if (revoked || token.durablyRevoked) return false;
  return !isTokenExpired(token.expires_at);
}
