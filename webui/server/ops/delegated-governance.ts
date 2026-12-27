import { readConnections } from "../project.js";
import { widePackageOptionsFromConnections, roleIsAllEnabledWidePackage } from "../admin/all-enabled-wide-package.js";
import { createHash } from "node:crypto";
import { isBuiltinTemplateRoleId, isDeleteProtectedRole } from "../admin/role-templates.js";
import { isValidTokenDisplayHint } from "../admin/token-display-hint.js";
import { isTelemetryConnectionId } from "../../src/lib/builtinIds.js";
import { isTokenExpired } from "../proxy/token-expiry.js";
import { resolveRoleIds } from "../proxy/acl.js";
import { canonicalConfiguredTokenHashes, getAccessConfig, type AccessConfig } from "../proxy/identity.js";
import { collectOpsGrants } from "./ops-grants.js";
import { opsDeny, opsOk, type OpsEnvelope } from "./ops-envelope.js";
import type { OpsToolInvocation } from "./ops-tools.js";
import { loadAdminsConfig } from "../auth/admins-store.js";
import { delegationSnapshot } from "../auth/duty-policy.js";

type Scope = { role_ids?: string[]; agent_ids?: string[]; allowed_row_policy_templates?: string[] };
type Target = { capability_id: string; action: string; view: string; object_key: string };
type Ticket = { scope: Scope; delegation_id: string; revision: number };
type Reader = {
  config: () => Promise<AccessConfig | null>;
  keys: () => Promise<string[]>;
  current: () => Promise<boolean>;
  authorize: (target: Target, subject: AccessConfig["users"][number]) => Promise<Ticket[]>;
};
const denied = () => opsDeny("ops_grant_unmatched", undefined, "请联系所有者核对工具、委托及目标范围。");
const unavailable = () => opsDeny("ops_authority_unavailable", { retryable: true }, "暂时无法核实授权，请稍后重试。");

export function ordinaryRoles(config: AccessConfig, agent: AccessConfig["users"][number], scope: Scope) {
  const roles = resolveRoleIds(agent);
  if (!roles.ok || agent.allow || !roles.roleIds.length) return null;
  return roles.roleIds.every(id => scope.role_ids?.includes(id) && ordinaryRole(config, id)) ? roles.roleIds : null;
}

function ordinaryRole(config: AccessConfig, id: string) {
  if (isBuiltinTemplateRoleId(id) || isDeleteProtectedRole(id) || !Object.hasOwn(config.roles ?? {}, id)) return null;
  const allow = config.roles?.[id]?.allow;
  if (!allow || allow.ops?.length || allow.source_scope === "catalog_bound" ||
      allow.connections?.some(c => c === "*" || isTelemetryConnectionId(c)) ||
      allow.tableSelectors?.some(s => s.connection && (s.connection === "*" || isTelemetryConnectionId(s.connection)))) return null;
  return allow;
}

function project(config: AccessConfig, scope: Scope, tool: string, id: string, view: string) {
  if (tool === "gov_agent_read" || tool === "gov_token_read") {
    if (!scope.agent_ids?.includes(id)) return null;
    const user = config.users.find(u => u.id === id);
    if (!user) return null;
    const roles = ordinaryRoles(config, user, scope);
    if (!roles) return null;
    if (tool === "gov_agent_read") return { agent_id: id, enabled: user.enabled !== false, role_ids: roles };
    const tokens = user.tokens.flatMap(token => {
      const hashes = canonicalConfiguredTokenHashes(token);
      if (!hashes.length) throw new Error("invalid token record");
      const hint = (token as { token_hint?: unknown }).token_hint;
      const expires = token.expires_at == null ? null : new Date(token.expires_at).toISOString();
      return hashes.map(hash => ({
        token_id: createHash("sha256").update(id).update("\0").update(hash).digest("hex").slice(0, 24),
        token_display_hint: isValidTokenDisplayHint(hint) ? hint : null,
        expires_at: expires,
        status: user.enabled === false ? "agent_disabled" : isTokenExpired(expires) ? "expired" : "configured"
      }));
    });
    return { agent_id: id, tokens };
  }
  const allow = ordinaryRole(config, id);
  if (!allow || !scope.role_ids?.includes(id)) return null;
  if (tool === "gov_row_policy_read") {
    const templates = new Set<string>();
    for (const selector of allow.tableSelectors ?? []) {
      const name = (selector.row_policy as { template?: unknown } | undefined)?.template;
      if (typeof name === "string" && scope.allowed_row_policy_templates?.includes(name)) templates.add(name);
    }
    return { role_id: id, templates: [...templates] };
  }
  if (view === "impact") {
    const agent_ids: string[] = [];
    for (const user of config.users) {
      const resolved = resolveRoleIds(user);
      if (!resolved.ok) return null;
      if (!resolved.roleIds.includes(id)) continue;
      if (!scope.agent_ids?.includes(user.id) || !ordinaryRoles(config, user, scope)) return null;
      agent_ids.push(user.id);
    }
    return { role_id: id, agent_ids };
  }
  return view === "detail"
    ? { role_id: id, connection_count: allow.connections?.length ?? 0, selector_count: allow.tableSelectors?.length ?? 0 }
    : { role_id: id };
}

/** The reader is bound by the caller, never selected from the tool arguments. */
export async function projectGovernanceRead(
  actor: string, tool: string, args: Record<string, unknown>, reader: Reader
): Promise<OpsEnvelope> {
  const view = args.view ?? (args.target_id === undefined ? "list" : "detail");
  if (Object.keys(args).some(k => !["view", "target_id"].includes(k)) ||
      (view !== "list" && view !== "detail" && !(view === "impact" && tool === "gov_role_read")) ||
      (view !== "list" && !args.target_id) ||
      (args.target_id !== undefined && (typeof args.target_id !== "string" || !args.target_id.trim()))) {
    return opsDeny("invalid_arguments");
  }
  const read = async () => {
    const config = await reader.config();
    if (!config) throw new Error("authority");
    const subject = config.users.find(u => u.id === actor);
    if (!subject || subject.enabled === false) return null;
    const roles = resolveRoleIds(subject);
    if (!roles.ok || !collectOpsGrants(config, roles.roleIds).some(g =>
      g.tools.includes(tool) && g.asset_kinds.includes("governance") && (!g.actions || g.actions.includes("read")))) return null;
    const ids = typeof args.target_id === "string" ? [args.target_id] : [...new Set(await reader.keys())];
    if (!ids.length) return null;
    const items = [];
    for (const id of ids) {
      const tickets = await reader.authorize({ capability_id: tool, action: "read", view: "metadata", object_key: id }, subject);
      for (const ticket of tickets) {
        const item = project(config, ticket.scope, tool, id, view);
        if (item) {
          items.push({ item, delegation: ticket.delegation_id, revision: ticket.revision });
          break;
        }
      }
    }
    return items.length ? items : null;
  };
  try {
    const initial = await read();
    if (!initial) return denied();
    const current = await read();
    if (!current || JSON.stringify(initial) !== JSON.stringify(current) || !await reader.current()) return denied();
    return opsOk({ items: current.map(entry => entry.item) });
  } catch {
    return unavailable();
  }
}

export async function readDelegatedGovernance(input: OpsToolInvocation) {
  const { toolName, args, userId, projectRoot, authority } = input;
  const snapshot = async () => delegationSnapshot(await loadAdminsConfig({ projectRoot, fresh: true }));
  const loadAccess = async () => {
    const config = authority ? await authority.governanceSnapshot?.(userId) : await getAccessConfig({ fresh: true });
    if (!config || config.users.filter(u => u.id === userId).length !== 1) return null;
    const options = widePackageOptionsFromConnections(await readConnections(projectRoot));
    if (!options.businessConnectionIds.length) return null;
    // Removing a high-risk role makes its user ineligible; never return a partial binding.
    const roles = Object.fromEntries(Object.entries(config.roles ?? {}).filter(([id, role]) =>
      !roleIsAllEnabledWidePackage(id, role, options)));
    return { ...config, roles };
  };
  let baseline: Awaited<ReturnType<typeof snapshot>> | undefined;
  let generation: string | undefined;
  return projectGovernanceRead(userId, toolName, args, {
    config: async () => {
      const config = await loadAccess();
      const current = await snapshot();
      baseline ??= current;
      generation = config?.users.find(u => u.id === userId)?.object_generation;
      return current.stamp === baseline.stamp ? config : null;
    },
    keys: async () => (baseline?.active ?? []).filter(d => d.delegate_agent_id === userId &&
      d.object_generation === generation && d.capabilities.some(c => c.capability_id === toolName))
      .flatMap(d => d.scope.object_keys ?? []),
    authorize: async (target, subject) => baseline?.authorize(subject, target) ?? [],
    current: async () => (await snapshot()).stamp === baseline?.stamp
  });
}
